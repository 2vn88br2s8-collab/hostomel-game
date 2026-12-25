// Детерминированный генератор случайных чисел (mulberry32).
// Состояние хранится в партии, чтобы сохранение и повтор давали тот же результат.

export function createRng(seed, state) {
  let s = (state === undefined ? (seed >>> 0) : (state >>> 0));
  return {
    next() {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    getState() { return s >>> 0; },
  };
}
