// Herramienta de diagnóstico: ¿por qué algunas partidas terminan sin ganador?
//   npm run empates            → 4000 partidas de 10 jugadores
//   npm run empates -- 8000 12
import { PERSONALIDADES, type Personalidad } from "./bots";
import { RNG } from "./rng";
import { jugarPartida } from "./simular";

const n = Number(process.argv[2] ?? 4000);
const jugadores = Number(process.argv[3] ?? 10);
const base: Personalidad[] = Array.from({ length: jugadores }, (_, i) => PERSONALIDADES[i % PERSONALIDADES.length]);

const COMBATE = new Set(["una pelea", "heridas de pelea"]);
let empates = 0;
const tipos: Record<string, number> = {};
const iniciales: Record<string, number> = {};
const causas: Record<string, number> = {};
const ejemplos: Record<string, string[]> = {};

for (let s = 1; s <= n; s++) {
  const { metricas: m, partida } = jugarPartida(s, new RNG(s * 7919).shuffle(base));
  if (m.ganador) continue;
  empates++;
  const muertes = m.ultimoDia.filter((e) => e.tipo === "muerte");
  const cs = muertes.map((e) => (e.datos.asesino ? String(e.datos.causa) : String(e.datos.causa)));
  const hayPelea = cs.some((c) => COMBATE.has(c));
  const soloPelea = cs.every((c) => COMBATE.has(c));
  const mutua = cs.includes("una pelea") && cs.includes("heridas de pelea");
  let tipo: string;
  if (mutua && soloPelea) tipo = "A) Se matan entre sí en la misma pelea";
  else if (!hayPelea) tipo = "B) Desgaste simultáneo (hambre, sed, veneno, zona cerrada…)";
  else tipo = "C) Una pelea + desgaste ese mismo día";
  tipos[tipo] = (tipos[tipo] ?? 0) + 1;
  const k = `${m.vivosUltimoDia} vivos al empezar el último día`;
  iniciales[k] = (iniciales[k] ?? 0) + 1;
  for (const c of cs) causas[c] = (causas[c] ?? 0) + 1;
  (ejemplos[tipo] ??= []).length < 1 &&
    ejemplos[tipo].push(muertes.map((e) => `${partida.jugadores[e.actores[0]].nombre}: ${e.datos.causa}`).join(" | "));
}

const pct = (v: number, t: number) => ((v / t) * 100).toFixed(1) + "%";
console.log(`\n${n} partidas de ${jugadores} jugadores · empates: ${empates} (${pct(empates, n)})\n`);
console.log("Tipo de final:");
for (const [k, v] of Object.entries(tipos).sort((a, b) => b[1] - a[1])) console.log(`  ${pct(v, empates).padStart(6)}  ${k}   ej: ${ejemplos[k]?.[0]}`);
console.log("\nCuántos quedaban al empezar el último día:");
for (const [k, v] of Object.entries(iniciales).sort((a, b) => b[1] - a[1])) console.log(`  ${pct(v, empates).padStart(6)}  ${k}`);
console.log("\nCausas de muerte en ese último día (entre las partidas empatadas):");
const tot = Object.values(causas).reduce((s, v) => s + v, 0);
for (const [k, v] of Object.entries(causas).sort((a, b) => b[1] - a[1])) console.log(`  ${pct(v, tot).padStart(6)}  ${k}`);
