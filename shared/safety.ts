export class PowerGuard {
  private last = 0;

  constructor(private intervalMs = 10_000) {}

  tryAcquire(now = Date.now()): { ok: true } | { ok: false; waitMs: number } {
    if (this.last && now - this.last < this.intervalMs) {
      return { ok: false, waitMs: this.intervalMs - (now - this.last) };
    }
    this.last = now;
    return { ok: true };
  }
}

export function safeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
}
