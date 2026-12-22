const zeroRetentionKey = "zeroRetention";

/**
 * Whether an organisation has zero data retention: no audit log, and nothing about it in Sentry. Only the
 * organisation's own Durable Object keeps this, and the others ask it, so there are no copies to go stale.
 */
export class ZeroRetention {
  on = false;

  constructor(ctx) {
    this.ctx = ctx;
  }

  async loadZeroRetention() {
    this.on = Boolean(await this.ctx.storage.get(zeroRetentionKey));
  }

  zeroRetention() {
    return this.on;
  }

  async setZeroRetention(on) {
    this.on = on;
    if (on) await this.ctx.storage.put(zeroRetentionKey, true);
    else await this.ctx.storage.delete(zeroRetentionKey);
  }
}
