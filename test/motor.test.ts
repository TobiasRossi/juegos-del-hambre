import { describe, expect, it } from "vitest";
import {
  crearPartida,
  eventosPara,
  opcionesEncuentro,
  resolverAcciones,
  resolverEncuentros,
  resolverHallazgos,
  vistaPara,
} from "../src/motor";
import { jugarPartida } from "../src/simular";
import { PERSONALIDADES } from "../src/bots";
import type { Arma, Decision, Encuentro, OpcionEncuentro, Partida } from "../src/tipos";

const GENTE = [
  { id: "a", nombre: "Ana", genero: "f" as const },
  { id: "b", nombre: "Bruno", genero: "m" as const },
  { id: "c", nombre: "Cami", genero: "x" as const },
  { id: "d", nombre: "Dante", genero: "m" as const },
];

const nueva = (semilla = 1): Partida => crearPartida(GENTE, semilla).partida;

/** Arma una partida en fase "encuentros" con un único cruce entre `a` y `b`. */
function conEncuentro(aliados = false, semilla = 1): Partida {
  const p = nueva(semilla);
  p.fase = "encuentros";
  p.jugadores.a.zona = p.jugadores.b.zona = "bosque";
  if (aliados) {
    p.jugadores.a.aliados = ["b"];
    p.jugadores.b.aliados = ["a"];
  }
  const enc: Encuentro = {
    id: "t",
    zona: "bosque",
    a: "a",
    b: "b",
    aliados,
    opciones: {
      a: opcionesEncuentro(p.jugadores.a, p.jugadores.b),
      b: opcionesEncuentro(p.jugadores.b, p.jugadores.a),
    },
  };
  p.encuentros = [enc];
  return p;
}

describe("pureza y determinismo", () => {
  it("mismo estado + mismas decisiones = mismo resultado", () => {
    const dec: Record<string, Decision> = { a: { accion: "cazar" }, b: { accion: "explorar" } };
    const r1 = resolverAcciones(nueva(42), dec);
    const r2 = resolverAcciones(nueva(42), dec);
    expect(r1).toEqual(r2);
  });

  it("semillas distintas dan partidas distintas", () => {
    const r1 = resolverAcciones(nueva(1), {});
    const r2 = resolverAcciones(nueva(2), {});
    expect(JSON.stringify(r1.partida)).not.toEqual(JSON.stringify(r2.partida));
  });

  it("no muta la partida de entrada", () => {
    const p = nueva(5);
    const antes = JSON.stringify(p);
    resolverAcciones(p, { a: { accion: "cazar", zonaDestino: "bosque" } });
    expect(JSON.stringify(p)).toEqual(antes);
  });

  it("quien no decide (timeout) descansa", () => {
    const r = resolverAcciones(nueva(3), {});
    for (const j of Object.values(r.partida.jugadores)) expect(j.ultimaAccion).toBe("descansar");
  });
});

describe("encuentros: matriz de resultados", () => {
  it("aliarse + aliarse forma una alianza simétrica", () => {
    const r = resolverEncuentros(conEncuentro(), { a: "aliarse", b: "aliarse" });
    expect(r.partida.jugadores.a.aliados).toContain("b");
    expect(r.partida.jugadores.b.aliados).toContain("a");
    expect(r.eventos.some((e) => e.tipo === "alianza")).toBe(true);
    expect(r.partida.jugadores.a.relaciones.b).toBeGreaterThan(0);
  });

  it("atacar contra aliarse es una traición: sin alianza y relación rota", () => {
    const r = resolverEncuentros(conEncuentro(), { a: "atacar", b: "aliarse" });
    expect(r.eventos.some((e) => e.tipo === "traicion")).toBe(true);
    expect(r.partida.jugadores.a.aliados).not.toContain("b");
    expect(r.partida.jugadores.b.relaciones.a).toBeLessThanOrEqual(-60);
  });

  it("huir + huir no cambia la vida de nadie", () => {
    const p = conEncuentro();
    const r = resolverEncuentros(p, { a: "huir", b: "huir" });
    expect(r.eventos.some((e) => e.tipo === "evitan")).toBe(true);
    expect(r.eventos.some((e) => e.tipo === "pelea")).toBe(false);
  });

  it("aliarse contra huir es un rechazo y no hay alianza", () => {
    const r = resolverEncuentros(conEncuentro(), { a: "aliarse", b: "huir" });
    expect(r.eventos.some((e) => e.tipo === "rechazo")).toBe(true);
    expect(r.partida.jugadores.a.aliados).toEqual([]);
  });

  it("atacar + atacar produce una pelea", () => {
    const r = resolverEncuentros(conEncuentro(), { a: "atacar", b: "atacar" });
    expect(r.eventos.some((e) => e.tipo === "pelea")).toBe(true);
  });

  it("entre aliados, traicionar rompe la alianza", () => {
    const r = resolverEncuentros(conEncuentro(true), { a: "traicionar", b: "lealtad" });
    expect(r.partida.jugadores.a.aliados).not.toContain("b");
    expect(r.partida.jugadores.b.aliados).not.toContain("a");
    expect(r.eventos.some((e) => e.tipo === "traicion")).toBe(true);
  });

  it("entre aliados, lealtad + lealtad mantiene la alianza", () => {
    const r = resolverEncuentros(conEncuentro(true), { a: "lealtad", b: "lealtad" });
    expect(r.partida.jugadores.a.aliados).toContain("b");
    expect(r.eventos.some((e) => e.tipo === "lealtad")).toBe(true);
  });

  it("sin elección válida: extraños se evitan y aliados siguen leales", () => {
    const r1 = resolverEncuentros(conEncuentro(), {});
    expect(r1.eventos.some((e) => e.tipo === "evitan")).toBe(true);
    const r2 = resolverEncuentros(conEncuentro(true), { a: "atacar" as never });
    expect(r2.partida.jugadores.a.aliados).toContain("b");
  });

  it("'perdonar' solo se ofrece si la relación es muy mala", () => {
    const p = nueva();
    expect(opcionesEncuentro(p.jugadores.a, p.jugadores.b)).not.toContain("perdonar");
    p.jugadores.a.relaciones.b = -70;
    expect(opcionesEncuentro(p.jugadores.a, p.jugadores.b)).toContain("perdonar");
  });

  it("perdonar + aliarse reconcilia y forma alianza", () => {
    const p = conEncuentro();
    p.jugadores.a.relaciones.b = -70;
    p.encuentros[0].opciones.a = opcionesEncuentro(p.jugadores.a, p.jugadores.b);
    const r = resolverEncuentros(p, { a: "perdonar", b: "aliarse" });
    expect(r.eventos.some((e) => e.tipo === "perdon")).toBe(true);
    expect(r.partida.jugadores.a.aliados).toContain("b");
    expect(r.partida.jugadores.a.relaciones.b).toBeGreaterThan(-70);
  });
});

describe("reglas del día", () => {
  it("dos jugadores escondidos nunca se encuentran", () => {
    for (let s = 1; s <= 60; s++) {
      const p = nueva(s);
      for (const id of ["a", "b"]) p.jugadores[id].zona = "bosque";
      p.jugadores.c.zona = p.jugadores.d.zona = "cueva";
      const dec: Record<string, Decision> = {
        a: { accion: "esconderse" },
        b: { accion: "esconderse" },
        c: { accion: "esconderse" },
        d: { accion: "esconderse" },
      };
      const r = resolverAcciones(p, dec);
      expect(r.eventos.filter((e) => e.tipo === "encuentro")).toHaveLength(0);
    }
  });

  it("una zona cerrada hace daño a quien se queda", () => {
    const p = nueva(9);
    p.zonasCerradas = ["bosque"];
    const r = resolverAcciones(p, { a: { accion: "descansar", zonaDestino: "bosque" } });
    expect(r.eventos.some((e) => e.tipo === "dano_zona" && e.actores[0] === "a")).toBe(true);
    expect(r.partida.jugadores.a.vida).toBeLessThanOrEqual(75); // -30 por la zona cerrada (+ cura máx. del día)
  });

  it("un aliado cerca da ventaja en la pelea (estadísticamente)", () => {
    let conApoyo = 0;
    const N = 300;
    for (let s = 1; s <= N; s++) {
      const p = conEncuentro(false, s);
      p.jugadores.c.zona = "bosque";
      p.jugadores.a.aliados = ["c"];
      p.jugadores.c.aliados = ["a"];
      const r = resolverEncuentros(p, { a: "atacar", b: "atacar" });
      const pelea = r.eventos.find((e) => e.tipo === "pelea");
      if (pelea?.actores[0] === "a") conApoyo++;
    }
    expect(conApoyo / N).toBeGreaterThan(0.6);
  });

  it("la partida termina cuando queda un solo jugador", () => {
    const p = nueva(4);
    for (const id of ["b", "c", "d"]) p.jugadores[id].vivo = false;
    const r = resolverAcciones(p, {});
    expect(r.partida.fase).toBe("fin");
    expect(r.partida.ganador).toBe("a");
  });

  it("un aliado que muere sale de la lista de aliados de los demás", () => {
    const p = conEncuentro(true);
    p.jugadores.b.vida = 1;
    p.jugadores.a.vida = 100;
    // Forzamos que b muera por traición de a.
    const r = resolverEncuentros(p, { a: "traicionar", b: "lealtad" });
    for (const j of Object.values(r.partida.jugadores)) {
      for (const id of j.aliados) expect(r.partida.jugadores[id].vivo).toBe(true);
    }
  });
});

describe("privacidad: lo que ve cada celular", () => {
  it("la vista no expone stats ni nombres de otros jugadores", () => {
    const p = nueva(8);
    p.jugadores.b.vida = 37;
    const v = vistaPara(p, "a");
    const json = JSON.stringify(v);
    expect(v.vivos).toBe(4);
    expect(v).not.toHaveProperty("jugadores");
    expect(json).not.toContain("Bruno");
    expect(json).not.toContain("Cami");
    expect(v.yo.vida).toBe(100);
  });

  it("los aliados sí aparecen (nombre y si siguen vivos), pero no sus stats", () => {
    const p = nueva(8);
    p.jugadores.a.aliados = ["b"];
    p.jugadores.b.aliados = ["a"];
    p.jugadores.b.vida = 12;
    const v = vistaPara(p, "a");
    expect(v.yo.aliados).toEqual([{ id: "b", nombre: "Bruno", vivo: true }]);
    expect(JSON.stringify(v)).not.toContain("12");
  });

  it("en fase de encuentros, solo el involucrado ve su cruce y sus opciones", () => {
    const p = conEncuentro();
    expect(vistaPara(p, "a").encuentro?.con.nombre).toBe("Bruno");
    expect(vistaPara(p, "c").encuentro).toBeUndefined();
  });

  it("los eventos privados no llegan a terceros; las muertes son públicas", () => {
    const r = resolverAcciones(nueva(11), {});
    for (const e of eventosPara(r.eventos, "d")) {
      expect(e.visible === "todos" || e.visible.includes("d")).toBe(true);
    }
  });
});

describe("invariantes en partidas completas con bots", () => {
  it("200 partidas: terminan, stats en rango y alianzas coherentes", () => {
    for (let s = 1; s <= 200; s++) {
      const n = 6 + (s % 15); // de 6 a 20 jugadores
      const pers = Array.from({ length: n }, (_, i) => PERSONALIDADES[(i + s) % PERSONALIDADES.length]);
      const { partida: p, metricas } = jugarPartida(s, pers);
      expect(p.fase).toBe("fin");
      expect(metricas.dias).toBeLessThan(60);
      for (const j of Object.values(p.jugadores)) {
        for (const k of ["vida", "hambre", "sed", "energia"] as const) {
          expect(j[k]).toBeGreaterThanOrEqual(0);
          expect(j[k]).toBeLessThanOrEqual(100);
        }
        if (!j.vivo) expect(j.aliados).toEqual([]);
        for (const id of j.aliados) {
          expect(p.jugadores[id].vivo).toBe(true);
          expect(p.jugadores[id].aliados).toContain(j.id);
        }
        expect(j.inventario.length).toBeLessThanOrEqual(4);
      }
      expect(Object.values(p.jugadores).filter((j) => j.vivo).length).toBeLessThanOrEqual(1);
    }
  });
});

describe("zonas: cierre por calendario", () => {
  it("se cierra una zona cada 2 días (2, 4, 6) y la Cornucopia nunca", () => {
    const gente = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, nombre: `P${i}`, genero: "x" as const }));
    let p = crearPartida(gente, 3).partida;
    const esconderse: Record<string, Decision> = Object.fromEntries(
      gente.map((g) => [g.id, { accion: "esconderse" as const }]),
    ); // escondidos en la Cornucopia: sin encuentros, no pasan por zonas cerradas
    for (let dia = 1; dia <= 6; dia++) {
      expect(p.zonasCerradas.length).toBe(Math.floor(p.dia / 2));
      expect(p.zonasCerradas).not.toContain("cornucopia");
      if (p.fase === "fin") break;
      p = resolverAcciones(p, esconderse).partida;
    }
  });
});

describe("encuentros: no son obligatorios", () => {
  const contar = (n: number, semillas: number) => {
    let encuentros = 0;
    for (let s = 1; s <= semillas; s++) {
      const gente = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, nombre: `P${i}`, genero: "x" as const }));
      const p = crearPartida(gente, s).partida;
      for (const j of Object.values(p.jugadores)) j.zona = "bosque";
      const dec = Object.fromEntries(gente.map((g) => [g.id, { accion: "descansar" as const }]));
      const r = resolverAcciones(p, dec);
      encuentros += r.eventos.filter((e) => e.tipo === "encuentro").length;
    }
    return encuentros;
  };

  it("dos jugadores en la misma zona se cruzan solo a veces", () => {
    const frecuencia = contar(2, 400) / 400;
    expect(frecuencia).toBeGreaterThan(0.15);
    expect(frecuencia).toBeLessThan(0.5);
  });

  it("con más jugadores en la zona, a cada uno le toca cruzarse más seguido", () => {
    const porJugador2 = contar(2, 300) / 300 / 2 * 2; // encuentros por partida × 2 jugadores / 2
    const porJugador8 = (contar(8, 300) / 300) * 2 / 8;
    const p2 = (contar(2, 300) / 300) * 2 / 2;
    expect(porJugador8).toBeGreaterThan(p2);
    expect(porJugador8).toBeGreaterThan(0.6);
    expect(porJugador2).toBeLessThan(0.5);
  });
});

describe("armas: combate por golpes", () => {
  /** Peleas entre `a` y `b` (ambos con 100 de vida, sin aliados): victorias de `a` y daño que `a` le causó a `b`. */
  function peleas(armaA: Arma | undefined, armaB: Arma | undefined, via: "mutua" | "sorpresa" = "mutua", n = 800) {
    let victorias = 0;
    const danos: number[] = [];
    for (let s = 1; s <= n; s++) {
      const p = conEncuentro(false, s);
      p.jugadores.a.arma = armaA;
      p.jugadores.b.arma = armaB;
      const r = resolverEncuentros(p, via === "mutua" ? { a: "atacar", b: "atacar" } : { a: "atacar", b: "aliarse" });
      const pelea = r.eventos.find((e) => e.tipo === "pelea")!;
      const gano = pelea.actores[0] === "a";
      if (gano) victorias++;
      danos.push((gano ? pelea.datos.danoAlPerdedor : pelea.datos.danoAlGanador) as number);
    }
    const media = danos.reduce((s, x) => s + x, 0) / n;
    const varianza = danos.reduce((s, x) => s + (x - media) ** 2, 0) / n;
    return { tasa: victorias / n, media, varianza };
  }

  it("las tres armas causan un daño por pelea parecido, y mucho más que los puños", () => {
    for (const arma of ["daga", "espada", "hacha"] as Arma[]) {
      const { media } = peleas(arma, undefined);
      expect(media).toBeGreaterThan(48);
      expect(media).toBeLessThan(64);
    }
    expect(peleas(undefined, undefined).media).toBeLessThan(30);
  });

  it("lo que cambia es cómo llega el daño: la daga es pareja, el hacha es de todo o nada", () => {
    const daga = peleas("daga", undefined).varianza;
    const espada = peleas("espada", undefined).varianza;
    const hacha = peleas("hacha", undefined).varianza;
    expect(hacha).toBeGreaterThan(espada);
    expect(espada).toBeGreaterThan(daga);
  });

  it("estar armado gana la mayoría de las peleas contra alguien sin arma", () => {
    for (const arma of ["daga", "espada", "hacha"] as Arma[]) expect(peleas(arma, undefined).tasa).toBeGreaterThan(0.75);
  });

  it("atacar por sorpresa regala una ronda: se causa bastante más daño que en una pelea pareja", () => {
    const pareja = peleas("espada", "espada", "mutua").media;
    const sorpresa = peleas("espada", "espada", "sorpresa").media;
    expect(sorpresa).toBeGreaterThan(pareja * 1.25);
  });

  it("los aliados en la zona potencian los golpes", () => {
    let sinApoyo = 0;
    let conApoyo = 0;
    const N = 600;
    for (let s = 1; s <= N; s++) {
      for (const apoyo of [false, true]) {
        const p = conEncuentro(false, s);
        p.jugadores.a.arma = "espada";
        p.jugadores.b.arma = "espada";
        if (apoyo) {
          p.jugadores.c.zona = "bosque";
          p.jugadores.a.aliados = ["c"];
          p.jugadores.c.aliados = ["a"];
        }
        const pelea = resolverEncuentros(p, { a: "atacar", b: "atacar" }).eventos.find((e) => e.tipo === "pelea")!;
        const dano = (pelea.actores[0] === "a" ? pelea.datos.danoAlPerdedor : pelea.datos.danoAlGanador) as number;
        if (apoyo) conApoyo += dano;
        else sinApoyo += dano;
      }
    }
    expect(conApoyo / N).toBeGreaterThan((sinApoyo / N) * 1.15);
  });

  it("quedarse en la Cornucopia da chances (no certeza) de hallar un arma", () => {
    let conArma = 0;
    const N = 300;
    for (let s = 1; s <= N; s++) {
      const p = nueva(s);
      p.banqueteHoy = false;
      const r = resolverAcciones(p, { a: { accion: "descansar" } });
      if (r.partida.jugadores.a.arma) conArma++;
    }
    expect(conArma / N).toBeGreaterThan(0.15);
    expect(conArma / N).toBeLessThan(0.45);
  });

  it("matar a alguien arma al ganador si no tenía", () => {
    const p = conEncuentro();
    p.jugadores.b.arma = "hacha";
    p.jugadores.b.vida = 1;
    p.jugadores.b.energia = 0;
    const r = resolverEncuentros(p, { a: "atacar", b: "atacar" });
    expect(r.partida.jugadores.b.vivo).toBe(false);
    expect(r.partida.jugadores.a.arma).toBe("hacha");
  });

  it("si el ganador ya tenía arma, la del caído queda como una oferta más", () => {
    let mato = 0;
    for (let s = 1; s <= 60; s++) {
      const p = conEncuentro(false, s);
      p.jugadores.a.arma = "daga";
      p.jugadores.a.ofertasArma = ["espada"];
      p.jugadores.b.arma = "hacha";
      p.jugadores.b.vida = 1;
      p.jugadores.b.energia = 0;
      const r = resolverEncuentros(p, { a: "atacar", b: "atacar" });
      if (r.partida.jugadores.b.vivo) continue;
      mato++;
      expect(r.partida.jugadores.a.arma).toBe("daga");
      expect([...r.partida.jugadores.a.ofertasArma].sort()).toEqual(["espada", "hacha"]);
    }
    expect(mato).toBeGreaterThan(30);
  });
});

describe("elegir arma y ver el arma del rival", () => {
  const conOfertas = (ofertas: Arma[]) => {
    const p = nueva(21);
    p.jugadores.a.zona = "bosque"; // fuera de la Cornucopia: no aparecen ofertas nuevas ese día
    p.jugadores.a.arma = "daga";
    p.jugadores.a.ofertasArma = ofertas;
    return p;
  };

  it("la vista muestra todas las ofertas pendientes", () => {
    expect(vistaPara(conOfertas(["hacha", "espada"]), "a").yo.ofertasArma).toEqual(["hacha", "espada"]);
  });

  it("armaElegida reemplaza el arma por una de las ofrecidas y limpia las ofertas", () => {
    const r = resolverAcciones(conOfertas(["hacha"]), { a: { accion: "descansar", armaElegida: "hacha" } });
    expect(r.partida.jugadores.a.arma).toBe("hacha");
    expect(r.partida.jugadores.a.ofertasArma).toEqual([]);
    expect(r.eventos.some((e) => e.tipo === "cambio_arma" && e.visible !== "todos")).toBe(true);
  });

  it("con varias ofertas (ej. una hallada y otra de un patrocinador) se puede elegir cualquiera", () => {
    const r = resolverAcciones(conOfertas(["hacha", "espada"]), { a: { accion: "descansar", armaElegida: "espada" } });
    expect(r.partida.jugadores.a.arma).toBe("espada");
    expect(r.partida.jugadores.a.ofertasArma).toEqual([]);
  });

  it("sin elegir, o eligiendo algo que no se ofreció, se conserva el arma y las ofertas se descartan", () => {
    for (const dec of [{ accion: "descansar" as const }, { accion: "descansar" as const, armaElegida: "espada" as Arma }, undefined]) {
      const r = resolverAcciones(conOfertas(["hacha"]), dec ? { a: dec } : {});
      expect(r.partida.jugadores.a.arma).toBe("daga");
      expect(r.partida.jugadores.a.ofertasArma).toEqual([]);
    }
  });

  it("sin ofertas, armaElegida no hace nada", () => {
    const r = resolverAcciones(conOfertas([]), { a: { accion: "descansar", armaElegida: "hacha" } });
    expect(r.partida.jugadores.a.arma).toBe("daga");
  });

  it("al hallar un arma teniendo otra queda como oferta, no se pisa sola", () => {
    let ofertas = 0;
    for (let s = 1; s <= 400; s++) {
      const p = nueva(s);
      p.jugadores.a.zona = "bosque";
      p.jugadores.a.arma = "espada";
      const r = resolverAcciones(p, { a: { accion: "explorar" } });
      const a = r.partida.jugadores.a;
      expect(a.arma).toBe("espada");
      if (a.ofertasArma.length) ofertas++;
    }
    expect(ofertas).toBeGreaterThan(0);
  });

  it("en un encuentro se ve el arma del rival y nada más de sus stats", () => {
    const p = conEncuentro();
    p.jugadores.b.arma = "hacha";
    p.jugadores.b.vida = 33;
    const v = vistaPara(p, "a");
    expect(v.encuentro?.con).toEqual({ id: "b", nombre: "Bruno", arma: "hacha" });
    expect(JSON.stringify(v)).not.toContain("33");
    p.jugadores.b.arma = undefined;
    expect(vistaPara(p, "a").encuentro?.con.arma).toBeNull();
  });
});

describe("hallazgos de comida y agua", () => {
  const buscando = (semilla: number, accion: "buscar_comida" | "buscar_agua" = "buscar_comida") => {
    const p = nueva(semilla);
    p.jugadores.a.zona = p.jugadores.b.zona = p.jugadores.c.zona = p.jugadores.d.zona = "pradera";
    const dec: Record<string, Decision> = { a: { accion }, b: { accion: "esconderse" }, c: { accion: "esconderse" }, d: { accion: "esconderse" } };
    return resolverAcciones(p, dec);
  };
  const enHallazgos = (): Partida => {
    const p = nueva(3);
    p.fase = "hallazgos";
    p.jugadores.a.hambre = 50;
    p.jugadores.a.hallazgo = { uid: "u1", tipo: "comida", nombre: "bayas", nutre: 30, riesgo: false, senal: "sana" };
    return p;
  };

  it("buscar comida deja un hallazgo pendiente (no come solo) y el riesgo queda oculto", () => {
    let visto = false;
    for (let s = 1; s <= 200 && !visto; s++) {
      const r = buscando(s);
      if (r.partida.fase !== "hallazgos") continue;
      visto = true;
      const a = r.partida.jugadores.a;
      expect(a.hallazgo).toBeTruthy();
      expect(a.hambre).toBe(100); // todavía no comió nada
      const ev = r.eventos.find((e) => e.tipo === "hallazgo")!;
      expect(ev.visible).toEqual(["a"]);
      expect(ev.datos).not.toHaveProperty("riesgo");
      const v = vistaPara(r.partida, "a");
      expect(v.yo.hallazgo).toEqual({ nombre: a.hallazgo!.nombre, tipo: "comida", senal: a.hallazgo!.senal });
      expect(JSON.stringify(v)).not.toContain("riesgo");
    }
    expect(visto).toBe(true);
  });

  it("si nadie encontró nada, la fase de hallazgos se saltea", () => {
    const p = nueva(4);
    const esc: Decision = { accion: "esconderse" };
    const r = resolverAcciones(p, { a: esc, b: esc, c: esc, d: esc });
    expect(r.partida.fase).not.toBe("hallazgos");
  });

  it("comer lo sano nutre", () => {
    const r = resolverHallazgos(enHallazgos(), { a: "comer" });
    expect(r.eventos.some((e) => e.tipo === "consumo" && e.datos.resultado === "ok")).toBe(true);
    expect(r.partida.jugadores.a.hambre).toBeGreaterThanOrEqual(68); // 50 + 30 − desgaste del día
    expect(r.partida.jugadores.a.hallazgo).toBeUndefined();
  });

  it("comer algo en mal estado envenena y nutre poco", () => {
    const p = enHallazgos();
    p.jugadores.a.hallazgo!.riesgo = true;
    const r = resolverHallazgos(p, { a: "comer" });
    expect(r.eventos.some((e) => e.tipo === "consumo" && e.datos.resultado === "mal")).toBe(true);
    expect(r.partida.jugadores.a.envenenado).toBeGreaterThan(0);
    expect(r.partida.jugadores.a.vida).toBeLessThan(100);
  });

  it("guardar lo pasa a la mochila conservando el riesgo oculto; tirar lo descarta", () => {
    const p = enHallazgos();
    p.jugadores.a.hallazgo!.riesgo = true;
    const g = resolverHallazgos(p, { a: "guardar" });
    expect(g.partida.jugadores.a.provisiones).toHaveLength(1);
    expect(g.partida.jugadores.a.provisiones[0].riesgo).toBe(true);
    expect(JSON.stringify(vistaPara(g.partida, "a").yo.provisiones)).not.toContain("riesgo");
    const t = resolverHallazgos(enHallazgos(), { a: "tirar" });
    expect(t.partida.jugadores.a.provisiones).toHaveLength(0);
    expect(t.eventos.some((e) => e.tipo === "descarte")).toBe(true);
  });

  it("sin decidir se guarda; con la mochila llena se tira", () => {
    expect(resolverHallazgos(enHallazgos(), {}).partida.jugadores.a.provisiones).toHaveLength(1);
    const p = enHallazgos();
    p.jugadores.a.inventario = ["comida", "comida", "botella", "botiquin"];
    const r = resolverHallazgos(p, { a: "guardar" });
    expect(r.partida.jugadores.a.provisiones).toHaveLength(0);
    expect(r.eventos.some((e) => e.tipo === "descarte" && e.datos.llena === true)).toBe(true);
  });

  it("hay menos comida venenosa que antes, y la señal es una pista imperfecta", () => {
    let hallazgos = 0;
    let riesgosos = 0;
    let sospRiesgo = 0;
    let sospSeguro = 0;
    const N = 4000;
    for (let s = 1; s <= N; s++) {
      const h = buscando(s).partida.jugadores.a.hallazgo;
      if (!h) continue;
      hallazgos++;
      if (h.riesgo) {
        riesgosos++;
        if (h.senal === "sospechosa") sospRiesgo++;
      } else if (h.senal === "sospechosa") sospSeguro++;
    }
    expect(riesgosos / N).toBeGreaterThan(0.04);
    expect(riesgosos / N).toBeLessThan(0.09); // antes ~13% en la pradera
    expect(sospRiesgo / riesgosos).toBeGreaterThan(0.5); // avisa seguido…
    expect(sospRiesgo / riesgosos).toBeLessThan(0.8); // …pero no siempre
    expect(sospSeguro / (hallazgos - riesgosos)).toBeGreaterThan(0.1); // y a veces avisa de más
    expect(sospSeguro / (hallazgos - riesgosos)).toBeLessThan(0.3);
  });
});

describe("mochila: se usa a mano", () => {
  const base = () => {
    const p = nueva(30);
    p.jugadores.a.zona = "bosque";
    return p;
  };

  it("usar comida, botella y botiquín cuando el jugador lo elige", () => {
    const p = base();
    const a = p.jugadores.a;
    a.inventario = ["comida", "botella", "botiquin"];
    a.hambre = 40;
    a.vida = 50;
    a.envenenado = 2;
    const r = resolverAcciones(p, { a: { accion: "esconderse", usar: ["comida", "botiquin"] } });
    expect(r.partida.jugadores.a.inventario).toEqual(["botella"]);
    expect(r.partida.jugadores.a.envenenado).toBe(0);
    expect(r.eventos.filter((e) => e.tipo === "item_usado")).toHaveLength(2);
  });

  it("nada se consume solo, ni siquiera con hambre, sed o poca vida", () => {
    const p = base();
    const a = p.jugadores.a;
    a.inventario = ["comida", "botella", "botiquin"];
    a.hambre = 25; // bajo el umbral donde antes se usaba solo, pero sin llegar a 0 esa noche
    a.sed = 25;
    a.vida = 35;
    const r = resolverAcciones(p, { a: { accion: "esconderse" } });
    expect(r.partida.jugadores.a.vivo).toBe(true);
    expect(r.partida.jugadores.a.inventario).toHaveLength(3);
  });

  it("se puede consumir una provisión guardada por su uid, y lo que no existe se ignora", () => {
    const p = base();
    p.jugadores.a.hambre = 40;
    p.jugadores.a.provisiones = [{ uid: "u9", tipo: "comida", nombre: "raíces", nutre: 18, riesgo: false, senal: "sana" }];
    const r = resolverAcciones(p, { a: { accion: "esconderse", usar: ["u9", "u404", "botiquin"] } });
    expect(r.partida.jugadores.a.provisiones).toHaveLength(0);
    expect(r.eventos.filter((e) => e.tipo === "consumo")).toHaveLength(1);
  });
});

describe("medicina y esconderse", () => {
  it("buscar medicina puede curar el envenenamiento", () => {
    let curados = 0;
    const N = 400;
    for (let s = 1; s <= N; s++) {
      const p = nueva(s);
      p.jugadores.a.zona = "bosque";
      p.jugadores.a.envenenado = 2;
      const r = resolverAcciones(p, { a: { accion: "buscar_medicina" } });
      const cura = r.eventos.some((e) => e.tipo === "accion" && e.datos.resultado === "hierbas_curativas");
      if (cura) {
        curados++;
        expect(r.partida.jugadores.a.envenenado).toBe(0);
      }
    }
    expect(curados / N).toBeGreaterThan(0.2);
    expect(curados / N).toBeLessThan(0.6); // no es automático
  });

  it("esconderse recupera muy poca energía (mucho menos que descansar)", () => {
    for (let s = 1; s <= 100; s++) {
      for (const [accion, tope] of [["esconderse", 56], ["descansar", 100]] as const) {
        const p = nueva(s);
        p.jugadores.a.zona = "bosque";
        p.jugadores.a.energia = 50;
        const r = resolverAcciones(p, { a: { accion } });
        const e = r.partida.jugadores.a.energia;
        if (accion === "esconderse") expect(e).toBeLessThanOrEqual(tope);
        else expect(e).toBeGreaterThanOrEqual(60);
      }
    }
  });
});

describe("avistamientos al esconderse", () => {
  const escena = (s: number, accionB: Decision["accion"], zonaB: "pradera" | "bosque" = "pradera") => {
    const p = nueva(s);
    p.jugadores.a.zona = "pradera";
    p.jugadores.b.zona = zonaB;
    p.jugadores.c.zona = p.jugadores.d.zona = "cueva";
    return resolverAcciones(p, { a: { accion: "esconderse" }, b: { accion: accionB }, c: { accion: "esconderse" }, d: { accion: "esconderse" } });
  };

  it("a veces ves (y sabés quién es) a quien actúa en tu zona, pero con probabilidad baja", () => {
    let vistos = 0;
    const N = 500;
    for (let s = 1; s <= N; s++) {
      const r = escena(s, "cazar");
      const ev = r.eventos.find((e) => e.tipo === "avistamiento");
      if (!ev) continue;
      vistos++;
      expect(ev.actores).toEqual(["a", "b"]);
      expect(ev.visible).toEqual(["a"]); // el visto no se entera
      expect(ev.datos.accion).toBe("cazar");
    }
    expect(vistos / N).toBeGreaterThan(0.2);
    expect(vistos / N).toBeLessThan(0.42);
  });

  it("no se ve a quien está en otra zona, ni a quien también se esconde o solo descansa", () => {
    for (let s = 1; s <= 200; s++) {
      for (const [accion, zona] of [["cazar", "bosque"], ["esconderse", "pradera"], ["descansar", "pradera"]] as const) {
        expect(escena(s, accion, zona).eventos.some((e) => e.tipo === "avistamiento")).toBe(false);
      }
    }
  });
});

describe("final: duelo obligatorio y ganador que no muere por la respuesta", () => {
  const soloDosVivos = (semilla: number) => {
    const p = conEncuentro(false, semilla);
    p.jugadores.c.vivo = false;
    p.jugadores.d.vivo = false;
    return p;
  };

  it("al quedar dos vivos, el día siguiente es un duelo en la Cornucopia", () => {
    const p = nueva(5);
    p.jugadores.d.vivo = false;
    p.jugadores.c.vida = 1;
    p.jugadores.c.envenenado = 2; // c muere por veneno esa noche
    for (const id of ["a", "b", "c"]) p.jugadores[id].zona = "bosque";
    const esc: Decision = { accion: "esconderse" };
    const r = resolverAcciones(p, { a: esc, b: esc, c: esc });
    expect(r.partida.jugadores.c.vivo).toBe(false);
    expect(r.partida.dueloHoy).toBe(true);
    expect(r.partida.jugadores.a.zona).toBe("cornucopia");
    expect(r.partida.jugadores.b.zona).toBe("cornucopia");
    expect(r.eventos.some((e) => e.tipo === "duelo" && e.visible === "todos")).toBe(true);
    expect(vistaPara(r.partida, "a").dueloHoy).toBe(true);
  });

  it("en el duelo el cruce es obligatorio (aunque se escondan) y solo permite atacar", () => {
    for (let s = 1; s <= 100; s++) {
      const p = nueva(s);
      p.jugadores.c.vivo = false;
      p.jugadores.d.vivo = false;
      p.dueloHoy = true;
      const esc: Decision = { accion: "esconderse" };
      const r = resolverAcciones(p, { a: esc, b: esc });
      expect(r.partida.fase).toBe("encuentros");
      expect(r.partida.encuentros).toHaveLength(1);
      const enc = r.partida.encuentros[0];
      expect(enc.duelo).toBe(true);
      expect(enc.opciones.a).toEqual(["atacar"]);
      expect(enc.opciones.b).toEqual(["atacar"]);
      expect(vistaPara(r.partida, "a").encuentro?.duelo).toBe(true);
    }
  });

  it("en el duelo no se puede huir: sin elegir (o eligiendo huir) igual hay pelea", () => {
    const p = nueva(7);
    p.jugadores.c.vivo = false;
    p.jugadores.d.vivo = false;
    p.dueloHoy = true;
    const r = resolverAcciones(p, { a: { accion: "descansar" }, b: { accion: "descansar" } });
    for (const elec of [{} as Record<string, OpcionEncuentro>, { a: "huir", b: "huir" } as Record<string, OpcionEncuentro>]) {
      const f = resolverEncuentros(r.partida, elec);
      expect(f.eventos.some((e) => e.tipo === "pelea")).toBe(true);
    }
  });

  it("el duelo no ocurre si quedan 3 o más", () => {
    const p = nueva(8);
    p.dueloHoy = false;
    const esc: Decision = { accion: "esconderse" };
    const r = resolverAcciones(p, { a: esc, b: esc, c: esc, d: esc });
    expect(r.partida.dueloHoy).toBe(false);
  });

  it("el ganador de una pelea nunca muere por el daño de respuesta", () => {
    for (let s = 1; s <= 300; s++) {
      const p = conEncuentro(false, s);
      p.jugadores.a.vida = 6;
      p.jugadores.b.vida = 6;
      const r = resolverEncuentros(p, { a: "atacar", b: "atacar" });
      const pelea = r.eventos.find((e) => e.tipo === "pelea")!;
      expect(r.partida.jugadores[pelea.actores[0]].vivo).toBe(true);
      expect(r.eventos.some((e) => e.tipo === "muerte" && e.datos.causa === "heridas de pelea")).toBe(false);
    }
  });

  it("si la última pelea deja a uno solo, gana aunque el desgaste lo hubiera matado esa noche", () => {
    for (let s = 1; s <= 200; s++) {
      const p = soloDosVivos(s);
      for (const id of ["a", "b"]) {
        const j = p.jugadores[id];
        j.vida = 5;
        j.hambre = 0;
        j.sed = 0;
        j.envenenado = 3;
      }
      const r = resolverEncuentros(p, { a: "atacar", b: "atacar" });
      expect(r.partida.fase).toBe("fin");
      expect(r.partida.ganador).not.toBeNull();
    }
  });
});
