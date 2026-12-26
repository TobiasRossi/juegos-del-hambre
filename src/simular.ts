// Simulador por consola: juega partidas completas con bots y muestra estadísticas de balance.
//   npm run sim                 → 500 partidas de 10 jugadores
//   npm run sim -- 2000 12      → 2000 partidas de 12 jugadores
//   npm run sim:verbose         → una partida narrada completa
import { PERSONALIDADES, decidirAccion, decidirEncuentro, decidirHallazgo, type Personalidad } from "./bots";
import { crearPartida, resolverAcciones, resolverEncuentros, resolverHallazgos } from "./motor";
import { narrar } from "./narrador";
import { RNG } from "./rng";
import type { Decision, DecisionHallazgo, Evento, Genero, OpcionEncuentro, Partida } from "./tipos";

const NOMBRES = [
  "Ana", "Bruno", "Cami", "Dante", "Eli", "Facu", "Gabi", "Hugo",
  "Ine", "Joaco", "Kari", "Lucho", "Mica", "Nico", "Oli", "Pablo",
];

export interface Metricas {
  dias: number;
  ganador: Personalidad | null;
  armaGanador: string | null;
  causas: Record<string, number>;
  encuentros: number;
  alianzas: number;
  traiciones: number;
  peleas: number;
  perdones: number;
  ultimoDia: Evento[]; // eventos del último día (para analizar finales)
  vivosUltimoDia: number; // cuántos jugadores había vivos al empezar ese día
}

export function jugarPartida(
  semilla: number,
  pers: Personalidad[],
  verbose = false,
): { metricas: Metricas; partida: Partida } {
  const datos = pers.map((_, i) => ({
    id: `j${i}`,
    nombre: NOMBRES[i % NOMBRES.length] + (i >= NOMBRES.length ? String(i) : ""),
    genero: (["m", "f", "x"] as Genero[])[i % 3],
  }));
  let { partida: p, eventos } = crearPartida(datos, semilla);
  const bot = new RNG(semilla ^ 0x9e3779b9); // los bots usan su propio RNG
  const m: Metricas = {
    dias: 0, ganador: null, armaGanador: null, causas: {}, encuentros: 0, alianzas: 0, traiciones: 0, peleas: 0, perdones: 0, ultimoDia: [], vivosUltimoDia: 0,
  };

  let evDia: Evento[] = [];
  const contar = (evs: Evento[]) => {
    evDia.push(...evs);
    for (const e of evs) {
      if (e.tipo === "encuentro") m.encuentros++;
      if (e.tipo === "alianza") m.alianzas++;
      if (e.tipo === "traicion") m.traiciones++;
      if (e.tipo === "pelea") m.peleas++;
      if (e.tipo === "perdon") m.perdones++;
      if (e.tipo === "muerte") {
        const c = String(e.datos.causa);
        const clave = e.datos.asesino ? "pelea/traición" : c;
        m.causas[clave] = (m.causas[clave] ?? 0) + 1;
      }
    }
  };
  const imprimir = (evs: Evento[]) => {
    if (verbose) for (const e of evs) console.log("  " + narrar(e, p));
  };

  if (verbose) console.log("=== Día 1 ===");
  imprimir(eventos);

  while (p.fase !== "fin" && p.dia < 200) {
    const dia = p.dia;
    evDia = [];
    m.vivosUltimoDia = Object.values(p.jugadores).filter((j) => j.vivo).length;
    const decisiones: Record<string, Decision> = {};
    for (const j of p.orden.map((id) => p.jugadores[id]).filter((x) => x.vivo)) {
      decisiones[j.id] = decidirAccion(p, j.id, pers[p.orden.indexOf(j.id)], bot);
    }
    let r = resolverAcciones(p, decisiones);
    p = r.partida;
    contar(r.eventos);
    imprimir(r.eventos);

    if (p.fase === "hallazgos") {
      const hallazgos: Record<string, DecisionHallazgo> = {};
      for (const id of p.orden) if (p.jugadores[id].vivo && p.jugadores[id].hallazgo)
        hallazgos[id] = decidirHallazgo(p, id, pers[p.orden.indexOf(id)], bot);
      r = resolverHallazgos(p, hallazgos);
      p = r.partida;
      contar(r.eventos);
      imprimir(r.eventos);
    }

    if (p.fase === "encuentros") {
      const elecciones: Record<string, OpcionEncuentro> = {};
      for (const enc of p.encuentros)
        for (const id of [enc.a, enc.b])
          elecciones[id] = decidirEncuentro(p, enc, id, pers[p.orden.indexOf(id)], bot);
      r = resolverEncuentros(p, elecciones);
      p = r.partida;
      contar(r.eventos);
      imprimir(r.eventos);
    }
    m.dias = dia;
    if (verbose && p.fase !== "fin") console.log(`\n=== Día ${p.dia} ===`);
  }
  m.ultimoDia = evDia;
  if (p.ganador) {
    m.ganador = pers[p.orden.indexOf(p.ganador)];
    m.armaGanador = p.jugadores[p.ganador].arma ?? "ninguna";
  }
  return { metricas: m, partida: p };
}

function composicion(n: number): Personalidad[] {
  return Array.from({ length: n }, (_, i) => PERSONALIDADES[i % PERSONALIDADES.length]);
}

function main() {
  const args = process.argv.slice(2);
  const verbose = args.includes("--verbose");
  const nums = args.filter((a) => /^\d+$/.test(a)).map(Number);
  const partidas = nums[0] ?? 500;
  const jugadores = nums[1] ?? 10;

  if (verbose) {
    const { metricas } = jugarPartida(7, composicion(jugadores), true);
    console.log(`\nDuración: ${metricas.dias} días`);
    return;
  }

  const pers = composicion(jugadores);
  const todas: Metricas[] = [];
  for (let s = 1; s <= partidas; s++) {
    // Rotamos quién ocupa cada asiento para que el orden no sesgue los resultados.
    const rot = new RNG(s * 7919).shuffle(pers);
    todas.push(jugarPartida(s, rot).metricas);
  }

  const prom = (f: (m: Metricas) => number) => todas.reduce((s, m) => s + f(m), 0) / todas.length;
  const dias = todas.map((m) => m.dias).sort((a, b) => a - b);
  console.log(`\n${partidas} partidas · ${jugadores} jugadores`);
  console.log(
    `Duración (días): prom ${prom((m) => m.dias).toFixed(1)} · mediana ${dias[dias.length >> 1]} · min ${dias[0]} · max ${dias[dias.length - 1]}`,
  );
  const hist: Record<string, number> = {};
  for (const d of dias) {
    const k = d <= 4 ? "≤4" : d <= 8 ? "5-8" : d <= 12 ? "9-12" : d <= 16 ? "13-16" : d <= 24 ? "17-24" : "25+";
    hist[k] = (hist[k] ?? 0) + 1;
  }
  console.log("Distribución:", Object.entries(hist).map(([k, v]) => `${k}: ${((v / partidas) * 100).toFixed(0)}%`).join(" · "));
  console.log(
    `Por partida: ${prom((m) => m.encuentros).toFixed(1)} encuentros · ${prom((m) => m.alianzas).toFixed(1)} alianzas · ${prom((m) => m.traiciones).toFixed(1)} traiciones · ${prom((m) => m.peleas).toFixed(1)} peleas · ${prom((m) => m.perdones).toFixed(2)} perdones`,
  );
  console.log(`Encuentros por día: ${(prom((m) => m.encuentros) / prom((m) => m.dias)).toFixed(2)}`);
  console.log(`Sin ganador (empate): ${((todas.filter((m) => !m.ganador).length / partidas) * 100).toFixed(1)}%`);

  const porPers = jugadores / PERSONALIDADES.length;
  console.log("\nVictorias por personalidad (esperado si fuera parejo: " + (100 / jugadores).toFixed(1) + "% por jugador)");
  for (const pr of PERSONALIDADES) {
    const w = todas.filter((m) => m.ganador === pr).length;
    const cantidad = pers.filter((x) => x === pr).length || porPers;
    console.log(`  ${pr.padEnd(9)} ${((w / partidas / cantidad) * 100).toFixed(1)}% por jugador`);
  }

  const armas: Record<string, number> = {};
  for (const m of todas) if (m.armaGanador) armas[m.armaGanador] = (armas[m.armaGanador] ?? 0) + 1;
  const conGanador = Object.values(armas).reduce((s, v) => s + v, 0);
  console.log("\nArma del ganador: " + Object.entries(armas).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${((v / conGanador) * 100).toFixed(0)}%`).join(" · "));

  const causas: Record<string, number> = {};
  for (const m of todas) for (const [k, v] of Object.entries(m.causas)) causas[k] = (causas[k] ?? 0) + v;
  const totalMuertes = Object.values(causas).reduce((s, v) => s + v, 0);
  console.log("\nCausas de muerte:");
  for (const [k, v] of Object.entries(causas).sort((a, b) => b[1] - a[1]))
    console.log(`  ${k.padEnd(22)} ${((v / totalMuertes) * 100).toFixed(1)}%`);
}

// Solo corre main() si se ejecuta directo (no cuando lo importan los tests).
if (process.argv[1] && /simular\.[tj]s$/.test(process.argv[1])) main();
