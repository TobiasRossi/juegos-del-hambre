import { afterEach, describe, expect, it } from "vitest";
import { io as cliente, type Socket } from "socket.io-client";
import type { AddressInfo } from "node:net";
import { crearServidor } from "../src/servidor";

let limpiar: (() => void)[] = [];
afterEach(() => { limpiar.forEach((f) => f()); limpiar = []; });

async function levantar(cfg: { botMs?: number; graciaMs?: number } = { botMs: 100, graciaMs: 200 }) {
  const srv = crearServidor(cfg);
  await new Promise<void>((r) => srv.http.listen(0, r));
  const url = `http://localhost:${(srv.http.address() as AddressInfo).port}`;
  limpiar.push(() => { srv.cerrar(); srv.http.close(); });
  const conectar = () => {
    const s = cliente(url, { transports: ["websocket"] });
    limpiar.push(() => s.close());
    return new Promise<Socket>((r) => s.on("connect", () => r(s)));
  };
  return { srv, conectar };
}
const pedir = <T = any>(s: Socket, ev: string, ...args: any[]) =>
  new Promise<T>((r) => s.emit(ev, ...args, r));

describe("servidor de salas", () => {
  it("rechaza sala inexistente, nombres repetidos y vacíos", async () => {
    const { conectar } = await levantar();
    const host = await conectar();
    const sala = await pedir(host, "host:crear", "http://localhost");
    expect(sala.codigo).toMatch(/^[A-HJ-NP-Z]{4}$/);
    expect(sala.qr).toMatch(/^data:image\/png/);

    const p = await conectar();
    expect((await pedir(p, "jugador:unirse", { codigo: "ZZZZ", nombre: "Ana" })).ok).toBe(false);
    expect((await pedir(p, "jugador:unirse", { codigo: sala.codigo, nombre: "  " })).ok).toBe(false);
    expect((await pedir(p, "jugador:unirse", { codigo: sala.codigo.toLowerCase(), nombre: "Ana" })).ok).toBe(true);
    const q = await conectar();
    expect((await pedir(q, "jugador:unirse", { codigo: sala.codigo, nombre: "ana" })).error).toMatch(/uso/);
  });

  it("juega una partida completa y no filtra información ajena", async () => {
    const { conectar } = await levantar();
    const host = await conectar();
    const sala = await pedir(host, "host:crear", "http://localhost");

    let ultimoHost: any = null;
    const textosHost: string[] = [];
    const recaps: any[] = [];
    host.on("host:estado", (h) => {
      ultimoHost = h;
      textosHost.push(...(h.feed ?? []));
      if (h.fase === "resumen") {
        recaps.push(h.recap);
        host.emit("host:siguiente", sala.codigo);
      }
    });

    const nombres = ["Ana", "Bruno", "Cami", "Dante", "Eli", "Facu"];
    const jugadores = [] as { s: Socket; nombre: string; token: string; payloads: any[] }[];
    for (const nombre of nombres) {
      const s = await conectar();
      const r = await pedir(s, "jugador:unirse", { codigo: sala.codigo, nombre, genero: "x" });
      const j = { s, nombre, token: r.token, payloads: [] as any[] };
      s.on("estado", (e) => {
        j.payloads.push(e);
        if (!e.vista?.yo.vivo || e.respondio) return;
        if (e.fase === "eligiendo") {
          const acciones = ["buscar_comida", "buscar_agua", "cazar", "explorar", "descansar", "esconderse"];
          s.emit("jugador:decidir", { token: j.token, accion: acciones[Math.floor(Math.random() * 6)] });
        } else if (e.fase === "hallazgos" && e.participa) {
          const ops = ["comer", "guardar", "tirar"];
          s.emit("jugador:hallazgo", { token: j.token, opcion: ops[Math.floor(Math.random() * 3)] });
        } else if (e.fase === "encuentros" && e.participa) {
          const ops = e.vista.encuentro.opciones;
          s.emit("jugador:encuentro", { token: j.token, opcion: ops[Math.floor(Math.random() * ops.length)] });
        }
      });
      jugadores.push(j);
    }

    host.emit("host:iniciar", sala.codigo);
    const t0 = Date.now();
    while (ultimoHost?.fase !== "fin" && Date.now() - t0 < 60_000) await new Promise((r) => setTimeout(r, 50));
    expect(ultimoHost?.fase).toBe("fin");

    // Privacidad: ningún payload de jugador trae el estado completo ni stats de otros.
    for (const j of jugadores) {
      for (const e of j.payloads) {
        if (!e.vista) continue;
        expect(e).not.toHaveProperty("vista.jugadores");
        expect(JSON.stringify(e.vista)).not.toContain("relaciones");
      }
    }
    // El resumen del host es anónimo: caídos (solo nombres), novedades y conteos.
    expect(recaps.length).toBeGreaterThan(0);
    for (const r of recaps) {
      expect(Array.isArray(r.caidos)).toBe(true);
      expect(r.caidos.every((n: string) => nombres.includes(n))).toBe(true);
      expect(Object.keys(r.stats).sort()).toEqual(["alianzas", "encuentros", "peleas", "traiciones"]);
      expect(JSON.stringify(r)).not.toMatch(/causa|asesino|veneno/);
    }
    // Nadie ve en su celular cómo cayeron los demás.
    for (const j of jugadores) {
      for (const e of j.payloads) {
        for (const linea of e.eventosDia ?? []) {
          const detalle = /cañonazo: cae (.+?) \(/.exec(linea); // la versión con causa y autor
          if (detalle) expect(detalle[1] === j.nombre || linea.includes(`a manos de ${j.nombre}`)).toBe(true);
        }
      }
    }
    // La pantalla grande anuncia quién cae pero nunca revela la causa ni al asesino.
    const muertes = textosHost.filter((t) => t.includes("cañonazo"));
    expect(muertes.length).toBeGreaterThan(0);
    for (const t of muertes) expect(t).not.toMatch(/por mano|a manos|pelea|veneno|hambre/);
  }, 70_000);

  it("un jugador puede reconectarse con su token y no puede entrar una vez empezada", async () => {
    const { conectar } = await levantar();
    const host = await conectar();
    const sala = await pedir(host, "host:crear", "http://localhost");
    const a = await conectar();
    const ra = await pedir(a, "jugador:unirse", { codigo: sala.codigo, nombre: "Ana" });
    const b = await conectar();
    await pedir(b, "jugador:unirse", { codigo: sala.codigo, nombre: "Bruno" });
    host.emit("host:iniciar", sala.codigo);
    await new Promise((r) => setTimeout(r, 150));

    const tarde = await conectar();
    expect((await pedir(tarde, "jugador:unirse", { codigo: sala.codigo, nombre: "Tarde" })).error).toMatch(/empez/);

    const a2 = await conectar();
    const recibido = new Promise<any>((r) => a2.on("estado", r));
    expect((await pedir(a2, "jugador:unirse", { codigo: sala.codigo, nombre: "Ana", token: ra.token })).ok).toBe(true);
    expect((await recibido).vista.yo.nombre).toBe("Ana");
  });

  it("una sala solo de bots juega sola hasta el final (host como espectador)", async () => {
    const { conectar } = await levantar();
    const host = await conectar();
    const sala = await pedir(host, "host:crear", "http://localhost");
    let ultimo: any = null;
    host.on("host:estado", (h) => {
      ultimo = h;
      if (h.fase === "resumen") host.emit("host:siguiente", sala.codigo);
    });
    host.emit("host:bots", { codigo: sala.codigo, accion: "agregar", n: 8 });
    await new Promise((r) => setTimeout(r, 100));
    expect(ultimo.nombres).toHaveLength(8);
    expect(ultimo.nombres.every((n: string) => n.endsWith("🤖"))).toBe(true);
    host.emit("host:iniciar", sala.codigo);
    const t0 = Date.now();
    while (ultimo?.fase !== "fin" && Date.now() - t0 < 60_000) await new Promise((r) => setTimeout(r, 50));
    expect(ultimo.fase).toBe("fin");
  }, 70_000);

  it("solo el host agrega/quita bots y solo antes de empezar", async () => {
    const { conectar, srv } = await levantar();
    const host = await conectar();
    const sala = await pedir(host, "host:crear", "http://localhost");
    const intruso = await conectar();
    intruso.emit("host:bots", { codigo: sala.codigo, accion: "agregar", n: 5 });
    host.emit("host:bots", { codigo: sala.codigo, accion: "agregar", n: 4 });
    await new Promise((r) => setTimeout(r, 100));
    expect(Object.keys(srv.salas.get(sala.codigo)!.jugadores)).toHaveLength(4);
    host.emit("host:bots", { codigo: sala.codigo, accion: "quitar" });
    await new Promise((r) => setTimeout(r, 100));
    expect(Object.keys(srv.salas.get(sala.codigo)!.jugadores)).toHaveLength(0);
    host.emit("host:bots", { codigo: sala.codigo, accion: "agregar", n: 3 });
    await new Promise((r) => setTimeout(r, 50));
    host.emit("host:iniciar", sala.codigo);
    await new Promise((r) => setTimeout(r, 50));
    host.emit("host:bots", { codigo: sala.codigo, accion: "agregar", n: 5 });
    await new Promise((r) => setTimeout(r, 100));
    expect(Object.keys(srv.salas.get(sala.codigo)!.jugadores)).toHaveLength(3);
  });

  it("detrás de un proxy el link y el QR usan https y el dominio público", async () => {
    const { srv } = await levantar();
    const url = `http://localhost:${(srv.http.address() as AddressInfo).port}`;
    const s = cliente(url, {
      transports: ["websocket"],
      extraHeaders: { "x-forwarded-host": "juegos.onrender.com", "x-forwarded-proto": "https" },
    });
    limpiar.push(() => s.close());
    await new Promise<void>((r) => s.on("connect", () => r()));
    const sala = await pedir(s, "host:crear", "x");
    expect(sala.url).toBe(`https://juegos.onrender.com/?sala=${sala.codigo}`);
  });

  it("entre días hay un resumen: nadie decide hasta que el host avanza", async () => {
    const { conectar, srv } = await levantar();
    const host = await conectar();
    const sala = await pedir(host, "host:crear", "http://localhost");
    const estados: any[] = [];
    const humanos: { s: Socket; token: string }[] = [];
    for (const nombre of ["Ana", "Bruno"]) {
      const s = await conectar();
      const r = await pedir(s, "jugador:unirse", { codigo: sala.codigo, nombre });
      const j = { s, token: r.token };
      humanos.push(j);
      s.on("estado", (e) => {
        if (nombre === "Ana") estados.push(e);
        if (!e.vista?.yo.vivo || e.respondio) return;
        if (e.fase === "eligiendo") s.emit("jugador:decidir", { token: j.token, accion: "descansar" });
        else if (e.fase === "encuentros" && e.participa) s.emit("jugador:encuentro", { token: j.token, opcion: e.vista.encuentro.opciones[0] });
      });
    }
    host.emit("host:iniciar", sala.codigo);
    const t0 = Date.now();
    while (!estados.some((e) => e.fase === "resumen") && Date.now() - t0 < 5_000) await new Promise((r) => setTimeout(r, 30));
    const resumen = estados.find((e) => e.fase === "resumen");
    expect(resumen).toBeTruthy();
    expect(Array.isArray(resumen.eventosDia)).toBe(true);

    // En el resumen las decisiones se ignoran.
    humanos[0].s.emit("jugador:decidir", { token: humanos[0].token, accion: "cazar" });
    await new Promise((r) => setTimeout(r, 150));
    expect(Object.keys(srv.salas.get(sala.codigo)!.decisiones)).toHaveLength(0);

    // El host avanza → día siguiente con las decisiones abiertas y el resumen limpio.
    const diaAntes = resumen.vista.dia;
    estados.length = 0;
    host.emit("host:siguiente", sala.codigo);
    const t1 = Date.now();
    while (!estados.some((e) => e.fase === "eligiendo") && Date.now() - t1 < 3_000) await new Promise((r) => setTimeout(r, 30));
    const nuevo = estados.find((e) => e.fase === "eligiendo");
    expect(nuevo.vista.dia).toBe(diaAntes);
  });

  it("el host ve quién decidió y puede forzar el avance", async () => {
    const { conectar } = await levantar();
    const host = await conectar();
    const sala = await pedir(host, "host:crear", "http://localhost");
    let ultimo: any = null;
    host.on("host:estado", (h) => (ultimo = h));
    const toks: string[] = [];
    const socks: Socket[] = [];
    for (const nombre of ["Ana", "Bruno", "Cami"]) {
      const s = await conectar();
      socks.push(s);
      toks.push((await pedir(s, "jugador:unirse", { codigo: sala.codigo, nombre })).token);
    }
    host.emit("host:iniciar", sala.codigo);
    await new Promise((r) => setTimeout(r, 150));
    expect(ultimo.fase).toBe("eligiendo");
    expect(ultimo.roster.every((r: any) => r.listo === false)).toBe(true);

    socks[0].emit("jugador:decidir", { token: toks[0], accion: "explorar" });
    await new Promise((r) => setTimeout(r, 150));
    expect(ultimo.roster.filter((r: any) => r.listo).map((r: any) => r.nombre)).toEqual(["Ana"]);

    // Solo el host puede forzar; un jugador no.
    socks[1].emit("host:forzar", sala.codigo);
    await new Promise((r) => setTimeout(r, 150));
    expect(ultimo.fase).toBe("eligiendo");

    const t0 = Date.now();
    host.emit("host:forzar", sala.codigo);
    while (ultimo.fase === "eligiendo" && Date.now() - t0 < 3_000) await new Promise((r) => setTimeout(r, 30));
    expect(ultimo.fase).not.toBe("eligiendo"); // pasó a encuentros o a resumen sin esperar los 20 s
    expect(Date.now() - t0).toBeLessThan(2_000);
  });

  it("no espera a un jugador desconectado: tras la gracia la fase avanza sin él", async () => {
    const { conectar } = await levantar({ botMs: 50, graciaMs: 200 });
    const host = await conectar();
    const sala = await pedir(host, "host:crear", "http://localhost");
    let ultimo: any = null;
    host.on("host:estado", (h) => (ultimo = h));
    const toks: string[] = [];
    const socks: Socket[] = [];
    for (const nombre of ["Ana", "Bruno", "Cami"]) {
      const s = await conectar();
      socks.push(s);
      toks.push((await pedir(s, "jugador:unirse", { codigo: sala.codigo, nombre })).token);
    }
    host.emit("host:iniciar", sala.codigo);
    await new Promise((r) => setTimeout(r, 100));
    expect(ultimo.fase).toBe("eligiendo");

    socks[2].close(); // Cami se desconecta sin decidir
    socks[0].emit("jugador:decidir", { token: toks[0], accion: "explorar" });
    socks[1].emit("jugador:decidir", { token: toks[1], accion: "explorar" });
    await new Promise((r) => setTimeout(r, 100));
    expect(ultimo.fase).toBe("eligiendo"); // todavía dentro de la gracia: se la espera

    const t0 = Date.now();
    while (ultimo.fase === "eligiendo" && Date.now() - t0 < 3_000) await new Promise((r) => setTimeout(r, 30));
    expect(ultimo.fase).not.toBe("eligiendo"); // pasó la gracia: avanza con la opción por defecto para Cami
  });

  it("sin timers: la fase espera indefinidamente si algún conectado no decide", async () => {
    const { conectar } = await levantar({ botMs: 50, graciaMs: 200 });
    const host = await conectar();
    const sala = await pedir(host, "host:crear", "http://localhost");
    let ultimo: any = null;
    host.on("host:estado", (h) => (ultimo = h));
    const a = await conectar();
    const ta = (await pedir(a, "jugador:unirse", { codigo: sala.codigo, nombre: "Ana" })).token;
    const b = await conectar();
    await pedir(b, "jugador:unirse", { codigo: sala.codigo, nombre: "Bruno" });
    host.emit("host:iniciar", sala.codigo);
    a.emit("jugador:decidir", { token: ta, accion: "descansar" });
    await new Promise((r) => setTimeout(r, 1_200)); // más que cualquier gracia/demora: Bruno sigue conectado y sin decidir
    expect(ultimo.fase).toBe("eligiendo");
  });

  it("el lobby del jugador incluye los números de las reglas para el tutorial", async () => {
    const { conectar } = await levantar();
    const host = await conectar();
    const sala = await pedir(host, "host:crear", "http://localhost");
    const p = await conectar();
    const recibido = new Promise<any>((r) => p.on("estado", r));
    await pedir(p, "jugador:unirse", { codigo: sala.codigo, nombre: "Ana" });
    const e = await recibido;
    expect(e.fase).toBe("lobby");
    expect(e.reglas).toMatchObject({ danoZonaCerrada: 30, cierreInicio: 2, cierreCada: 2 });
    expect(e.reglas.armas).toEqual({
      hacha: { golpes: 1, dano: 40 },
      espada: { golpes: 2, dano: 20 },
      daga: { golpes: 4, dano: 10 },
    });
  });

  it("los aliados ven lo que decidió su compañero (acción y zona); los demás, no", async () => {
    const { conectar, srv } = await levantar();
    const host = await conectar();
    const sala = await pedir(host, "host:crear", "http://localhost");
    const ultimo: Record<string, any> = {};
    const toks: Record<string, string> = {};
    const socks: Record<string, Socket> = {};
    for (const nombre of ["Ana", "Bruno", "Cami"]) {
      const s = await conectar();
      socks[nombre] = s;
      toks[nombre] = (await pedir(s, "jugador:unirse", { codigo: sala.codigo, nombre })).token;
      s.on("estado", (e) => (ultimo[nombre] = e));
    }
    host.emit("host:iniciar", sala.codigo);
    await new Promise((r) => setTimeout(r, 100));
    const p = srv.salas.get(sala.codigo)!.partida!;
    p.jugadores.j0.aliados = ["j1"]; // Ana y Bruno son aliados; Cami no
    p.jugadores.j1.aliados = ["j0"];

    socks.Ana.emit("jugador:decidir", { token: toks.Ana, accion: "explorar", zonaDestino: "pradera" });
    await new Promise((r) => setTimeout(r, 150));
    expect(ultimo.Bruno.aliadosDecidieron).toEqual([{ id: "j0", nombre: "Ana", accion: "explorar", zona: "pradera" }]);
    expect(ultimo.Cami.aliadosDecidieron).toEqual([]);
    expect(ultimo.Ana.aliadosDecidieron).toEqual([]); // Bruno todavía no decidió
  });
});
