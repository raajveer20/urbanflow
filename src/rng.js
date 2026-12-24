/**
 * ============================================================================
 * SEEDED RANDOM NUMBER GENERATOR (Mulberry32)
 * ============================================================================
 * Produces deterministic pseudo-random numbers from a numeric seed so the
 * city layout (and later vehicle traffic) is identical on every reload.
 */
export function createSeededRng(seed) {
  let state = seed >>> 0;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
