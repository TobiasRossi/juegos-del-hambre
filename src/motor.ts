// Motor de la partida. Funciones puras: reciben una Partida, devuelven una Partida nueva
// (nunca mutan la que les pasás) + la lista de eventos para narrar.
//
// Flujo de un día:
//   1) resolverAcciones(partida, decisiones)   → uso de objetos, movimiento, arena, acciones
//        └ si alguien halló comida/agua: fase = "hallazgos"
//   2) resolverHallazgos(partida, elecciones)  → quien halló algo decide: comer / guardar / tirar
//   3) resolverEncuentros(partida, elecciones) → solo los involucrados deciden; cierra el día
//   Si en algún paso no hay nada que decidir, se saltea. El cierre del día aplica desgaste,
//   veneno, muertes, fin de partida y arma el día siguiente.

import { RNG } from "./rng";
import { CONFIG, CONSUMIBLES, TABLAS, type ResultadoTabla } from "./datos";
import {
  ACCIONES,
  ARMAS,
  ZONAS,
  type DatosNuevoJugador,
  type Decision,
  type DecisionHallazgo,
  type Encuentro,
  type Arma,
  type Evento,
  type Item,
  type Loot,
  type Jugador,
  type OpcionEncuentro,
  type Partida,
  type Provision,
  type ResultadoMotor,
  type Senal,
  type TipoEvento,
  type Zona,
} from "./tipos";

interface Ctx {
  p: Partida;
  rng: RNG;
  ev: Evento[];
}

const clamp = (n: number) => Math.max(0, Math.min(100, n));

function vivos(p: Partida): Jugador[] {
  return p.orden.map((id) => p.jugadores[id]).filter((j) => j.vivo);
}

function emitir(
  c: Ctx,
  tipo: TipoEvento,
  actores: string[],
  datos: Record<string, unknown>,
  visible: "todos" | string[],
) {
  c.ev.push({ dia: c.p.dia, tipo, actores, datos, visible });
}

// ───────────────────────── creación ─────────────────────────

export function crearPartida(
  datos: DatosNuevoJugador[],
  semilla: number,
  codigo = "AAAA",
): ResultadoMotor {
  const jugadores: Record<string, Jugador> = {};
  for (const d of datos) {
    jugadores[d.id] = {
      id: d.id,
      nombre: d.nombre,
      genero: d.genero,
      vivo: true,
      zona: "cornucopia",
      vida: 100,
      hambre: 100,
      sed: 100,
      energia: 100,
      inventario: [],
      ofertasArma: [],
      provisiones: [],
      aliados: [],
      relaciones: {},
      envenenado: 0,
      herido: 0,
      kills: 0,
      ultimaAccion: "descansar",
    };
  }
  const partida: Partida = {
    codigo,
    semilla,
    rng: semilla >>> 0,
    dia: 1,
    fase: "eligiendo",
    jugadores,
    orden: datos.map((d) => d.id),
    zonasCerradas: [],
    tormentaHoy: false,
    banqueteHoy: true, // el día 1 es el baño de sangre en la Cornucopia
    uid: 0,
    dueloHoy: false,
    encuentros: [],
  };
  const ev: Evento[] = [];
  ev.push({ dia: 1, tipo: "banquete", actores: [], datos: { inicial: true }, visible: "todos" });
  return { partida, eventos: ev };
}

// ───────────────────────── daño y muerte ─────────────────────────

function espacioMochila(j: Jugador): number {
  return CONFIG.maxInventario - j.inventario.length - j.provisiones.length;
}

/** Suma un arma a las ofrecidas (si no es la que ya lleva ni una repetida). */
function agregarOferta(j: Jugador, arma: Arma): boolean {
  if (arma === j.arma || j.ofertasArma.includes(arma)) return false;
  j.ofertasArma.push(arma);
  return true;
}

function saquear(asesino: Jugador, victima: Jugador) {
  for (const it of victima.inventario) if (espacioMochila(asesino) > 0) asesino.inventario.push(it);
  for (const pr of victima.provisiones) if (espacioMochila(asesino) > 0) asesino.provisiones.push(pr);
  if (victima.arma) {
    if (!asesino.arma) asesino.arma = victima.arma;
    else agregarOferta(asesino, victima.arma); // puede cambiar la suya por la del caído
  }
}

function matar(c: Ctx, j: Jugador, causa: string, asesino?: Jugador) {
  if (!j.vivo) return;
  j.vivo = false;
  j.vida = 0;
  j.diaMuerte = c.p.dia;
  j.causaMuerte = causa;
  if (asesino) {
    j.asesino = asesino.id;
    asesino.kills++;
    saquear(asesino, j);
  }
  j.inventario = [];
  j.provisiones = [];
  j.hallazgo = undefined;
  j.arma = undefined;
  j.ofertasArma = [];
  for (const otro of Object.values(c.p.jugadores)) {
    otro.aliados = otro.aliados.filter((id) => id !== j.id);
  }
  j.aliados = [];
  emitir(c, "muerte", [j.id], { causa, asesino: asesino?.id ?? null }, "todos");
}

function danar(c: Ctx, j: Jugador, cantidad: number, causa: string, asesino?: Jugador) {
  if (!j.vivo || cantidad <= 0) return;
  j.vida = Math.max(0, j.vida - cantidad);
  if (j.vida <= 0) matar(c, j, causa, asesino);
}

/** Un arma se equipa si no se tiene otra; si ya se tiene, queda como oferta para elegir al decidir el próximo día. */
function darLoot(j: Jugador, l: Loot): "ok" | "oferta" | false {
  if ((ARMAS as readonly string[]).includes(l)) {
    if (!j.arma) {
      j.arma = l as Arma;
      return "ok";
    }
    return agregarOferta(j, l as Arma) ? "oferta" : false;
  }
  if (espacioMochila(j) <= 0) return false;
  j.inventario.push(l as Item);
  return "ok";
}

function consumibleAzar(rng: RNG): Item {
  return rng.weighted(CONSUMIBLES, (i) => i.peso).item;
}

function armaAzar(rng: RNG): Arma {
  return rng.pick(ARMAS);
}

/** Arma con probabilidad `probArma`; si no, un consumible. */
function lootPara(_j: Jugador, rng: RNG, probArma: number): Loot {
  return rng.chance(probArma) ? armaAzar(rng) : consumibleAzar(rng);
}

function statsArma(j: Jugador) {
  return j.arma ? CONFIG.armas[j.arma] : CONFIG.sinArma;
}

// ───────────────────────── día: acciones ─────────────────────────

function normalizar(d: Decision | undefined): Decision {
  const accion = d && ACCIONES.includes(d.accion) ? d.accion : "descansar"; // timeout → descansa
  const zonaDestino = d?.zonaDestino && ZONAS.includes(d.zonaDestino) ? d.zonaDestino : undefined;
  const armaElegida = d?.armaElegida && (ARMAS as readonly string[]).includes(d.armaElegida) ? d.armaElegida : undefined;
  const usar = Array.isArray(d?.usar) ? d!.usar.filter((x) => typeof x === "string").slice(0, 6) : [];
  return { accion, zonaDestino, armaElegida, usar };
}

function ejecutarAccion(c: Ctx, j: Jugador) {
  const tabla = TABLAS[j.ultimaAccion];
  const factor = tabla.zona[j.zona];
  const tieneArma = !!j.arma;
  const pesoDe = (r: ResultadoTabla) => {
    let w = r.peso * (r.bueno ? factor : 1);
    if (j.ultimaAccion === "cazar" && r.id === "presa" && tieneArma) w *= 1.6;
    return w;
  };
  const r = c.rng.weighted(tabla.resultados, pesoDe);
  const e = r.efecto;
  const datos: Record<string, unknown> = { accion: j.ultimaAccion, resultado: r.id, zona: j.zona };

  // Guardia: con un aliado cerca se descansa mejor.
  if ((j.ultimaAccion === "descansar" || j.ultimaAccion === "esconderse") && aliadosCerca(c.p, j) > 0)
    j.energia = clamp(j.energia + CONFIG.guardiaAliado);
  if (e.hambre) j.hambre = clamp(j.hambre + e.hambre);
  if (e.sed) j.sed = clamp(j.sed + e.sed);
  if (e.energia) j.energia = clamp(j.energia + e.energia);
  if (e.cura) {
    j.envenenado = 0;
    datos.cura = true;
  }
  if (e.envenenado) j.envenenado = Math.max(j.envenenado, e.envenenado);
  if (e.herido) j.herido = Math.max(j.herido, e.herido);
  if (e.item) {
    const loot: Loot =
      e.item === "consumible" ? consumibleAzar(c.rng) : e.item === "arma" ? armaAzar(c.rng) : e.item;
    const res = darLoot(j, loot);
    if (res) datos.item = loot;
    if (res === "oferta") datos.oferta = true;
  }
  if (e.revela) {
    const otros = vivos(c.p).filter((o) => o.id !== j.id);
    if (otros.length) {
      const o = c.rng.pick(otros);
      datos.rastros = { jugador: o.id, zona: o.zona };
    }
  }
  if (e.vida) {
    if (e.vida > 0) j.vida = clamp(j.vida + e.vida);
    else {
      emitir(c, "accion", [j.id], datos, [j.id]);
      danar(c, j, -e.vida, e.causa ?? r.id);
      return;
    }
  }
  if (e.hallazgo) {
    // Comida/agua recolectada: queda pendiente; el jugador decide si la come, la guarda o la tira.
    const h = e.hallazgo;
    const nombre = Array.isArray(h.nombre) ? c.rng.pick(h.nombre) : h.nombre;
    const riesgo = !!h.riesgo;
    const senal: Senal = c.rng.chance(riesgo ? CONFIG.hallazgo.senalSiRiesgo : CONFIG.hallazgo.senalSiSeguro)
      ? "sospechosa"
      : "sana";
    j.hallazgo = { uid: `u${++c.p.uid}`, tipo: h.tipo, nombre, nutre: h.nutre, riesgo, senal };
    emitir(c, "hallazgo", [j.id], { nombre, tipo: h.tipo, senal }, [j.id]);
    return;
  }
  emitir(c, "accion", [j.id], datos, [j.id]);
}

/** Come/bebe una provisión. Si estaba en mal estado, nutre poco y envenena. */
function consumirProvision(c: Ctx, j: Jugador, pr: Provision) {
  const R = CONFIG.provision[pr.tipo];
  const campo = pr.tipo === "comida" ? "hambre" : "sed";
  if (!pr.riesgo) {
    j[campo] = clamp(j[campo] + pr.nutre);
    emitir(c, "consumo", [j.id], { que: pr.nombre, tipo: pr.tipo, resultado: "ok" }, [j.id]);
    return;
  }
  j[campo] = clamp(j[campo] + Math.round(pr.nutre * R.factorRiesgo));
  j.envenenado = Math.max(j.envenenado, R.envenenado);
  emitir(c, "consumo", [j.id], { que: pr.nombre, tipo: pr.tipo, resultado: "mal" }, [j.id]);
  danar(c, j, R.vida, R.causa);
}

/** Usa un objeto de la mochila: un consumible sellado por su nombre, o una provisión por su uid. */
function usarClave(c: Ctx, j: Jugador, clave: string) {
  const U = CONFIG.usoItem;
  if (clave === "comida" || clave === "botella" || clave === "botiquin") {
    const i = j.inventario.indexOf(clave);
    if (i < 0) return;
    j.inventario.splice(i, 1);
    if (clave === "comida") j.hambre = clamp(j.hambre + U.comida);
    if (clave === "botella") j.sed = clamp(j.sed + U.botella);
    if (clave === "botiquin") {
      j.vida = clamp(j.vida + U.botiquin);
      j.envenenado = 0;
      j.herido = 0;
    }
    emitir(c, "item_usado", [j.id], { item: clave }, [j.id]);
    return;
  }
  const i = j.provisiones.findIndex((x) => x.uid === clave);
  if (i < 0) return;
  const [pr] = j.provisiones.splice(i, 1);
  consumirProvision(c, j, pr);
}

/** Escondido, a veces ves (y sabés quién es) a alguien que actúa en tu zona. */
function avistamientos(c: Ctx) {
  const { p, rng } = c;
  for (const h of vivos(p)) {
    if (h.ultimaAccion !== "esconderse") continue;
    for (const k of vivos(p)) {
      if (k.id === h.id || k.zona !== h.zona || k.ultimaAccion === "esconderse") continue;
      const prob = CONFIG.avistamiento[k.ultimaAccion] ?? 0;
      if (prob > 0 && rng.chance(prob)) emitir(c, "avistamiento", [h.id, k.id], { accion: k.ultimaAccion, zona: h.zona }, [h.id]);
    }
  }
}

// ───────────────────────── día: encuentros ─────────────────────────

export function opcionesEncuentro(yo: Jugador, otro: Jugador): OpcionEncuentro[] {
  if (yo.aliados.includes(otro.id)) return ["lealtad", "traicionar", "separarse"];
  const ops: OpcionEncuentro[] = ["atacar", "aliarse", "huir"];
  if ((yo.relaciones[otro.id] ?? 0) <= -40) ops.push("perdonar");
  return ops;
}

function probEncuentro(a: Jugador, b: Jugador): number {
  const E = CONFIG.encuentro;
  if (a.aliados.includes(b.id)) return E.aliados;
  const ha = a.ultimaAccion === "esconderse";
  const hb = b.ultimaAccion === "esconderse";
  if (ha && hb) return 0;
  const busca = (x: Jugador) => x.ultimaAccion === "cazar" || x.ultimaAccion === "explorar";
  let p = E.base + (a.zona === "cornucopia" ? E.cornucopia : 0);
  if (a.ultimaAccion === "cazar" || b.ultimaAccion === "cazar") p += E.cazar;
  else if (busca(a) || busca(b)) p += E.explorar;
  if (ha || hb) {
    const buscador = ha ? busca(b) : busca(a);
    p *= buscador ? E.escondidoVsBuscador : E.unoEscondido;
  }
  return Math.min(p, E.max);
}

function armarEncuentros(c: Ctx) {
  const { p, rng } = c;
  let n = 0;

  // Duelo final: los dos últimos se enfrentan sí o sí (no hay probabilidad ni huida posible).
  if (p.dueloHoy) {
    const vs = vivos(p);
    if (vs.length === 2) {
      const [a, b] = vs;
      p.encuentros.push({
        id: `d${p.dia}-duelo`,
        zona: "cornucopia",
        a: a.id,
        b: b.id,
        aliados: false,
        duelo: true,
        opciones: { [a.id]: ["atacar"], [b.id]: ["atacar"] },
      });
      emitir(c, "encuentro", [a.id, b.id], { zona: "cornucopia", aliados: false, duelo: true }, [a.id, b.id]);
    }
    return;
  }
  for (const zona of ZONAS) {
    const aqui = vivos(p).filter((j) => j.zona === zona);
    const pares: [Jugador, Jugador][] = [];
    for (let i = 0; i < aqui.length; i++)
      for (let k = i + 1; k < aqui.length; k++) pares.push([aqui[i], aqui[k]]);
    const usados = new Set<string>();
    for (const [a, b] of rng.shuffle(pares)) {
      if (usados.has(a.id) || usados.has(b.id)) continue;
      if (!rng.chance(probEncuentro(a, b))) continue;
      usados.add(a.id);
      usados.add(b.id);
      const enc: Encuentro = {
        id: `d${p.dia}-e${n++}`,
        zona,
        a: a.id,
        b: b.id,
        aliados: a.aliados.includes(b.id),
        opciones: { [a.id]: opcionesEncuentro(a, b), [b.id]: opcionesEncuentro(b, a) },
      };
      p.encuentros.push(enc);
      emitir(c, "encuentro", [a.id, b.id], { zona, aliados: enc.aliados }, [a.id, b.id]);
    }
  }
}

function setRel(a: Jugador, b: Jugador, valor: number) {
  a.relaciones[b.id] = Math.max(-100, Math.min(100, valor));
}

function romperAlianza(a: Jugador, b: Jugador) {
  a.aliados = a.aliados.filter((id) => id !== b.id);
  b.aliados = b.aliados.filter((id) => id !== a.id);
}

/** Aliados vivos de `j` que están en su misma zona (excluyendo al rival). */
function aliadosCerca(p: Partida, j: Jugador, excluir?: string): number {
  return j.aliados.filter((id) => {
    const a = p.jugadores[id];
    return id !== excluir && a.vivo && a.zona === j.zona;
  }).length;
}

function pelea(
  c: Ctx,
  atacante: Jugador,
  defensor: Jugador,
  opts: { sorpresa?: boolean; persecucion?: boolean; mutua?: boolean } = {},
) {
  const P = CONFIG.pelea;
  const luchador = (j: Jugador, rival: Jugador) => {
    const st = statsArma(j);
    return {
      j,
      st,
      fase: c.rng.int(0, st.intervalo - 1), // en qué instante de la ronda cae su golpe (hacha, espada)
      mult: 1 + Math.min(P.maxApoyo, aliadosCerca(c.p, j, rival.id)) * P.apoyoAliado,
      vida: j.vida,
      infligido: 0,
    };
  };
  const A = luchador(atacante, defensor);
  const B = luchador(defensor, atacante);
  const libre = !!(opts.sorpresa || opts.persecucion); // el otro no reacciona en la primera ronda
  const rondas = P.rondas + (libre ? 1 : 0);
  let caido: typeof A | null = null;

  // Los golpes se resuelven de a uno: apenas alguien cae, la pelea termina (nadie muere "de rebote").
  fin: for (let r = 0; r < rondas; r++) {
    for (let t = 1; t <= P.ticks; t++) {
      for (const X of c.rng.shuffle([A, B])) {
        const Y = X === A ? B : A;
        if (libre && r === 0 && X === B) continue;
        if ((t - 1 + X.fase) % X.st.intervalo !== 0) continue;
        const precision = Math.max(
          P.precisionMin,
          Math.min(
            P.precisionMax,
            P.precision + (X.j.energia - Y.j.energia) / P.ventajaEnergia - (X.j.herido > 0 ? P.penalHerido : 0),
          ),
        );
        if (!c.rng.chance(precision)) continue;
        const antes = Y.vida;
        Y.vida = Math.max(0, Y.vida - Math.round(X.st.dano * X.mult));
        X.infligido += antes - Y.vida;
        if (Y.vida <= 0) {
          caido = Y;
          break fin;
        }
      }
    }
  }

  // Ganó quien dejó al otro sin vida; si nadie cayó, quien causó más daño (empate: el atacante).
  const gan = caido ? (caido === A ? B : A) : A.infligido >= B.infligido ? A : B;
  const per = gan === A ? B : A;
  emitir(
    c,
    "pelea",
    [gan.j.id, per.j.id],
    {
      atacante: atacante.id,
      danoAlPerdedor: gan.infligido,
      danoAlGanador: per.infligido,
      armaGanador: gan.j.arma ?? null,
      armaPerdedor: per.j.arma ?? null,
      mato: !!caido,
      sorpresa: !!opts.sorpresa,
      persecucion: !!opts.persecucion,
      mutua: !!opts.mutua,
    },
    [gan.j.id, per.j.id],
  );

  setRel(gan.j, per.j, Math.min(gan.j.relaciones[per.j.id] ?? 0, -40));
  setRel(per.j, gan.j, Math.min(per.j.relaciones[gan.j.id] ?? 0, -40));

  danar(c, per.j, gan.infligido, "una pelea", gan.j);
  danar(c, gan.j, per.infligido, "una pelea", per.j); // el ganador nunca cae: si hubiera caído, habría perdido
  for (const [x, recibido] of [[gan, per.infligido], [per, gan.infligido]] as const)
    if (x.j.vivo && recibido >= P.heridoSiRecibe) x.j.herido = Math.max(x.j.herido, 2);
}

function traicion(c: Ctx, traidor: Jugador, victima: Jugador) {
  const eraAliado = traidor.aliados.includes(victima.id);
  romperAlianza(traidor, victima);
  setRel(victima, traidor, -70);
  emitir(c, "traicion", [traidor.id, victima.id], { eraAliado }, [traidor.id, victima.id]);
  pelea(c, traidor, victima, { sorpresa: true });
}

function persecucion(c: Ctx, perseguidor: Jugador, huidor: Jugador) {
  const prob = Math.max(0.15, Math.min(0.85, 0.45 + (perseguidor.energia - huidor.energia) / 200));
  if (c.rng.chance(prob)) {
    emitir(c, "persecucion", [perseguidor.id, huidor.id], {}, [perseguidor.id, huidor.id]);
    pelea(c, perseguidor, huidor, { persecucion: true });
  } else {
    huidor.energia = clamp(huidor.energia - 5);
    emitir(c, "huida", [huidor.id, perseguidor.id], {}, [perseguidor.id, huidor.id]);
  }
}

function alianza(c: Ctx, a: Jugador, b: Jugador, hayPerdon: boolean) {
  if (!a.aliados.includes(b.id)) a.aliados.push(b.id);
  if (!b.aliados.includes(a.id)) b.aliados.push(a.id);
  setRel(a, b, Math.max(a.relaciones[b.id] ?? 0, 0) + 25);
  setRel(b, a, Math.max(b.relaciones[a.id] ?? 0, 0) + 25);
  if (hayPerdon) emitir(c, "perdon", [a.id, b.id], {}, [a.id, b.id]);
  emitir(c, "alianza", [a.id, b.id], {}, [a.id, b.id]);
}

const amistoso = (o: OpcionEncuentro) => o === "aliarse" || o === "perdonar";

function resolverPar(
  c: Ctx,
  enc: Encuentro,
  a: Jugador,
  b: Jugador,
  ca: OpcionEncuentro,
  cb: OpcionEncuentro,
) {
  if (enc.aliados) {
    if (ca === "traicionar" && cb === "traicionar") {
      romperAlianza(a, b);
      setRel(a, b, -70);
      setRel(b, a, -70);
      emitir(c, "traicion", [a.id, b.id], { eraAliado: true, mutua: true }, [a.id, b.id]);
      pelea(c, a, b, { mutua: true });
    } else if (ca === "traicionar") traicion(c, a, b);
    else if (cb === "traicionar") traicion(c, b, a);
    else if (ca === "separarse" || cb === "separarse") {
      romperAlianza(a, b);
      emitir(c, "separacion", [a.id, b.id], {}, [a.id, b.id]);
    } else {
      for (const [x, y] of [
        [a, b],
        [b, a],
      ] as const) {
        x.hambre = clamp(x.hambre + 8);
        x.sed = clamp(x.sed + 8);
        setRel(x, y, (x.relaciones[y.id] ?? 0) + 5);
      }
      emitir(c, "lealtad", [a.id, b.id], {}, [a.id, b.id]);
    }
    return;
  }

  if (ca === "atacar" && cb === "atacar") pelea(c, a, b);
  else if (ca === "atacar" && amistoso(cb)) traicion(c, a, b);
  else if (cb === "atacar" && amistoso(ca)) traicion(c, b, a);
  else if (ca === "atacar" && cb === "huir") persecucion(c, a, b);
  else if (cb === "atacar" && ca === "huir") persecucion(c, b, a);
  else if (amistoso(ca) && amistoso(cb)) alianza(c, a, b, ca === "perdonar" || cb === "perdonar");
  else if (amistoso(ca)) emitir(c, "rechazo", [a.id, b.id], {}, [a.id, b.id]);
  else if (amistoso(cb)) emitir(c, "rechazo", [b.id, a.id], {}, [a.id, b.id]);
  else emitir(c, "evitan", [a.id, b.id], {}, [a.id, b.id]);
}

// ───────────────────────── fin del día / día nuevo ─────────────────────────

function finDelDia(c: Ctx): ResultadoMotor {
  const { p, rng } = c;
  const D = CONFIG.desgaste;

  const terminar = (): ResultadoMotor => {
    const vs = vivos(p);
    p.encuentros = [];
    p.fase = "fin";
    p.ganador = vs[0]?.id ?? null;
    emitir(c, "fin", vs.map((j) => j.id), { ganador: p.ganador }, "todos");
    p.rng = rng.estado;
    return { partida: p, eventos: c.ev };
  };
  // Si las peleas del día dejaron a uno solo, gana ya: no se lo deja morir de desgaste esa noche.
  if (vivos(p).length <= 1) return terminar();

  for (const j of vivos(p)) {
    j.hambre = clamp(j.hambre - D.hambre);
    j.sed = clamp(j.sed - D.sed);
    j.energia = clamp(j.energia - D.energia);


    if (j.hambre <= 0) danar(c, j, CONFIG.danoHambre, "hambre");
    if (j.vivo && j.sed <= 0) danar(c, j, CONFIG.danoSed, "sed");
    if (j.vivo && j.energia <= 0) danar(c, j, CONFIG.danoAgotamiento, "agotamiento");
    if (j.vivo && j.envenenado > 0) {
      danar(c, j, CONFIG.danoVeneno, "veneno");
      j.envenenado--;
    }
    if (j.vivo && j.herido > 0) j.herido--;
    if (j.vivo && j.hambre >= 50 && j.sed >= 50 && j.envenenado === 0 && j.herido === 0)
      j.vida = clamp(j.vida + 5);
    if (j.vivo && p.dia >= CONFIG.diaPlaga) danar(c, j, CONFIG.danoPlaga, "la plaga");
  }

  const vs = vivos(p);
  p.encuentros = [];

  if (vs.length <= 1) return terminar();

  if (vs.length === 2 && vs[0].aliados.includes(vs[1].id)) {
    romperAlianza(vs[0], vs[1]);
    emitir(c, "vigilantes", [vs[0].id, vs[1].id], {}, "todos");
  }

  p.dia++;
  nuevoDia(c);
  p.rng = rng.estado;
  return { partida: p, eventos: c.ev };
}

function nuevoDia(c: Ctx) {
  const { p, rng } = c;
  p.fase = "eligiendo";
  p.tormentaHoy = false;
  p.banqueteHoy = false;

  // Cierre por calendario: una zona cada `cada` días a partir de `inicio` (cuál, al azar).
  const { inicio, cada } = CONFIG.cierre;
  if (p.dia >= inicio && (p.dia - inicio) % cada === 0) {
    const abiertas = ZONAS.filter((z) => z !== "cornucopia" && !p.zonasCerradas.includes(z));
    if (abiertas.length) {
      const z = rng.pick(abiertas);
      p.zonasCerradas.push(z);
      emitir(c, "cierre_zona", [], { zona: z }, "todos");
    }
  }
  if (p.dia >= 2 && rng.chance(CONFIG.prob.tormenta)) {
    p.tormentaHoy = true;
    emitir(c, "tormenta", [], {}, "todos");
  }
  if (p.dia >= 2 && rng.chance(CONFIG.prob.patrocinador)) {
    const vs = vivos(p);
    if (vs.length) {
      const j = rng.weighted(vs, (x) => 1 + x.kills * 2 + x.aliados.length);
      const item = lootPara(j, rng, CONFIG.probArmaPatrocinador);
      const res = darLoot(j, item);
      if (res) emitir(c, "patrocinador", [j.id], { item, oferta: res === "oferta" }, [j.id]);
    }
  }
  if (p.dia >= 5 && rng.chance(CONFIG.prob.banquete)) {
    p.banqueteHoy = true;
    emitir(c, "banquete", [], {}, "todos");
  }

  // Quedan dos: los Vigilantes los llevan a la Cornucopia para el duelo final.
  const vs = vivos(p);
  p.dueloHoy = vs.length === 2;
  if (p.dueloHoy) {
    for (const j of vs) j.zona = "cornucopia";
    emitir(c, "duelo", vs.map((j) => j.id), {}, "todos");
  }
}

// ───────────────────────── API pública ─────────────────────────

export function resolverAcciones(
  prev: Partida,
  decisiones: Record<string, Decision>,
): ResultadoMotor {
  if (prev.fase !== "eligiendo") throw new Error(`Fase inválida: ${prev.fase}`);
  const p = structuredClone(prev);
  const c: Ctx = { p, rng: new RNG(p.rng), ev: [] };

  // 1) Movimiento (y guardar la acción elegida; quien no eligió descansa).
  const dec: Record<string, Decision> = {};
  for (const j of vivos(p)) {
    const d = normalizar(decisiones[j.id]);
    dec[j.id] = d;
    j.ultimaAccion = d.accion;
    // Armas ofrecidas: se elige una entre la actual y las halladas (o se conserva la actual).
    if (j.ofertasArma.length) {
      const e = d.armaElegida;
      if (e && j.ofertasArma.includes(e) && j.arma !== e) {
        emitir(c, "cambio_arma", [j.id], { de: j.arma, a: e }, [j.id]);
        j.arma = e;
      }
      j.ofertasArma = [];
    }
    // Objetos que el jugador eligió consumir hoy (antes de actuar).
    for (const clave of d.usar ?? []) usarClave(c, j, clave);
    if (!j.vivo) continue;
    if (d.zonaDestino && d.zonaDestino !== j.zona && !p.dueloHoy) {
      emitir(c, "movimiento", [j.id], { de: j.zona, a: d.zonaDestino }, [j.id]);
      j.zona = d.zonaDestino;
      j.energia = clamp(j.energia - CONFIG.energiaMover);
    }
  }

  // 2) Tormenta: pega a todos los que no están en la cueva.
  if (p.tormentaHoy) {
    for (const j of vivos(p)) if (j.zona !== "cueva") j.energia = clamp(j.energia - CONFIG.energiaTormenta);
  }

  // 3) Acciones individuales (en orden aleatorio para que nadie tenga ventaja fija).
  for (const j of c.rng.shuffle(vivos(p))) if (j.vivo) ejecutarAccion(c, j);

  // 4) Cornucopia: con banquete todos los presentes se llevan algo (a menudo un arma);
  //    sin banquete, quedarse igual da chances de hallar un arma.
  for (const j of vivos(p)) {
    if (j.zona !== "cornucopia") continue;
    let loot: Loot | null = null;
    let fuente = "banquete";
    if (p.banqueteHoy) loot = lootPara(j, c.rng, CONFIG.probArmaBanquete);
    else if (c.rng.chance(CONFIG.cornucopiaArma)) {
      loot = armaAzar(c.rng);
      fuente = "cornucopia";
    }
    const res = loot ? darLoot(j, loot) : false;
    if (loot && res) emitir(c, "item", [j.id], { item: loot, fuente, oferta: res === "oferta" }, [j.id]);
  }

  // 4b) Escondidos: a veces ven a quien actúa cerca.
  avistamientos(c);

  // 5) Zonas cerradas.
  for (const j of vivos(p)) {
    if (p.zonasCerradas.includes(j.zona)) {
      emitir(c, "dano_zona", [j.id], { zona: j.zona }, [j.id]);
      danar(c, j, CONFIG.danoZonaCerrada, "una zona cerrada");
    }
  }

  // 6) Quien halló comida/agua decide qué hacer con eso antes de los encuentros.
  if (vivos(p).some((j) => j.hallazgo)) {
    p.fase = "hallazgos";
    p.rng = c.rng.estado;
    return { partida: p, eventos: c.ev };
  }
  return continuarDia(c);
}

/** Después de las acciones y los hallazgos: se arman los encuentros, o se cierra el día. */
function continuarDia(c: Ctx): ResultadoMotor {
  const { p } = c;
  armarEncuentros(c);
  if (p.encuentros.length > 0) {
    p.fase = "encuentros";
    p.rng = c.rng.estado;
    return { partida: p, eventos: c.ev };
  }
  return finDelDia(c);
}

export function resolverHallazgos(
  prev: Partida,
  elecciones: Record<string, DecisionHallazgo>,
): ResultadoMotor {
  if (prev.fase !== "hallazgos") throw new Error(`Fase inválida: ${prev.fase}`);
  const p = structuredClone(prev);
  const c: Ctx = { p, rng: new RNG(p.rng), ev: [] };
  for (const j of vivos(p)) {
    const h = j.hallazgo;
    if (!h) continue;
    j.hallazgo = undefined;
    const e = elecciones[j.id];
    const op: DecisionHallazgo = e === "comer" || e === "tirar" || e === "guardar" ? e : "guardar"; // sin decidir: guarda
    if (op === "comer") consumirProvision(c, j, h);
    else if (op === "guardar" && espacioMochila(j) > 0) {
      j.provisiones.push(h);
      emitir(c, "guardado", [j.id], { nombre: h.nombre }, [j.id]);
    } else emitir(c, "descarte", [j.id], { nombre: h.nombre, llena: op === "guardar" }, [j.id]);
  }
  return continuarDia(c);
}

export function resolverEncuentros(
  prev: Partida,
  elecciones: Record<string, OpcionEncuentro>,
): ResultadoMotor {
  if (prev.fase !== "encuentros") throw new Error(`Fase inválida: ${prev.fase}`);
  const p = structuredClone(prev);
  const c: Ctx = { p, rng: new RNG(p.rng), ev: [] };

  for (const enc of c.rng.shuffle(p.encuentros)) {
    const a = p.jugadores[enc.a];
    const b = p.jugadores[enc.b];
    if (!a.vivo || !b.vivo) continue;
    // Sin elección válida (timeout): los aliados siguen leales, los extraños se evitan.
    const elegir = (id: string, e?: OpcionEncuentro): OpcionEncuentro =>
      e && enc.opciones[id].includes(e) ? e : enc.duelo ? "atacar" : enc.aliados ? "lealtad" : "huir";
    resolverPar(c, enc, a, b, elegir(a.id, elecciones[a.id]), elegir(b.id, elecciones[b.id]));
  }
  return finDelDia(c);
}

// ───────────────────────── vistas (lo que ve cada celular) ─────────────────────────

export interface VistaJugador {
  dia: number;
  fase: Partida["fase"];
  vivos: number;
  zonasCerradas: Zona[];
  tormentaHoy: boolean;
  banqueteHoy: boolean;
  dueloHoy: boolean;
  danoZonaCerrada: number;
  ganador?: string | null;
  yo: {
    id: string;
    nombre: string;
    vivo: boolean;
    zona: Zona;
    vida: number;
    hambre: number;
    sed: number;
    energia: number;
    inventario: Item[];
    arma: Arma | null;
    ofertasArma: Arma[];
    provisiones: { uid: string; tipo: Provision["tipo"]; nombre: string; senal: Senal }[];
    hallazgo: { nombre: string; tipo: Provision["tipo"]; senal: Senal } | null;
    mochila: { usados: number; max: number };
    envenenado: boolean;
    herido: boolean;
    kills: number;
    aliados: { id: string; nombre: string; vivo: boolean }[];
  };
  encuentro?: {
    con: { id: string; nombre: string; arma: Arma | null };
    zona: Zona;
    aliados: boolean;
    duelo: boolean;
    opciones: OpcionEncuentro[];
  };
}

/** Lo único que el servidor le manda al celular de `id`: stats propias + datos públicos. */
export function vistaPara(p: Partida, id: string): VistaJugador {
  const j = p.jugadores[id];
  const enc = p.fase === "encuentros" ? p.encuentros.find((e) => e.a === id || e.b === id) : undefined;
  const otroId = enc ? (enc.a === id ? enc.b : enc.a) : undefined;
  return {
    dia: p.dia,
    fase: p.fase,
    vivos: vivos(p).length,
    zonasCerradas: [...p.zonasCerradas],
    tormentaHoy: p.tormentaHoy,
    banqueteHoy: p.banqueteHoy,
    dueloHoy: p.dueloHoy,
    danoZonaCerrada: CONFIG.danoZonaCerrada,
    ganador: p.ganador,
    yo: {
      id: j.id,
      nombre: j.nombre,
      vivo: j.vivo,
      zona: j.zona,
      vida: j.vida,
      hambre: j.hambre,
      sed: j.sed,
      energia: j.energia,
      inventario: [...j.inventario],
      arma: j.arma ?? null,
      ofertasArma: [...j.ofertasArma],
      // Del riesgo real de una provisión el jugador solo conoce la señal, nunca el dato.
      provisiones: j.provisiones.map(({ uid, tipo, nombre, senal }) => ({ uid, tipo, nombre, senal })),
      hallazgo: j.hallazgo ? { nombre: j.hallazgo.nombre, tipo: j.hallazgo.tipo, senal: j.hallazgo.senal } : null,
      mochila: { usados: j.inventario.length + j.provisiones.length, max: CONFIG.maxInventario },
      envenenado: j.envenenado > 0,
      herido: j.herido > 0,
      kills: j.kills,
      aliados: j.aliados.map((a) => ({
        id: a,
        nombre: p.jugadores[a].nombre,
        vivo: p.jugadores[a].vivo,
      })),
    },
    encuentro:
      enc && otroId
        ? {
            // Del rival solo se ve el arma, nunca el resto de sus stats.
            con: { id: otroId, nombre: p.jugadores[otroId].nombre, arma: p.jugadores[otroId].arma ?? null },
            zona: enc.zona,
            aliados: enc.aliados,
            duelo: !!enc.duelo,
            opciones: enc.opciones[id],
          }
        : undefined,
  };
}

export function eventosPara(eventos: Evento[], id: string): Evento[] {
  return eventos.filter((e) => e.visible === "todos" || e.visible.includes(id));
}
