export interface Rng {
  next(): number;
  int(n: number): number;
  chance(p: number): boolean;
  state(): number;
}

export function createRng(seed: number): Rng {
  let state = seed >>> 0;

  function next(): number {
    // mulberry32는 증가시킨 상태를 보존하고 복사본만 섞는다.
    state = (state + 0x6d2b79f5) >>> 0;
    let x = Math.imul(state ^ (state >>> 15), state | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 0x100000000;
  }

  return {
    next,
    int(n: number): number {
      if (n <= 0) throw new RangeError("난수의 상한은 0보다 커야 합니다");
      return Math.floor(next() * n);
    },
    chance(p: number): boolean {
      if (p <= 0) return false;
      if (p >= 1) return true;
      return next() < p;
    },
    state: () => state,
  };
}

export function rngFromState(state: number): Rng {
  return createRng(state);
}
