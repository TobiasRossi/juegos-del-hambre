import { describe, expect, it } from "vitest";
import { crearPartida } from "../src/motor";
import { narrarPara } from "../src/narrador";
import { armarRecap } from "../src/recap";
import type { Evento } from "../src/tipos";

const GENTE = ["a", "b", "c", "d"].map((id, i) => ({ id, nombre: ["Ana", "Bruno", "Cami", "Dante"][i], genero: "x" as const }));
const p = crearPartida(GENTE, 1).partida;
const ev = (tipo: Evento["tipo"], actores: string[], datos: Record<string, unknown> = {}, visible: Evento["visible"] = "todos"): Evento => ({ dia: 2, tipo, actores, datos, visible });

describe("resumen anónimo del día", () => {
  const eventos: Evento[] = [
    ev("encuentro", ["a", "b"], {}, ["a", "b"]),
    ev("traicion", ["a", "b"], { eraAliado: false }, ["a", "b"]),
    ev("pelea", ["a", "b"], { danoAlPerdedor: 50 }, ["a", "b"]),
    ev("muerte", ["b"], { causa: "una pelea", asesino: "a" }),
    ev("encuentro", ["c", "d"], {}, ["c", "d"]),
    ev("alianza", ["c", "d"], {}, ["c", "d"]),
    ev("muerte", ["d"], { causa: "veneno", asesino: null }),
    ev("cierre_zona", [], { zona: "rio" }),
    ev("tormenta", []),
    ev("banquete", [], {}),
  ];
  const r = armarRecap(eventos, p);

  it("lista a los caídos en orden, sin causa ni autor", () => {
    expect(r.caidos).toEqual(["Bruno", "Dante"]);
    expect(JSON.stringify(r)).not.toMatch(/pelea"|veneno|asesino|Ana/);
  });

  it("incluye las novedades de la arena y conteos sin nombres", () => {
    expect(r.zonaCerrada).toBe("rio");
    expect(r.tormenta).toBe(true);
    expect(r.banquete).toBe(true);
    expect(r.stats).toEqual({ encuentros: 2, peleas: 1, alianzas: 1, traiciones: 1 });
  });

  it("el banquete inicial del día 1 no cuenta como novedad, y el duelo muestra a los dos finalistas", () => {
    const r2 = armarRecap([ev("banquete", [], { inicial: true }), ev("duelo", ["a", "c"])], p);
    expect(r2.banquete).toBe(false);
    expect(r2.duelo).toEqual({ a: "Ana", b: "Cami" });
    expect(r2.caidos).toEqual([]);
    expect(r2.zonaCerrada).toBeNull();
  });
});

describe("cañonazos en el celular", () => {
  const muerte = ev("muerte", ["b"], { causa: "una pelea", asesino: "a" });
  it("un tercero solo sabe quién cayó", () => {
    const t = narrarPara(muerte, p, "c");
    expect(t).toContain("Bruno");
    expect(t).not.toMatch(/pelea|Ana|a manos/);
  });
  it("la víctima y el autor sí ven los detalles", () => {
    expect(narrarPara(muerte, p, "b")).toContain("una pelea");
    expect(narrarPara(muerte, p, "a")).toContain("a manos de Ana");
  });
});
