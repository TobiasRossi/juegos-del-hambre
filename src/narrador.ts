// Capa de narración, separada del motor: recibe eventos estructurados y devuelve texto.
// Más adelante se puede reemplazar por una llamada a la API de Claude sin tocar el motor.
import type { Evento, Genero, Partida, Zona } from "./tipos";

const ZN: Record<Zona, string> = {
  bosque: "el bosque",
  rio: "el río",
  pradera: "la pradera",
  cueva: "la cueva",
  cornucopia: "la Cornucopia",
};

const ZA: Record<Zona, string> = {
  bosque: "al bosque",
  rio: "al río",
  pradera: "a la pradera",
  cueva: "a la cueva",
  cornucopia: "a la Cornucopia",
};

const ITEM_N: Record<string, string> = {
  hacha: "un hacha",
  espada: "una espada",
  daga: "una daga",
  botiquin: "un botiquín",
  comida: "comida enlatada",
  botella: "una botella de agua",
};

const ARMA_N: Record<string, string> = { hacha: "el hacha", espada: "la espada", daga: "la daga" };
const SUFIJO_OFERTA = ", pero ya lleva un arma: puede cambiarla al decidir el próximo día.";

const lo = (g: Genero) => (g === "f" ? "la" : g === "m" ? "lo" : "le");

const ACCION_TXT: Record<string, string> = {
  bayas_buenas: "{n} recoge bayas y calma el hambre.",
  raices: "{n} desentierra unas raíces comestibles.",
  alijo: "{n} encuentra un alijo escondido.",
  nada: "{n} pasa el día sin encontrar nada.",
  bayas_veneno: "{n} come unas bayas… resultaron venenosas.",
  trampa_ajena: "{n} pisa una trampa que dejó otro.",
  agua_limpia: "{n} bebe de un manantial limpio.",
  arroyo: "{n} junta agua de un arroyo.",
  botella_hallada: "{n} encuentra una botella con agua.",
  agua_mala: "{n} bebe agua contaminada y se siente mal.",
  refugio_bueno: "{n} se esconde en un refugio seguro.",
  refugio_incomodo: "{n} se esconde, pero apenas puede descansar.",
  descanso_profundo: "{n} duerme profundo y recupera fuerzas.",
  descanso_ligero: "{n} descansa a medias, alerta a cada ruido.",
  hallazgo: "{n} explora y encuentra algo útil.",
  rastros: "{n} explora y encuentra huellas de alguien.",
  refugio_secreto: "{n} descubre un rincón tranquilo.",
  caida: "{n} se cae por un barranco explorando.",
  presa: "{n} caza una buena presa.",
  presa_chica: "{n} caza un animal pequeño.",
  daga_improvisada: "{n} talla una daga improvisada.",
  arma_hallada: "{n} explora y encuentra un arma abandonada.",
  hierbas_curativas: "{n} prepara una infusión de hierbas medicinales y se cura el envenenamiento.",
  botiquin_hallado: "{n} encuentra un botiquín abandonado.",
  planta_irritante: "{n} toca una planta irritante buscando medicina.",
  falla: "{n} sale a cazar y vuelve con las manos vacías.",
  animal_salvaje: "{n} se cruza con un animal salvaje.",
};

/** Igual que narrar, pero un cañonazo ajeno no revela la causa ni al autor (solo lo saben los involucrados). */
export function narrarPara(e: Evento, p: Partida, viewerId: string): string {
  if (e.tipo === "muerte" && viewerId !== e.actores[0] && viewerId !== e.datos.asesino) {
    return `☠  Suena un cañonazo: cae ${p.jugadores[e.actores[0]].nombre}.`;
  }
  return narrar(e, p);
}

export function narrar(e: Evento, p: Partida): string {
  const N = (i: number) => p.jugadores[e.actores[i]]?.nombre ?? "?";
  const G = (i: number) => p.jugadores[e.actores[i]]?.genero ?? "x";
  const z = (k: string) => ZN[e.datos[k] as Zona];
  const d = e.datos;

  switch (e.tipo) {
    case "accion": {
      const base = (ACCION_TXT[d.resultado as string] ?? `{n}: ${d.resultado}`).replace("{n}", N(0));
      if (!d.item) return base;
      return d.oferta
        ? `${base.replace(/\.$/, "")} y encuentra ${ITEM_N[d.item as string]}${SUFIJO_OFERTA}`
        : `${base.replace(/\.$/, "")} y consigue ${ITEM_N[d.item as string]}.`;
    }
    case "movimiento":
      return `${N(0)} se dirige ${ZA[d.a as Zona]}.`;
    case "item": {
      const base =
        d.fuente === "cornucopia"
          ? `${N(0)} revisa lo que quedó en la Cornucopia y encuentra ${ITEM_N[d.item as string]}.`
          : `${N(0)} se lleva ${ITEM_N[d.item as string]} del banquete.`;
      return d.oferta ? base.replace(/\.$/, "") + SUFIJO_OFERTA : base;
    }
    case "cambio_arma":
      return `${N(0)} cambia ${ARMA_N[d.de as string]} por ${ARMA_N[d.a as string]}.`;
    case "item_usado":
      return `${N(0)} usa ${ITEM_N[d.item as string]}.`;
    case "rastros": {
      const r = d.rastros as { jugador: string; zona: Zona };
      return `${N(0)} ve rastros de ${p.jugadores[r.jugador].nombre} en ${ZN[r.zona]}.`;
    }
    case "hallazgo":
      return `${N(0)} encuentra ${d.nombre}. ${d.senal === "sospechosa" ? "Algo en su aspecto no termina de cerrar." : "Se ve en buen estado."}`;
    case "consumo":
      if (d.resultado === "mal") return `${N(0)} consume ${d.que} y se siente mal: estaba en mal estado.`;
      return d.tipo === "agua" ? `${N(0)} bebe ${d.que} y calma la sed.` : `${N(0)} come ${d.que} y calma el hambre.`;
    case "guardado":
      return `${N(0)} guarda ${d.nombre} en la mochila.`;
    case "descarte":
      return d.llena ? `${N(0)} no tiene lugar en la mochila y tira ${d.nombre}.` : `${N(0)} tira ${d.nombre}.`;
    case "avistamiento": {
      const verbo: Record<string, string> = {
        cazar: "cazando",
        explorar: "explorando",
        buscar_comida: "buscando comida",
        buscar_agua: "buscando agua",
        buscar_medicina: "buscando medicina",
      };
      return `👀 Escondido, ${N(0)} ve a ${N(1)} ${verbo[d.accion as string] ?? "moviéndose"} en ${ZN[d.zona as Zona]}.`;
    }
    case "dano_zona":
      return `${N(0)} sufre por seguir en ${z("zona")}, que ya está cerrada.`;
    case "muerte": {
      const asesino = d.asesino ? ` a manos de ${p.jugadores[d.asesino as string].nombre}` : "";
      return `☠  Suena un cañonazo: cae ${N(0)} (${d.causa})${asesino}.`;
    }
    case "cierre_zona":
      return `⚠  Los Vigilantes cierran ${z("zona")}. Quien siga ahí sufrirá.`;
    case "tormenta":
      return "⛈  Una tormenta azota la arena; solo la cueva da refugio.";
    case "patrocinador":
      return `🪂 Un paracaídas plateado llega para ${N(0)}: ${ITEM_N[d.item as string]}${d.oferta ? " (ya lleva un arma: puede cambiarla al decidir)" : ""}.`;
    case "banquete":
      return d.inicial
        ? "🎺 Suena el gong: la Cornucopia está llena de suministros."
        : "🍖 Hay un banquete en la Cornucopia. Quien vaya se lleva un premio.";
    case "encuentro":
      return `${N(0)} y ${N(1)} se cruzan en ${z("zona")}.`;
    case "alianza":
      return `🤝 ${N(0)} y ${N(1)} sellan una alianza.`;
    case "perdon":
      return `${N(0)} y ${N(1)} dejan atrás el rencor.`;
    case "traicion":
      return d.mutua
        ? `🗡  ${N(0)} y ${N(1)} intentan traicionarse a la vez.`
        : d.eraAliado
          ? `🗡  ${N(0)} traiciona a ${N(1)}, su aliad${G(0) === "f" ? "a" : "o"}.`
          : `🗡  ${N(0)} finge aceptar una alianza y ataca a ${N(1)} por sorpresa.`;
    case "pelea": {
      const ar = (a: unknown) => (a ? ` (${ITEM_N[a as string]})` : "");
      const cierre = d.mato ? ` ${N(1)} no sobrevive.` : "";
      return `⚔  ${N(0)}${ar(d.armaGanador)} y ${N(1)}${ar(d.armaPerdedor)} pelean: ${N(0)} causa ${d.danoAlPerdedor} de daño y ${N(1)} causa ${d.danoAlGanador}.${cierre}`;
    }
    case "persecucion":
      return `${N(0)} persigue y alcanza a ${N(1)}.`;
    case "huida":
      return `${N(0)} logra escapar de ${N(1)}.`;
    case "rechazo":
      return `${N(0)} ofrece una alianza, pero ${N(1)} se aleja.`;
    case "evitan":
      return `${N(0)} y ${N(1)} se ven y deciden no cruzarse.`;
    case "separacion":
      return `${N(0)} y ${N(1)} separan sus caminos.`;
    case "lealtad":
      return `${N(0)} y ${N(1)} comparten lo que tienen.`;
    case "duelo":
      return `⚔️  Quedan solo dos: los Vigilantes los reúnen en la Cornucopia para el duelo final.`;
    case "vigilantes":
      return `📢 Quedan solo dos y eran aliados: los Vigilantes anuncian que solo puede haber un vencedor.`;
    case "fin":
      return d.ganador
        ? `🏆 ${p.jugadores[d.ganador as string].nombre} gana los Juegos.`
        : "💀 Nadie sobrevivió.";
    default:
      return `${e.tipo}`;
  }
}

export { lo };
