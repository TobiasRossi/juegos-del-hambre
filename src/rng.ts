// Generador pseudoaleatorio con semilla (mulberry32).
// El estado es un solo número de 32 bits, así que cabe en Partida.rng y el
// motor puede ser una función pura: mismo estado + mismas decisiones = mismo resultado.

export class RNG {
  estado: number;

  constructor(semilla: number) {
    this.estado = semilla >>> 0;
  }

  /** Número en [0, 1). */
  next(): number {
    this.estado = (this.estado + 0x6d2b79f5) >>> 0;
    let t = this.estado;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Entero en [min, max], ambos inclusive. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }

  shuffle<T>(arr: readonly T[]): T[] {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  weighted<T>(items: readonly T[], peso: (t: T) => number): T {
    const total = items.reduce((s, it) => s + peso(it), 0);
    let r = this.next() * total;
    for (const it of items) {
      r -= peso(it);
      if (r < 0) return it;
    }
    return items[items.length - 1];
  }
}
