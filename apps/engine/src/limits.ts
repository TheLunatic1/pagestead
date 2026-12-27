/** Counts how often something was done lately, by a key: an address, an account, everybody. */
export class Limits {
  private readonly seen = new Map<string, number[]>();

  constructor(private readonly windowMs = 10 * 60_000) {}

  /** False when it was done `most` times already. A refusal does not count. */
  allow(key: string, most: number, now = Date.now()): boolean {
    const times = (this.seen.get(key) ?? []).filter((time) => now - time < this.windowMs);
    if (times.length >= most) return false;
    times.push(now);
    this.seen.delete(key);
    this.seen.set(key, times);
    if (this.seen.size > 10_000) this.seen.delete(this.seen.keys().next().value!);
    return true;
  }

  forget(key: string): void {
    this.seen.delete(key);
  }
}
