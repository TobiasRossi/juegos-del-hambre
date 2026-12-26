// Todo lo "tocable" para balancear vive acá: números y tablas, no lógica.
import type { Accion, Arma, Item, Loot, TipoProvision, Zona } from "./tipos";

export const CONFIG = {
  desgaste: { hambre: 12, sed: 16, energia: 8 },
  danoHambre: 15,
  danoSed: 20,
  danoAgotamiento: 5,
  danoVeneno: 12,
  danoZonaCerrada: 30,
  danoPlaga: 20,
  cierre: { inicio: 2, cada: 2 }, // se cierra una zona los días 2, 4, 6 y 8
  diaPlaga: 25, // red de seguridad: garantiza que toda partida termina
  energiaMover: 8,
  guardiaAliado: 8, // energía extra al descansar/esconderse con un aliado cerca
  energiaTormenta: 15,
  maxInventario: 4, // mochila total: objetos + provisiones
  // Probabilidad de que dos jugadores de la misma zona se crucen en el día (se tira por cada par).
  // Con más gente en la zona hay más pares, así que a cada jugador le toca cruzarse con más frecuencia.
  encuentro: {
    base: 0.3,
    cornucopia: 0.1,
    cazar: 0.25,
    explorar: 0.1,
    unoEscondido: 0.35,
    escondidoVsBuscador: 0.7,
    aliados: 0.5,
    max: 0.9,
  },
  // Combate por golpes. Una ronda dura `ticks` instantes; cada arma golpea cada `intervalo` instantes
  // (daga 4 golpes por ronda, espada 2, hacha 1). Cada golpe puede fallar.
  pelea: {
    rondas: 2, // rondas por pelea (+1 si un bando ataca por sorpresa o persiguiendo: el otro no reacciona)
    ticks: 4,
    precision: 0.7, // chance base de acertar cada golpe
    precisionMin: 0.35,
    precisionMax: 0.9,
    ventajaEnergia: 400, // cada 4 puntos de energía de diferencia = 1% de precisión
    penalHerido: 0.1, // un herido pierde 10% de precisión
    apoyoAliado: 0.25, // +25% de daño por cada aliado en la zona (máx. maxApoyo)
    maxApoyo: 2,
    heridoSiRecibe: 25, // si recibe al menos esto en una pelea y sobrevive, queda herido
  },
  armas: {
    hacha: { intervalo: 4, dano: 40 }, // 1 golpe por ronda
    espada: { intervalo: 2, dano: 20 }, // 2 golpes por ronda
    daga: { intervalo: 1, dano: 10 }, // 4 golpes por ronda
  } as Record<Arma, { intervalo: number; dano: number }>,
  sinArma: { intervalo: 2, dano: 8 },
  cornucopiaArma: 0.3, // chance diaria de hallar un arma quedándose en la Cornucopia (sin banquete)
  probArmaBanquete: 0.5,
  probArmaPatrocinador: 0.3,
  prob: { tormenta: 0.2, patrocinador: 0.35, banquete: 0.15 },
  // Escondido, chance de ver (y saber quién es) a alguien que actúa en tu zona.
  avistamiento: {
    cazar: 0.3,
    explorar: 0.2,
    buscar_comida: 0.15,
    buscar_agua: 0.15,
    buscar_medicina: 0.15,
  } as Partial<Record<Accion, number>>,
  // Pista sobre comida/agua recolectada: "sospechosa" aparece seguido si está mal, y a veces aunque esté bien.
  hallazgo: { senalSiRiesgo: 0.65, senalSiSeguro: 0.2 },
  // Qué pasa si se consume algo en mal estado (nutre solo una parte).
  provision: {
    comida: { factorRiesgo: 0.33, vida: 15, envenenado: 2, causa: "comida en mal estado" },
    agua: { factorRiesgo: 0.5, vida: 10, envenenado: 1, causa: "agua contaminada" },
  } as Record<TipoProvision, { factorRiesgo: number; vida: number; envenenado: number; causa: string }>,
  usoItem: { comida: 40, botella: 40, botiquin: 35 },
} as const;

export interface HallazgoEfecto {
  tipo: TipoProvision;
  nombre: string | string[]; // si es lista, se elige uno al azar (así no delata si está mal)
  nutre: number;
  riesgo?: boolean;
}

export interface Efecto {
  vida?: number;
  hambre?: number;
  sed?: number;
  energia?: number;
  envenenado?: number;
  herido?: number;
  item?: Loot | "consumible" | "arma";
  hallazgo?: HallazgoEfecto; // comida/agua recolectada: el jugador decide si comerla, guardarla o tirarla
  cura?: boolean; // quita el envenenamiento
  revela?: boolean; // muestra la zona de otro jugador
  causa?: string; // causa de muerte si este efecto mata
}

export interface ResultadoTabla {
  id: string;
  peso: number;
  /** Los resultados "buenos" se multiplican por el factor de la zona. */
  bueno?: boolean;
  efecto: Efecto;
}

export interface Tabla {
  zona: Record<Zona, number>;
  resultados: ResultadoTabla[];
}

export const TABLAS: Record<Accion, Tabla> = {
  buscar_comida: {
    zona: { bosque: 1.6, pradera: 1.1, rio: 0.9, cueva: 0.4, cornucopia: 0.1 },
    resultados: [
      { id: "bayas_buenas", peso: 35, bueno: true, efecto: { hallazgo: { tipo: "comida", nombre: "bayas", nutre: 30 }, energia: -5 } },
      { id: "raices", peso: 16, bueno: true, efecto: { hallazgo: { tipo: "comida", nombre: "raíces", nutre: 18 }, energia: -3 } },
      { id: "alijo", peso: 7, bueno: true, efecto: { item: "consumible" } },
      { id: "nada", peso: 20, efecto: { energia: -6 } },
      { id: "bayas_veneno", peso: 7, efecto: { hallazgo: { tipo: "comida", nombre: "bayas", nutre: 30, riesgo: true }, energia: -5 } },
      { id: "trampa_ajena", peso: 8, efecto: { vida: -15, herido: 2, causa: "una trampa" } },
    ],
  },
  buscar_agua: {
    zona: { rio: 1.8, bosque: 1.0, pradera: 0.8, cueva: 0.5, cornucopia: 0.08 },
    resultados: [
      { id: "agua_limpia", peso: 45, bueno: true, efecto: { hallazgo: { tipo: "agua", nombre: "agua de manantial", nutre: 40 }, energia: -3 } },
      { id: "arroyo", peso: 15, bueno: true, efecto: { hallazgo: { tipo: "agua", nombre: "agua de arroyo", nutre: 25 } } },
      { id: "botella_hallada", peso: 5, bueno: true, efecto: { item: "botella" } },
      { id: "nada", peso: 18, efecto: { energia: -5 } },
      {
        id: "agua_mala",
        peso: 6,
        efecto: { hallazgo: { tipo: "agua", nombre: ["agua de manantial", "agua de arroyo"], nutre: 30, riesgo: true }, energia: -3 },
      },
    ],
  },
  buscar_medicina: {
    zona: { bosque: 1.5, pradera: 1.2, rio: 0.8, cueva: 0.6, cornucopia: 0.1 },
    resultados: [
      { id: "hierbas_curativas", peso: 30, bueno: true, efecto: { cura: true, vida: 8, energia: -5 } },
      { id: "botiquin_hallado", peso: 10, bueno: true, efecto: { item: "botiquin", energia: -5 } },
      { id: "nada", peso: 30, efecto: { energia: -6 } },
      { id: "planta_irritante", peso: 8, efecto: { vida: -8, energia: -3, causa: "una planta irritante" } },
    ],
  },
  esconderse: {
    // Esconderse es protección e información, no descanso: recupera muy poca energía.
    zona: { cueva: 1.8, bosque: 1.2, rio: 0.9, pradera: 0.6, cornucopia: 0.2 },
    resultados: [
      { id: "refugio_bueno", peso: 60, bueno: true, efecto: { energia: 5 } },
      { id: "refugio_incomodo", peso: 40, efecto: { energia: 2 } },
    ],
  },
  descansar: {
    zona: { cueva: 1.3, bosque: 1.0, rio: 1.0, pradera: 1.0, cornucopia: 0.8 },
    resultados: [
      { id: "descanso_profundo", peso: 60, bueno: true, efecto: { energia: 30, vida: 10 } },
      { id: "descanso_ligero", peso: 40, efecto: { energia: 18, vida: 4 } },
    ],
  },
  explorar: {
    zona: { bosque: 1.0, rio: 1.0, pradera: 1.0, cueva: 1.0, cornucopia: 1.0 },
    resultados: [
      { id: "hallazgo", peso: 20, bueno: true, efecto: { item: "consumible", energia: -6 } },
      { id: "arma_hallada", peso: 14, bueno: true, efecto: { item: "arma", energia: -6 } },
      { id: "rastros", peso: 25, bueno: true, efecto: { revela: true, energia: -5 } },
      { id: "refugio_secreto", peso: 7, bueno: true, efecto: { energia: 10 } },
      { id: "nada", peso: 25, efecto: { energia: -6 } },
      { id: "caida", peso: 10, efecto: { vida: -12, herido: 2, causa: "una caída" } },
      { id: "trampa_ajena", peso: 8, efecto: { vida: -18, herido: 2, causa: "una trampa" } },
    ],
  },
  cazar: {
    zona: { bosque: 1.6, pradera: 1.4, rio: 0.8, cueva: 0.3, cornucopia: 0.1 },
    resultados: [
      { id: "presa", peso: 30, bueno: true, efecto: { hambre: 45, energia: -12 } },
      { id: "presa_chica", peso: 20, bueno: true, efecto: { hambre: 20, energia: -8 } },
      { id: "daga_improvisada", peso: 5, bueno: true, efecto: { item: "daga", energia: -8 } },
      { id: "falla", peso: 35, efecto: { energia: -12 } },
      { id: "animal_salvaje", peso: 10, efecto: { vida: -15, herido: 2, causa: "un animal salvaje" } },
    ],
  },
};

/** Consumibles sellados (siempre seguros) que aparecen en hallazgos, banquetes y patrocinadores. */
export const CONSUMIBLES: { item: Item; peso: number }[] = [
  { item: "comida", peso: 3 },
  { item: "botella", peso: 2 },
  { item: "botiquin", peso: 2 },
];
