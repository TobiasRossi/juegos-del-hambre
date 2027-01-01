// Resumen público del día para la pantalla del host. Solo datos anónimos o ya públicos:
// quién cayó (nunca cómo ni a manos de quién), novedades de la arena y conteos sin nombres.
import type { Evento, Partida, Zona } from "./tipos";

export interface Recap {
  caidos: string[]; // en el orden en que sonaron los cañonazos
  zonaCerrada: Zona | null;
  tormenta: boolean;
  banquete: boolean;
  duelo: { a: string; b: string } | null; // los dos finalistas (ya son públicos: son los únicos vivos)
  stats: { encuentros: number; peleas: number; alianzas: number; traiciones: number };
}

export function armarRecap(eventos: Evento[], p: Partida): Recap {
  const nombre = (id: string) => p.jugadores[id].nombre;
  const cuenta = (tipo: Evento["tipo"]) => eventos.filter((e) => e.tipo === tipo).length;
  const cierre = [...eventos].reverse().find((e) => e.tipo === "cierre_zona");
  const duelo = eventos.find((e) => e.tipo === "duelo");
  return {
    caidos: eventos.filter((e) => e.tipo === "muerte").map((e) => nombre(e.actores[0])),
    zonaCerrada: cierre ? (cierre.datos.zona as Zona) : null,
    tormenta: eventos.some((e) => e.tipo === "tormenta"),
    banquete: eventos.some((e) => e.tipo === "banquete" && !e.datos.inicial),
    duelo: duelo ? { a: nombre(duelo.actores[0]), b: nombre(duelo.actores[1]) } : null,
    stats: {
      encuentros: cuenta("encuentro"),
      peleas: cuenta("pelea"),
      alianzas: cuenta("alianza"),
      traiciones: cuenta("traicion"),
    },
  };
}
