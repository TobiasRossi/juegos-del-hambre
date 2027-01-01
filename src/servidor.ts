// Servidor de salas. El servidor es la única fuente de verdad: los celulares solo mandan
// decisiones y reciben su `vistaPara`. El motor sigue siendo puro; acá solo hay red y timers.
//   npm run server   → http://<tu-ip>:3000  (celulares)   y   /host  (pantalla grande)
import express from "express";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import { Server, type Socket } from "socket.io";
import { crearPartida, eventosPara, resolverAcciones, resolverEncuentros, resolverHallazgos, vistaPara } from "./motor";
import { CONFIG } from "./datos";
import { narrar, narrarPara } from "./narrador";
import { armarRecap } from "./recap";
import { PERSONALIDADES, decidirAccion, decidirEncuentro, decidirHallazgo, type Personalidad } from "./bots";
import { RNG } from "./rng";
import type { Decision, DecisionHallazgo, Evento, Genero, OpcionEncuentro, Partida } from "./tipos";

export interface Config {
  maxJugadores: number;
  botMs: number; // demora máxima con la que responden los bots
  graciaMs: number; // cuánto se espera a un jugador que se desconecta antes de dejar de esperarlo
}
const CFG_DEFAULT: Config = { maxJugadores: 60, botMs: 2500, graciaMs: 15_000 };

interface JugadorSala {
  id: string;
  nombre: string;
  genero: Genero;
  token: string;
  socket?: string;
  bot?: Personalidad;
  desconectadoEn?: number;
}
interface Sala {
  codigo: string;
  hostToken: string;
  hostSocket?: string;
  jugadores: Record<string, JugadorSala>;
  partida?: Partida;
  decisiones: Record<string, Decision>;
  elecciones: Record<string, OpcionEncuentro>;
  hallazgos: Record<string, DecisionHallazgo>;
  paso: number; // invalida timers viejos
  feedHost: string[];
  ultimaActividad: number;
  contador: number; // para ids de jugador únicos aunque se quiten bots
  botTimers: NodeJS.Timeout[];
  rngBots: RNG;
  resumen: boolean; // pausa entre días: nadie decide hasta que el host avance
  eventosDia: Evento[]; // todo lo ocurrido en el día en curso (para el resumen)
}

const LETRAS = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // sin I ni O para no confundir con 1 y 0
const ahora = () => Date.now();
/** Números de las reglas que el tutorial del celular cita (así no se desfasan del motor). */
const REGLAS = {
  danoZonaCerrada: CONFIG.danoZonaCerrada,
  cierreInicio: CONFIG.cierre.inicio,
  cierreCada: CONFIG.cierre.cada,
  // Golpes por ronda y daño de cada arma, para que el tutorial muestre los números reales.
  armas: Object.fromEntries(
    Object.entries(CONFIG.armas).map(([k, v]) => [k, { golpes: CONFIG.pelea.ticks / v.intervalo, dano: v.dano }]),
  ),
};
const NOMBRES_BOT = ["Roble", "Brisa", "Trueno", "Sombra", "Cuervo", "Zorro", "Halcón", "Niebla", "Rayo", "Lobo", "Ceniza", "Espina", "Musgo", "Brasa", "Sauce", "Piedra"];
const ipLocal = () =>
  Object.values(networkInterfaces())
    .flat()
    .find((i) => i && i.family === "IPv4" && !i.internal)?.address;

export function crearServidor(cfgParcial: Partial<Config> = {}) {
  const cfg = { ...CFG_DEFAULT, ...cfgParcial };
  const app = express();
  const http = createServer(app);
  const io = new Server(http);
  const salas = new Map<string, Sala>();

  const publico = fileURLToPath(new URL("../public/", import.meta.url));
  app.use(express.static(publico));
  app.get("/salud", (_req, res) => res.send("ok"));
  app.get("/host", (_req, res) => res.sendFile(publico + "index.html"));

  const codigoNuevo = () => {
    for (;;) {
      const c = Array.from({ length: 4 }, () => LETRAS[Math.floor(Math.random() * LETRAS.length)]).join("");
      if (!salas.has(c)) return c;
    }
  };

  // ───────── publicar estado ─────────
  function esperados(s: Sala): string[] {
    const p = s.partida;
    if (!p || s.resumen) return [];
    if (p.fase === "eligiendo") return p.orden.filter((id) => p.jugadores[id].vivo);
    if (p.fase === "hallazgos") return p.orden.filter((id) => p.jugadores[id].vivo && p.jugadores[id].hallazgo);
    if (p.fase === "encuentros") return p.encuentros.flatMap((e) => [e.a, e.b]);
    return [];
  }

  function faseVisible(s: Sala): "lobby" | "eligiendo" | "hallazgos" | "encuentros" | "resumen" | "fin" {
    const p = s.partida;
    if (!p) return "lobby";
    if (p.fase === "fin") return "fin";
    return s.resumen ? "resumen" : p.fase;
  }

  const nombreMostrado = (j: JugadorSala) => (j.bot ? j.nombre + " 🤖" : j.nombre);

  function textoHost(e: Evento, p: Partida): string | null {
    if (e.visible !== "todos") return null;
    // En pantalla grande solo se anuncia quién cae, no cómo (el misterio es parte del juego).
    if (e.tipo === "muerte") return `☠  Suena un cañonazo: cae ${p.jugadores[e.actores[0]].nombre}.`;
    return narrar(e, p);
  }

  function publicar(s: Sala, evs: Evento[] = []) {
    const p = s.partida;
    const nombres = Object.values(s.jugadores).map(nombreMostrado);

    if (!p) {
      for (const j of Object.values(s.jugadores))
        if (j.socket) io.to(j.socket).emit("estado", { fase: "lobby", codigo: s.codigo, nombres, reglas: REGLAS });
      if (s.hostSocket) io.to(s.hostSocket).emit("host:estado", { fase: "lobby", codigo: s.codigo, nombres });
      return;
    }

    const fase = faseVisible(s);
    const diaResumen = p.fase === "fin" ? p.dia : p.dia - 1;
    const pendientes = new Set(esperados(s));
    for (const j of Object.values(s.jugadores)) {
      if (!j.socket) continue;
      io.to(j.socket).emit("estado", {
        fase,
        diaResumen,
        reglas: REGLAS,
        vista: vistaPara(p, j.id),
        respondio: j.id in s.decisiones || j.id in s.elecciones || j.id in s.hallazgos,
        // Mientras se decide el día, ves qué eligieron tus aliados (acción y zona) para poder acompañarlos.
        aliadosDecidieron:
          p.fase === "eligiendo" && !s.resumen
            ? p.jugadores[j.id].aliados
                .filter((id) => id in s.decisiones && p.jugadores[id].vivo)
                .map((id) => ({
                  id,
                  nombre: p.jugadores[id].nombre,
                  accion: s.decisiones[id].accion,
                  zona: s.decisiones[id].zonaDestino ?? p.jugadores[id].zona,
                }))
            : [],
        participa: pendientes.has(j.id),
        eventosDia: eventosPara(s.eventosDia, j.id).map((e) => narrarPara(e, p, j.id)),
      });
    }
    const lineas = evs.map((e) => textoHost(e, p)).filter((t): t is string => !!t);
    s.feedHost = [...lineas.reverse(), ...s.feedHost].slice(0, 60);
    if (s.hostSocket) {
      const vivos = p.orden.filter((id) => p.jugadores[id].vivo).length;
      io.to(s.hostSocket).emit("host:estado", {
        fase,
        codigo: s.codigo,
        dia: p.dia,
        diaResumen,
        vivos,
        total: p.orden.length,
        zonasCerradas: p.zonasCerradas,
        feed: s.feedHost,
        hoy: s.eventosDia.map((e) => textoHost(e, p)).filter((t): t is string => !!t),
        recap: fase === "resumen" || fase === "fin" ? armarRecap(s.eventosDia, p) : undefined,
        // Quién ya decidió (solo en la fase de acciones).
        roster: p.orden.map((id) => ({
          nombre: nombreMostrado(s.jugadores[id]),
          vivo: p.jugadores[id].vivo,
          listo: fase === "eligiendo" && p.jugadores[id].vivo ? id in s.decisiones : undefined,
          conectado: s.jugadores[id].bot ? true : !!s.jugadores[id].socket,
        })),
        // En encuentros solo se listan los que faltan, sin revelar con quién se cruzaron.
        pendientes:
          fase === "encuentros" || fase === "hallazgos"
            ? [...pendientes]
                .filter((id) => !(id in (fase === "hallazgos" ? s.hallazgos : s.elecciones)))
                .map((id) => nombreMostrado(s.jugadores[id]))
            : [],
        duelo: p.dueloHoy,
        ganador: p.ganador ? p.jugadores[p.ganador].nombre : p.ganador === null ? null : undefined,
        enEncuentro: p.fase === "encuentros" ? new Set(esperados(s)).size : 0,
        enHallazgo: p.fase === "hallazgos" ? pendientes.size : 0,
      });
    }
  }

  // ───────── ciclo de fases ─────────
  function detenerTimers(s: Sala) {
    s.botTimers.forEach(clearTimeout);
    s.botTimers = [];
    s.paso++; // invalida cualquier timer viejo
  }

  function arrancarFase(s: Sala) {
    detenerTimers(s);
    if (!s.partida || s.partida.fase === "fin") return;
    programarBots(s);
  }

  /** Los bots responden con una pequeña demora aleatoria, como si fueran personas. */
  function programarBots(s: Sala) {
    const paso = s.paso;
    for (const id of esperados(s)) {
      const j = s.jugadores[id];
      if (!j?.bot) continue;
      const delay = Math.floor(s.rngBots.next() * cfg.botMs);
      s.botTimers.push(
        setTimeout(() => {
          const q = s.partida;
          if (!q || paso !== s.paso) return;
          if (q.fase === "eligiendo") s.decisiones[id] = decidirAccion(q, id, j.bot!, s.rngBots);
          else if (q.fase === "hallazgos") s.hallazgos[id] = decidirHallazgo(q, id, j.bot!, s.rngBots);
          else {
            const enc = q.encuentros.find((e) => e.a === id || e.b === id);
            if (!enc) return;
            s.elecciones[id] = decidirEncuentro(q, enc, id, j.bot!, s.rngBots);
          }
          chequearCierreTemprano(s);
        }, delay),
      );
    }
  }

  /** Cierra la fase actual (acciones o encuentros). Quien no decidió recibe la opción por defecto. */
  function cerrar(s: Sala, paso: number) {
    const p = s.partida;
    if (!p || paso !== s.paso || p.fase === "fin" || s.resumen) return;
    const r =
      p.fase === "eligiendo"
        ? resolverAcciones(p, s.decisiones)
        : p.fase === "hallazgos"
          ? resolverHallazgos(p, s.hallazgos)
          : resolverEncuentros(p, s.elecciones);
    s.partida = r.partida;
    s.decisiones = {};
    s.elecciones = {};
    s.hallazgos = {};
    s.eventosDia.push(...r.eventos);
    if (r.partida.fase === "eligiendo") {
      // Terminó el día: pausa de lectura hasta que el host toque "Siguiente día".
      detenerTimers(s);
      s.resumen = true;
    } else arrancarFase(s);
    publicar(s, r.eventos);
  }

  /** ¿Hay que esperar la decisión de este jugador? Bots y conectados sí; desconectados solo durante la gracia. */
  function bloquea(s: Sala, id: string): boolean {
    const j = s.jugadores[id];
    if (!j) return false;
    if (j.bot || j.socket) return true;
    return j.desconectadoEn !== undefined && ahora() - j.desconectadoEn < cfg.graciaMs;
  }

  /** Avanza solo cuando ya decidieron todos los que importan (y al menos uno respondió). */
  function chequearCierreTemprano(s: Sala) {
    if (!s.partida || s.resumen) return;
    const resp = s.partida.fase === "eligiendo" ? s.decisiones : s.partida.fase === "hallazgos" ? s.hallazgos : s.elecciones;
    const esp = esperados(s);
    if (esp.some((id) => id in resp) && esp.filter((id) => bloquea(s, id)).every((id) => id in resp)) cerrar(s, s.paso);
  }

  // ───────── sockets ─────────
  io.on("connection", (sock: Socket) => {
    const salaDe = (codigo: unknown) => salas.get(String(codigo ?? "").toUpperCase());

    sock.on("host:crear", async (origenCliente: unknown, ack: Function) => {
      const codigo = codigoNuevo();
      const s: Sala = {
        codigo, hostToken: randomBytes(12).toString("hex"), hostSocket: sock.id, jugadores: {},
        decisiones: {}, elecciones: {}, hallazgos: {}, paso: 0, feedHost: [], ultimaActividad: ahora(),
        contador: 0, botTimers: [], rngBots: new RNG(Math.floor(Math.random() * 2 ** 32)),
        resumen: false, eventosDia: [],
      };
      salas.set(codigo, s);
      ack?.({ ok: true, codigo, hostToken: s.hostToken, ...(await datosUnirse(codigo, sock)) });
      publicar(s);
    });

    sock.on("host:reconectar", async ({ codigo, hostToken }: any, ack: Function) => {
      const s = salaDe(codigo);
      if (!s || s.hostToken !== hostToken) return ack?.({ ok: false });
      s.hostSocket = sock.id;
      ack?.({ ok: true, codigo: s.codigo, hostToken, ...(await datosUnirse(s.codigo, sock)) });
      publicar(s);
    });

    sock.on("host:iniciar", (codigo: unknown) => {
      const s = salaDe(codigo);
      if (!s || s.hostSocket !== sock.id || s.partida) return;
      const js = Object.values(s.jugadores);
      if (js.length < 2) return;
      const semilla = Math.floor(Math.random() * 2 ** 32);
      const r = crearPartida(js.map(({ id, nombre, genero }) => ({ id, nombre, genero })), semilla, s.codigo);
      s.partida = r.partida;
      s.resumen = false;
      s.eventosDia = [...r.eventos];
      arrancarFase(s);
      publicar(s, r.eventos);
    });

    // El host fuerza el cierre de la fase actual: los que no decidieron quedan con la opción por defecto.
    sock.on("host:forzar", (codigo: unknown) => {
      const s = salaDe(codigo);
      if (!s || s.hostSocket !== sock.id || !s.partida || s.resumen || s.partida.fase === "fin") return;
      cerrar(s, s.paso);
    });

    // El host termina la pausa de lectura y arranca el día siguiente.
    sock.on("host:siguiente", (codigo: unknown) => {
      const s = salaDe(codigo);
      if (!s || s.hostSocket !== sock.id || !s.partida || !s.resumen) return;
      s.resumen = false;
      s.eventosDia = [];
      arrancarFase(s);
      publicar(s);
    });

    sock.on("host:bots", ({ codigo, accion, n }: any) => {
      const s = salaDe(codigo);
      if (!s || s.hostSocket !== sock.id || s.partida) return;
      if (accion === "quitar") {
        for (const [id, j] of Object.entries(s.jugadores)) if (j.bot) delete s.jugadores[id];
      } else {
        const usados = new Set(Object.values(s.jugadores).map((j) => j.nombre.toLowerCase()));
        const libres = s.rngBots.shuffle(NOMBRES_BOT.filter((x) => !usados.has(x.toLowerCase())));
        const cantidad = Math.max(0, Math.min(20, Number(n) || 0));
        for (let i = 0; i < cantidad && Object.keys(s.jugadores).length < cfg.maxJugadores; i++) {
          const id = `j${s.contador++}`;
          s.jugadores[id] = {
            id,
            nombre: libres.shift() ?? `Bot ${s.contador}`,
            genero: s.rngBots.pick(["m", "f", "x"] as Genero[]),
            token: randomBytes(12).toString("hex"),
            bot: s.rngBots.pick(PERSONALIDADES),
          };
        }
      }
      publicar(s);
    });

    sock.on("jugador:unirse", ({ codigo, nombre, genero, token }: any, ack: Function) => {
      const s = salaDe(codigo);
      if (!s) return ack?.({ ok: false, error: "Esa sala no existe." });
      s.ultimaActividad = ahora();
      const previo = Object.values(s.jugadores).find((j) => token && j.token === token);
      if (previo) {
        previo.socket = sock.id;
        previo.desconectadoEn = undefined;
        ack?.({ ok: true, token: previo.token, codigo: s.codigo });
        return publicar(s);
      }
      if (s.partida) return ack?.({ ok: false, error: "La partida ya empezó." });
      const limpio = String(nombre ?? "").replace(/[\u0000-\u001f<>&"]/g, "").trim().slice(0, 16);
      if (!limpio) return ack?.({ ok: false, error: "Poné un nombre." });
      if (Object.values(s.jugadores).some((j) => j.nombre.toLowerCase() === limpio.toLowerCase()))
        return ack?.({ ok: false, error: "Ese nombre ya está en uso." });
      if (Object.keys(s.jugadores).length >= cfg.maxJugadores) return ack?.({ ok: false, error: "La sala está llena." });
      const id = `j${s.contador++}`;
      const g: Genero = genero === "m" || genero === "f" ? genero : "x";
      const j: JugadorSala = { id, nombre: limpio, genero: g, token: randomBytes(12).toString("hex"), socket: sock.id };
      s.jugadores[id] = j;
      ack?.({ ok: true, token: j.token, codigo: s.codigo });
      publicar(s);
    });

    const jugadorDe = (token: unknown): [Sala, JugadorSala] | null => {
      for (const s of salas.values()) {
        const j = Object.values(s.jugadores).find((x) => x.token === token);
        if (j && s.partida) return [s, j];
      }
      return null;
    };

    sock.on("jugador:decidir", ({ token, accion, zonaDestino, armaElegida, usar }: any) => {
      const f = jugadorDe(token);
      if (!f || f[0].resumen || f[0].partida?.fase !== "eligiendo" || !f[0].partida.jugadores[f[1].id].vivo) return;
      f[0].decisiones[f[1].id] = { accion, zonaDestino, armaElegida, usar: Array.isArray(usar) ? usar : [] };
      publicar(f[0]);
      chequearCierreTemprano(f[0]);
    });

    sock.on("jugador:hallazgo", ({ token, opcion }: any) => {
      const f = jugadorDe(token);
      if (!f || f[0].resumen || f[0].partida?.fase !== "hallazgos" || !esperados(f[0]).includes(f[1].id)) return;
      f[0].hallazgos[f[1].id] = opcion;
      publicar(f[0]);
      chequearCierreTemprano(f[0]);
    });

    sock.on("jugador:encuentro", ({ token, opcion }: any) => {
      const f = jugadorDe(token);
      if (!f || f[0].resumen || f[0].partida?.fase !== "encuentros" || !esperados(f[0]).includes(f[1].id)) return;
      f[0].elecciones[f[1].id] = opcion;
      publicar(f[0]);
      chequearCierreTemprano(f[0]);
    });

    sock.on("disconnect", () => {
      for (const s of salas.values()) {
        if (s.hostSocket === sock.id) s.hostSocket = undefined;
        for (const j of Object.values(s.jugadores)) {
          if (j.socket !== sock.id) continue;
          j.socket = undefined;
          j.desconectadoEn = ahora();
          // Pasada la gracia, si solo faltaba esta persona, la fase avanza con su opción por defecto.
          const t = setTimeout(() => chequearCierreTemprano(s), cfg.graciaMs + 50);
          t.unref();
          s.botTimers.push(t);
        }
      }
    });
  });

  async function datosUnirse(codigo: string, sock: Socket) {
    // Detrás de un proxy (Render, Fly, un túnel) el host y el protocolo reales vienen en x-forwarded-*.
    const h = sock.handshake.headers;
    const host = String(h["x-forwarded-host"] ?? h.host ?? "localhost").split(",")[0].trim();
    const proto = String(h["x-forwarded-proto"] ?? "http").split(",")[0].trim() === "https" ? "https" : "http";
    const [nombreHost, puerto] = host.split(":");
    const ip = ipLocal();
    const esLocal = nombreHost === "localhost" || nombreHost === "127.0.0.1";
    const base = `${proto}://${esLocal && ip ? ip : nombreHost}${puerto ? ":" + puerto : ""}`;
    const url = `${base}/?sala=${codigo}`;
    return { url, qr: await QRCode.toDataURL(url, { margin: 1, width: 360 }), advertenciaLocal: esLocal && !ip };
  }

  // Limpieza de salas abandonadas (3 horas sin actividad).
  const limpieza = setInterval(() => {
    for (const [c, s] of salas) if (ahora() - s.ultimaActividad > 3 * 3600_000 && !s.hostSocket) salas.delete(c);
  }, 600_000);
  limpieza.unref();

  return { http, io, salas, cerrar: () => { for (const s of salas.values()) s.botTimers.forEach(clearTimeout); clearInterval(limpieza); io.close(); } };
}

if (process.argv[1] && /servidor\.[tj]s$/.test(process.argv[1])) {
  const puerto = Number(process.env.PORT ?? 3000);
  crearServidor().http.listen(puerto, () => {
    console.log(`\nHost (pantalla grande):  http://localhost:${puerto}/host`);
    const ip = ipLocal();
    if (ip) console.log(`Celulares (misma wifi):   http://${ip}:${puerto}`);
  });
}
