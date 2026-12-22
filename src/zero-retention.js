const zeroRetentionKey = "zeroRetention";

/**
 * Whether an organisation has zero data retention: no audit log, and nothing about it in Sentry. Every
 * Durable Object that holds something of the organisation keeps this for itself, so that `on` is known
 * before anything happens in it.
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
