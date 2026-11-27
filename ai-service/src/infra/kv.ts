/** The slice of Redis this service uses. ioredis satisfies it; tests use MemoryKV. */
export interface KV {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  ttl(key: string): Promise<number>;
  rpush(key: string, ...values: string[]): Promise<number>;
  ltrim(key: string, start: number, stop: number): Promise<unknown>;
  lrange(key: string, start: number, stop: number): Promise<string[]>;
  publish(channel: string, message: string): Promise<number>;
}

export class MemoryKV implements KV {
  private counters = new Map<string, number>();
  private lists = new Map<string, string[]>();
  private expiries = new Map<string, number>();
  public published: { channel: string; message: string }[] = [];

  private sweep(key: string) {
    const at = this.expiries.get(key);
    if (at !== undefined && at <= Date.now()) {
      this.counters.delete(key);
      this.lists.delete(key);
      this.expiries.delete(key);
    }
  }
  async incr(key: string) {
    this.sweep(key);
    const n = (this.counters.get(key) ?? 0) + 1;
    this.counters.set(key, n);
    return n;
  }
  async expire(key: string, seconds: number) {
    this.expiries.set(key, Date.now() + seconds * 1000);
    return 1;
  }
  async ttl(key: string) {
    const at = this.expiries.get(key);
    return at === undefined ? -1 : Math.max(0, Math.ceil((at - Date.now()) / 1000));
  }
  async rpush(key: string, ...values: string[]) {
    this.sweep(key);
    const list = this.lists.get(key) ?? [];
    list.push(...values);
    this.lists.set(key, list);
    return list.length;
  }
  async ltrim(key: string, start: number, stop: number) {
    const list = this.lists.get(key) ?? [];
    const from = start < 0 ? Math.max(list.length + start, 0) : start;
    const to = stop < 0 ? list.length + stop : stop;
    this.lists.set(key, list.slice(from, to + 1));
    return "OK";
  }
  async lrange(key: string, start: number, stop: number) {
    this.sweep(key);
    const list = this.lists.get(key) ?? [];
    const from = start < 0 ? Math.max(list.length + start, 0) : start;
    const to = stop < 0 ? list.length + stop : stop;
    return list.slice(from, to + 1);
  }
  async publish(channel: string, message: string) {
    this.published.push({ channel, message });
    return 1;
  }
}
