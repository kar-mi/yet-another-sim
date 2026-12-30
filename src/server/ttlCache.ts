export class TtlCache<T> {
  private cached: { at: number; data: T } | null = null;
  private inflight: Promise<T> | null = null;

  constructor(
    private readonly load: () => Promise<T>,
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  get(): Promise<T> {
    if (this.cached && this.now() - this.cached.at < this.ttlMs) return Promise.resolve(this.cached.data);
    if (this.inflight) return this.inflight;
    this.inflight = this.load()
      .then(data => {
        this.cached = { at: this.now(), data };
        return data;
      })
      .finally(() => { this.inflight = null; });
    return this.inflight;
  }
}
