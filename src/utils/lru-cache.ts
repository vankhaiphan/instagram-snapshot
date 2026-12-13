/**
 * Small least-recently-used cache.
 *
 * A `Map` iterates in insertion order, so taking an entry out and putting it
 * back marks it as the most recent one, and the first key is always the
 * stalest. That ordering is all the bookkeeping this needs.
 */
export class LRUCache<K, V> {
  private readonly entries = new Map<K, V>()

  constructor(private readonly capacity: number) {}

  get size(): number {
    return this.entries.size
  }

  /** Reads an entry and counts the read as a use. */
  get(key: K): V | undefined {
    if (!this.entries.has(key)) return undefined
    const hit = this.entries.get(key) as V
    this.touch(key, hit)
    return hit
  }

  /** Stores an entry as the most recent, dropping the stalest one when full. */
  set(key: K, value: V): void {
    const replacing = this.entries.delete(key)
    if (!replacing && this.entries.size >= this.capacity) this.evictStalest()
    this.entries.set(key, value)
  }

  has(key: K): boolean {
    return this.entries.has(key)
  }

  delete(key: K): boolean {
    return this.entries.delete(key)
  }

  clear(): void {
    this.entries.clear()
  }

  /** Keys from the stalest to the most recently used. */
  keys(): IterableIterator<K> {
    return this.entries.keys()
  }

  private touch(key: K, value: V): void {
    this.entries.delete(key)
    this.entries.set(key, value)
  }

  private evictStalest(): void {
    const first = this.entries.keys().next()
    if (!first.done) this.entries.delete(first.value)
  }
}
