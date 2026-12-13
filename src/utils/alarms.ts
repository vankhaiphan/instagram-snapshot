/**
 * A wait of at least `base` ms plus a random extra below `maxJitter` ms.
 * Used to space consecutive Instagram requests unevenly.
 */
export function getJitter(base: number, maxJitter: number): number {
  const extra = Math.floor(maxJitter * Math.random())
  return extra + base
}
