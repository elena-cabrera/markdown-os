/** Seeded randomness, so every fuzz failure can be replayed from its seed and case number. */
export type Rng = () => number;

/** mulberry32. */
export function random(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)] as T;
}

/** An integer in `[0, n)`. */
export function int(rng: Rng, n: number): number {
  return Math.floor(rng() * n);
}
