type Slot<V> = { readonly value: V; readonly weight: number; readonly expiresAt: number };

export interface TtlCacheOptions {
  readonly ttlMs: number;
  readonly maxEntries: number;
  /** Optional ceiling on the summed weight (e.g. characters) of all entries. */
  readonly maxWeight?: number;
  readonly now?: () => number;
}

/** Least-recently-used cache bounded by age, entry count and total weight. */
export class TtlCache<V> {
  private readonly slots = new Map<string, Slot<V>>();
  private totalWeight = 0;
  private readonly now: () => number;

  constructor(private readonly options: TtlCacheOptions) {
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.slots.size;
  }

  get weight(): number {
    return this.totalWeight;
  }

  keys(): string[] {
    return [...this.slots.keys()];
  }

  get(key: string): V | undefined {
    const slot = this.slots.get(key);
    if (!slot) return undefined;
    if (slot.expiresAt <= this.now()) {
      this.delete(key);
      return undefined;
    }
    this.slots.delete(key);
    this.slots.set(key, slot);
    return slot.value;
  }

  set(key: string, value: V, weight = 1): void {
    this.delete(key);
    const maxWeight = this.options.maxWeight ?? Number.POSITIVE_INFINITY;
    if (weight > maxWeight) return;

    this.slots.set(key, { value, weight, expiresAt: this.now() + this.options.ttlMs });
    this.totalWeight += weight;
    for (const oldest of this.slots.keys()) {
      if (this.slots.size <= this.options.maxEntries && this.totalWeight <= maxWeight) break;
      this.delete(oldest);
    }
  }

  delete(key: string): void {
    const slot = this.slots.get(key);
    if (!slot) return;
    this.slots.delete(key);
    this.totalWeight -= slot.weight;
  }
}
