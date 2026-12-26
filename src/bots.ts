// Bots con personalidades distintas. Sirven para simular miles de partidas y detectar
// estrategias rotas (ej. "esconderse siempre gana") antes de poner a jugar humanos.
import type { RNG } from "./rng";
import type { Accion, Decision, DecisionHallazgo, Encuentro, Item, Jugador, OpcionEncuentro, Partida, Zona } from "./tipos";
import { ACCIONES, ZONAS } from "./tipos";

export type Personalidad = "agresivo" | "cauto" | "aliado" | "traidor" | "azar";
export const PERSONALIDADES: Personalidad[] = ["agresivo", "cauto", "aliado", "traidor", "azar"];

function pesos<T>(rng: RNG, tabla: [T, number][]): T {
  return rng.weighted(tabla, (t) => t[1])[0];
}

export function decidirAccion(p: Partida, id: string, pers: Personalidad, rng: RNG): Decision {
  const j = p.jugadores[id];
  let accion: Accion;

  if (pers === "azar") accion = rng.pick(ACCIONES);
  else if (j.envenenado > 0 && rng.chance(0.7)) accion = "buscar_medicina";
  else if (j.sed < 40) accion = "buscar_agua";
  else if (j.hambre < 40) accion = "buscar_comida";
  else if (j.vida < 45 || j.energia < 30) accion = pers === "cauto" ? "esconderse" : "descansar";
  else {
    const tabla: Record<Exclude<Personalidad, "azar">, [Accion, number][]> = {
      agresivo: [["cazar", 7], ["explorar", 3]],
      cauto: [["esconderse", 4], ["explorar", 3], ["buscar_comida", 3]],
      aliado: [["explorar", 4], ["buscar_comida", 3], ["descansar", 3]],
      traidor: [["explorar", 5], ["cazar", 3], ["esconderse", 2]],
    };
    accion = pesos(rng, tabla[pers]);
  }

  const abiertas = ZONAS.filter((z) => !p.zonasCerradas.includes(z));
  const todasMenosCornu = abiertas.filter((z) => z !== "cornucopia");
  let zonaDestino: Zona | undefined;

  if (p.zonasCerradas.includes(j.zona)) zonaDestino = rng.pick(abiertas);
  else if (p.dia === 1) {
    const quedarse = pers === "agresivo" ? 0.6 : pers === "traidor" ? 0.4 : 0.15;
    if (!rng.chance(quedarse)) zonaDestino = rng.pick(todasMenosCornu);
  } else if (p.banqueteHoy && (pers === "agresivo" || pers === "traidor") && rng.chance(0.6)) {
    zonaDestino = "cornucopia";
  } else if (accion === "buscar_agua" && abiertas.includes("rio") && rng.chance(0.7)) zonaDestino = "rio";
  else if (accion === "buscar_comida" && abiertas.includes("bosque") && rng.chance(0.6)) zonaDestino = "bosque";
  else if (rng.chance(0.15)) zonaDestino = rng.pick(abiertas);

  const armaElegida = j.ofertasArma.length && rng.chance(0.5) ? rng.pick(j.ofertasArma) : undefined;
  return { accion, zonaDestino, armaElegida, usar: elegirUsos(j, rng) };
}

/** Qué consumir hoy: lo que necesita y le conviene (con las provisiones sospechosas casi no arriesga). */
function elegirUsos(j: Jugador, rng: RNG): string[] {
  const usar: string[] = [];
  const tiene = (it: Item) => j.inventario.includes(it);
  if (j.hambre < 50 && tiene("comida")) usar.push("comida");
  if (j.sed < 50 && tiene("botella")) usar.push("botella");
  if ((j.vida < 50 || j.envenenado > 0) && tiene("botiquin")) usar.push("botiquin");
  for (const pr of j.provisiones) {
    const necesita = pr.tipo === "comida" ? j.hambre < 55 : j.sed < 55;
    if (necesita && (pr.senal === "sana" || rng.chance(0.2))) usar.push(pr.uid);
  }
  return usar;
}

export function decidirHallazgo(p: Partida, id: string, pers: Personalidad, rng: RNG): DecisionHallazgo {
  const j = p.jugadores[id];
  const h = j.hallazgo;
  if (!h) return "guardar";
  if (pers === "azar") return rng.pick(["comer", "guardar", "tirar"] as DecisionHallazgo[]);
  if (h.senal === "sospechosa") return pesos<DecisionHallazgo>(rng, [["tirar", 6], ["guardar", 2], ["comer", 2]]);
  const necesita = h.tipo === "comida" ? j.hambre < 70 : j.sed < 70;
  return necesita ? "comer" : "guardar";
}

export function decidirEncuentro(
  p: Partida,
  enc: Encuentro,
  id: string,
  pers: Personalidad,
  rng: RNG,
): OpcionEncuentro {
  const ops = enc.opciones[id];
  if (ops.length === 1) return ops[0]; // duelo final: no hay elección
  if (pers === "azar") return rng.pick(ops);

  if (enc.aliados) {
    const t: Record<Exclude<Personalidad, "azar">, [OpcionEncuentro, number][]> = {
      agresivo: [["lealtad", 55], ["traicionar", 35], ["separarse", 10]],
      cauto: [["lealtad", 80], ["separarse", 15], ["traicionar", 5]],
      aliado: [["lealtad", 95], ["separarse", 3], ["traicionar", 2]],
      traidor: [["traicionar", 55], ["lealtad", 45]],
    };
    return pesos(rng, t[pers]);
  }

  const t: Record<Exclude<Personalidad, "azar">, [OpcionEncuentro, number][]> = {
    agresivo: [["atacar", 70], ["aliarse", 10], ["huir", 20]],
    cauto: [["huir", 50], ["aliarse", 40], ["atacar", 10]],
    aliado: [["aliarse", 75], ["huir", 20], ["atacar", 5]],
    traidor: [["aliarse", 55], ["atacar", 35], ["huir", 10]],
  };
  // Si hay opción de perdonar, los aliados la prefieren a "aliarse".
  if (ops.includes("perdonar") && pers === "aliado" && rng.chance(0.5)) return "perdonar";
  return pesos(rng, t[pers]);
}
