// Tipos del motor. Todo el estado de la partida es JSON puro (serializable),
// así se puede guardar en Supabase/Redis/lo que sea sin transformar nada.

export type Zona = "bosque" | "rio" | "pradera" | "cueva" | "cornucopia";
export const ZONAS: readonly Zona[] = ["bosque", "rio", "pradera", "cueva", "cornucopia"];

export type Genero = "m" | "f" | "x";

export type Accion =
  | "buscar_comida"
  | "buscar_agua"
  | "esconderse"
  | "descansar"
  | "explorar"
  | "cazar"
  | "buscar_medicina";
export const ACCIONES: readonly Accion[] = [
  "buscar_comida",
  "buscar_agua",
  "esconderse",
  "descansar",
  "explorar",
  "cazar",
  "buscar_medicina",
];

export type Arma = "hacha" | "espada" | "daga";
export const ARMAS: readonly Arma[] = ["hacha", "espada", "daga"];
export type Item = "botiquin" | "comida" | "botella";
export type Loot = Item | Arma;

/** Comida/agua recolectada en la naturaleza: puede estar en mal estado, y el jugador solo ve una señal imperfecta. */
export type TipoProvision = "comida" | "agua";
export type Senal = "sana" | "sospechosa";
export interface Provision {
  uid: string;
  tipo: TipoProvision;
  nombre: string; // lo que ve el jugador (no revela si está en mal estado)
  nutre: number;
  riesgo: boolean; // oculto para el jugador
  senal: Senal; // pista imperfecta
}
export type DecisionHallazgo = "comer" | "guardar" | "tirar";

export type OpcionEncuentro =
  | "atacar"
  | "aliarse"
  | "huir"
  | "perdonar" // solo si el otro te traicionó / relación <= -40
  | "lealtad" // entre aliados
  | "traicionar" // entre aliados
  | "separarse"; // entre aliados

export interface Jugador {
  id: string;
  nombre: string;
  genero: Genero;
  vivo: boolean;
  zona: Zona;
  vida: number;
  hambre: number; // 100 = saciado
  sed: number; // 100 = hidratado
  energia: number;
  inventario: Item[];
  arma?: Arma; // una sola arma equipada
  ofertasArma: Arma[]; // armas halladas teniendo ya una: se elige cuál llevar al decidir el próximo día
  provisiones: Provision[]; // comida/agua recolectada y guardada
  hallazgo?: Provision; // lo recién encontrado, a la espera de decidir qué hacer
  aliados: string[]; // simétrico: si A está en B, B está en A
  relaciones: Record<string, number>; // id -> -100 (enemigo) … +100 (confianza)
  envenenado: number; // días restantes
  herido: number; // días restantes
  kills: number;
  ultimaAccion: Accion;
  diaMuerte?: number;
  causaMuerte?: string;
  asesino?: string;
}

export interface Decision {
  accion: Accion;
  /** Si es distinta de la zona actual, el jugador se mueve primero y luego actúa. */
  zonaDestino?: Zona;
  /** Entre las armas ofrecidas, la que se quiere llevar (si no, se conserva la actual). */
  armaElegida?: Arma;
  /** Objetos a consumir hoy: "comida" | "botella" | "botiquin" o el uid de una provisión. */
  usar?: string[];
}

export interface Encuentro {
  id: string;
  zona: Zona;
  a: string;
  b: string;
  aliados: boolean;
  /** Duelo final: los dos últimos no pueden evitarse (única opción: atacar). */
  duelo?: boolean;
  /** Opciones disponibles para cada participante (cada uno ve solo las suyas). */
  opciones: Record<string, OpcionEncuentro[]>;
}

export type TipoEvento =
  | "accion"
  | "movimiento"
  | "item"
  | "item_usado"
  | "cambio_arma"
  | "hallazgo"
  | "consumo"
  | "guardado"
  | "descarte"
  | "avistamiento"
  | "rastros"
  | "dano_zona"
  | "muerte"
  | "cierre_zona"
  | "tormenta"
  | "patrocinador"
  | "banquete"
  | "encuentro"
  | "alianza"
  | "perdon"
  | "traicion"
  | "pelea"
  | "persecucion"
  | "huida"
  | "rechazo"
  | "evitan"
  | "separacion"
  | "lealtad"
  | "vigilantes"
  | "duelo"
  | "fin";

export interface Evento {
  dia: number;
  tipo: TipoEvento;
  actores: string[];
  datos: Record<string, unknown>;
  /** "todos" = público (ej. cañonazo de una muerte). Si no, ids que pueden verlo. */
  visible: "todos" | string[];
}

export interface Partida {
  codigo: string;
  semilla: number;
  rng: number; // estado del generador: así el motor es reproducible y serializable
  dia: number;
  fase: "eligiendo" | "hallazgos" | "encuentros" | "fin";
  jugadores: Record<string, Jugador>;
  orden: string[]; // orden estable de ids
  zonasCerradas: Zona[];
  tormentaHoy: boolean;
  banqueteHoy: boolean;
  uid: number; // contador para ids de provisiones
  dueloHoy: boolean; // quedan 2 vivos: hoy se enfrentan sí o sí en la Cornucopia
  encuentros: Encuentro[];
  ganador?: string | null; // null = nadie sobrevivió
}

export interface ResultadoMotor {
  partida: Partida;
  eventos: Evento[];
}

export interface DatosNuevoJugador {
  id: string;
  nombre: string;
  genero: Genero;
}
