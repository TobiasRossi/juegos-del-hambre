// Prueba de humo de la interfaz: carga public/index.html en jsdom con un socket falso
// y le manda estados reales del motor, para verificar que cada pantalla se renderiza sin errores.
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { crearPartida, vistaPara } from "../src/motor";
import type { Partida } from "../src/tipos";

const REGLAS = {
  danoZonaCerrada: 30, cierreInicio: 2, cierreCada: 2,
  armas: { hacha: { golpes: 1, dano: 40 }, espada: { golpes: 2, dano: 20 }, daga: { golpes: 4, dano: 10 } },
};
const GENTE = [
  { id: "a", nombre: "Ana", genero: "f" as const },
  { id: "b", nombre: "Bruno", genero: "m" as const },
  { id: "c", nombre: "Cami", genero: "x" as const },
];

function montar(ruta = "/", sesion?: object) {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const js = html.split("<script>")[1].split("</script>")[0];
  const dom = new JSDOM(`<!doctype html><body><main id="app"></main></body>`, {
    url: "http://localhost" + ruta,
    runScripts: "outside-only",
  });
  if (sesion) dom.window.localStorage.setItem("hg_sesion", JSON.stringify(sesion));
  const handlers: Record<string, (...a: any[]) => void> = {};
  const enviados: [string, any][] = [];
  const socket = {
    on: (ev: string, fn: (...a: any[]) => void) => void (handlers[ev] = fn),
    emit: (ev: string, ...args: any[]) => void enviados.push([ev, args[0]]),
  };
  (dom.window as any).io = () => socket;
  dom.window.eval(js);
  const doc = dom.window.document;
  return {
    dom, doc, handlers, enviados,
    html: () => doc.getElementById("app")!.innerHTML,
    click: (sel: string) => (doc.querySelector(sel) as HTMLElement).click(),
  };
}

const nueva = (): Partida => crearPartida(GENTE, 1).partida;
const payload = (p: Partida, id: string, extra: object = {}) => ({
  fase: p.fase, diaResumen: p.dia - 1, vista: vistaPara(p, id),
  respondio: false, participa: false, eventosDia: [], reglas: REGLAS, ...extra,
});

describe("cliente: tutorial en el lobby", () => {
  it("tras unirse se muestra el tutorial paso a paso", () => {
    const c = montar();
    c.handlers.connect();
    expect(c.html()).toContain("Entrar a la arena");

    c.handlers.estado({ fase: "lobby", codigo: "ABCD", nombres: ["Ana", "<b>Bruno</b>"], reglas: REGLAS });
    expect(c.html()).toContain("Sala ABCD");
    expect(c.html()).toContain("Cómo se juega");
    expect(c.html()).toContain("El objetivo");
    expect(c.html()).toContain("1 / 9");
    expect(c.html()).not.toContain("<b>Bruno</b>"); // los nombres se escapan
    expect((c.doc.getElementById("tp") as HTMLButtonElement).disabled).toBe(true);

    c.click("#tn");
    expect(c.html()).toContain("2 / 9");
    expect(c.html()).toContain("Tu estado");

    // Si entra otro jugador al lobby, no se pierde la página que estaba leyendo.
    c.handlers.estado({ fase: "lobby", codigo: "ABCD", nombres: ["Ana", "Bruno", "Cami"], reglas: REGLAS });
    expect(c.html()).toContain("2 / 9");

    for (let i = 0; i < 7; i++) c.click("#tn");
    expect(c.html()).toContain("9 / 9");
    expect(c.html()).toContain("Consejos");
    expect(c.html()).toContain("Volver al inicio");
    c.click("#tn");
    expect(c.html()).toContain("1 / 9");
  });

  it("los números de la arena vienen del servidor", () => {
    const c = montar();
    c.handlers.connect();
    c.handlers.estado({ fase: "lobby", codigo: "ABCD", nombres: ["Ana"], reglas: { danoZonaCerrada: 45, cierreInicio: 3, cierreCada: 4 } });
    for (let i = 0; i < 7; i++) c.click("#tn");
    expect(c.html()).toContain("8 / 9");
    expect(c.html()).toContain("45 de vida");
    expect(c.html()).toContain("cada 4 días");
    expect(c.html()).toContain("Desde el día 3");
  });
});

describe("cliente: pantallas de juego", () => {
  const sesion = { codigo: "ABCD", nombre: "Ana", token: "tok" };

  it("eligiendo: muestra acciones, zonas y las reglas siempre a mano (y recuerda si estaban abiertas)", () => {
    const c = montar("/", sesion);
    c.handlers.connect();
    c.handlers.estado(payload(nueva(), "a"));
    expect(c.html()).toContain("¿Qué hacés hoy?");
    expect(c.html()).toContain("Buscar comida");
    expect(c.html()).toContain("Cornucopia");
    expect(c.html()).toContain("📖 Cómo se juega");

    const d = c.doc.querySelector('details[data-k="reglas"]') as HTMLDetailsElement;
    d.open = true;
    d.dispatchEvent(new c.dom.window.Event("toggle"));
    c.handlers.estado(payload(nueva(), "a")); // re-render (otro jugador decidió)
    expect((c.doc.querySelector('details[data-k="reglas"]') as HTMLDetailsElement).open).toBe(true);
  });

  it("confirmar manda la decisión con el token del jugador", () => {
    const c = montar("/", sesion);
    c.handlers.connect();
    c.handlers.estado(payload(nueva(), "a"));
    c.click('[data-a="cazar"]');
    c.click("#ok");
    const ultimo = c.enviados[c.enviados.length - 1];
    expect(ultimo[0]).toBe("jugador:decidir");
    expect(ultimo[1]).toMatchObject({ token: "tok", accion: "cazar", usar: [] });
  });

  it("zonas cerradas: se resaltan y avisan del daño", () => {
    const p = nueva();
    p.zonasCerradas = ["rio"];
    p.jugadores.a.zona = "rio";
    const c = montar("/", sesion);
    c.handlers.connect();
    c.handlers.estado(payload(p, "a"));
    expect(c.html()).toContain("Estás en una zona cerrada");
    expect(c.html()).toContain("30 de vida");
    expect(c.doc.querySelector('button[data-z="rio"].cerrada')).toBeTruthy();
    expect(c.doc.querySelector('button[data-z="bosque"].cerrada')).toBeFalsy();
  });

  it("ofertas de arma: se elige entre varias y se envía la elegida", () => {
    const p = nueva();
    p.jugadores.a.arma = "daga";
    p.jugadores.a.ofertasArma = ["hacha", "espada"];
    const c = montar("/", sesion);
    c.handlers.connect();
    c.handlers.estado(payload(p, "a"));
    expect(c.html()).toContain("Encontraste armas");
    expect(c.html()).toContain("Hacha (1 golpe de 40)");
    expect(c.html()).toContain("Espada (2 golpes de 20)");
    c.click('[data-arma="espada"]');
    c.click('[data-a="descansar"]');
    c.click("#ok");
    expect(c.enviados[c.enviados.length - 1][1]).toMatchObject({ accion: "descansar", armaElegida: "espada" });
  });

  it("mochila: se eligen los objetos a usar, con las provisiones mostrando solo la señal", () => {
    const p = nueva();
    p.jugadores.a.inventario = ["comida", "comida", "botiquin"];
    p.jugadores.a.provisiones = [{ uid: "u7", tipo: "agua", nombre: "agua de arroyo", nutre: 25, riesgo: true, senal: "sospechosa" }];
    const c = montar("/", sesion);
    c.handlers.connect();
    c.handlers.estado(payload(p, "a"));
    expect(c.html()).toContain("Tu mochila (4/4)");
    expect(c.html()).toContain("aspecto raro");
    expect(c.html()).not.toContain("riesgo");
    c.click('[data-u="comida#0"]');
    c.click('[data-u="comida#1"]');
    c.click('[data-u="u7"]');
    c.click('[data-a="descansar"]');
    c.click("#ok");
    expect(c.enviados[c.enviados.length - 1][1].usar).toEqual(["comida", "comida", "u7"]);
  });

  it("buscar medicina está entre las acciones", () => {
    const c = montar("/", sesion);
    c.handlers.connect();
    c.handlers.estado(payload(nueva(), "a"));
    expect(c.html()).toContain("Buscar medicina");
  });

  it("aliados: se ve qué decidieron y se puede acompañarlos", () => {
    const c = montar("/", sesion);
    c.handlers.connect();
    c.handlers.estado(payload(nueva(), "a", { aliadosDecidieron: [{ id: "b", nombre: "Bruno", accion: "explorar", zona: "pradera" }] }));
    expect(c.html()).toContain("Tus aliados ya decidieron");
    expect(c.html()).toContain("Bruno");
    expect(c.html()).toContain("Explorar");
    c.click('[data-ir="pradera"]');
    c.click('[data-a="descansar"]');
    c.click("#ok");
    expect(c.enviados[c.enviados.length - 1][1]).toMatchObject({ accion: "descansar", zonaDestino: "pradera" });
  });

  it("hallazgos: se muestra la señal (sin el riesgo) y se elige qué hacer", () => {
    const p = nueva();
    p.fase = "hallazgos";
    p.jugadores.a.hallazgo = { uid: "u1", tipo: "comida", nombre: "bayas", nutre: 30, riesgo: true, senal: "sospechosa" };
    const c = montar("/", sesion);
    c.handlers.connect();
    c.handlers.estado(payload(p, "a", { participa: true }));
    expect(c.html()).toContain("¡Encontraste algo!");
    expect(c.html()).toContain("bayas");
    expect(c.html()).toContain("no termina de cerrar");
    expect(c.html()).toContain("no es perfecta");
    expect(c.html()).not.toContain("riesgo");
    c.click('[data-h="tirar"]');
    expect(c.enviados[c.enviados.length - 1]).toEqual(["jugador:hallazgo", { token: "tok", opcion: "tirar" }]);

    c.handlers.estado(payload(p, "b", { participa: false }));
    expect(c.html()).toContain("Otros revisan");
  });

  it("encuentro: se ve el arma del rival; en el duelo final solo se puede atacar", () => {
    const p = nueva();
    p.fase = "encuentros";
    p.jugadores.b.arma = "hacha";
    p.encuentros = [{ id: "x", zona: "cornucopia", a: "a", b: "b", aliados: false, duelo: true, opciones: { a: ["atacar"], b: ["atacar"] } }];
    const c = montar("/", sesion);
    c.handlers.connect();
    c.handlers.estado(payload(p, "a", { participa: true, eventosDia: ["Ana explora la zona."] }));
    expect(c.html()).toContain("Duelo final");
    expect(c.html()).toContain("Bruno");
    expect(c.html()).toContain("Hacha");
    expect(c.html()).toContain("Ana explora la zona.");
    expect(c.doc.querySelectorAll("[data-o]")).toHaveLength(1);
    c.click('[data-o="atacar"]');
    expect(c.enviados[c.enviados.length - 1]).toEqual(["jugador:encuentro", { token: "tok", opcion: "atacar" }]);

    c.handlers.estado(payload(p, "c", { participa: false }));
    expect(c.html()).toContain("Otros se cruzan");
  });

  it("resumen, caído y fin de partida", () => {
    const p = nueva();
    const c = montar("/", sesion);
    c.handlers.connect();
    c.handlers.estado(payload(p, "a", { fase: "resumen", diaResumen: 1, eventosDia: ["Algo pasó."] }));
    expect(c.html()).toContain("Resumen del día 1");
    expect(c.html()).toContain("Algo pasó.");
    expect(c.html()).toContain("Cuando el host avance");

    p.jugadores.a.vivo = false;
    c.handlers.estado(payload(p, "a"));
    expect(c.html()).toContain("Caíste");

    p.jugadores.a.vivo = true;
    p.fase = "fin";
    p.ganador = "a";
    c.handlers.estado(payload(p, "a"));
    expect(c.html()).toContain("Ganaste");
  });
});

describe("cliente: pantalla del host", () => {
  it("lobby con QR de bots y botón de empezar", () => {
    const c = montar("/host");
    c.handlers.connect();
    expect(c.enviados[0][0]).toBe("host:crear");
    c.handlers["host:estado"]({ fase: "lobby", codigo: "ABCD", nombres: ["Ana", "Roble 🤖"] });
    expect(c.html()).toContain("ABCD");
    expect(c.html()).toContain("+3 bots");
    c.click("#b3");
    expect(c.enviados[c.enviados.length - 1]).toEqual(["host:bots", { codigo: "ABCD", accion: "agregar", n: 3 }]);
    c.click("#go");
    expect(c.enviados[c.enviados.length - 1]).toEqual(["host:iniciar", "ABCD"]);
  });

  it("partida: quién decidió, zonas cerradas, forzar avance, resumen y fin", () => {
    const c = montar("/host");
    c.handlers.connect();
    const base = {
      codigo: "ABCD", dia: 2, diaResumen: 1, vivos: 2, total: 3, zonasCerradas: ["rio"], feed: ["☠  Suena un cañonazo: cae Cami."],
      hoy: [], pendientes: [], duelo: false, enEncuentro: 0,
      roster: [
        { nombre: "Ana", vivo: true, listo: true, conectado: true },
        { nombre: "Bruno", vivo: true, listo: false, conectado: false },
        { nombre: "Cami", vivo: false },
      ],
    };
    c.handlers["host:estado"]({ ...base, fase: "eligiendo" });
    expect(c.html()).toContain("✅ Ana");
    expect(c.html()).toContain("📵 Bruno");
    expect(c.html()).toContain("☠ Cami");
    expect(c.html()).toContain("chip cerrada");
    c.click("#forzar");
    expect(c.enviados[c.enviados.length - 1]).toEqual(["host:forzar", "ABCD"]);

    c.handlers["host:estado"]({ ...base, fase: "encuentros", pendientes: ["Ana"], enEncuentro: 2, duelo: true });
    expect(c.html()).toContain("Faltan decidir");
    expect(c.html()).toContain("Duelo final");

    c.handlers["host:estado"]({ ...base, fase: "hallazgos", pendientes: ["Ana"], enHallazgo: 1 });
    expect(c.html()).toContain("revisan lo que encontraron");
    expect(c.html()).toContain("Faltan decidir");

    c.handlers["host:estado"]({ ...base, fase: "resumen", dia: 3, diaResumen: 2, hoy: ["☠  Suena un cañonazo: cae Bruno."] });
    expect(c.html()).toContain("Resumen del día 2");
    expect(c.html()).toContain("Siguiente día (3)");
    c.click("#sig");
    expect(c.enviados[c.enviados.length - 1]).toEqual(["host:siguiente", "ABCD"]);

    c.handlers["host:estado"]({ ...base, fase: "fin", ganador: "Ana" });
    expect(c.html()).toContain("Gana Ana");
  });
});
