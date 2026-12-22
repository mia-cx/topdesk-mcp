import { defaultAuditDays } from "./lib/audit.js";
import { closedKey } from "./worker-connections.js";

const daysKey = "auditDays";
const dayMs = 24 * 3600_000;
const pageSize = 50;
const columns = ["at", "userId", "client", "environment", "action", "operation", "target", "detail", "outcome", "read"];

/**
 * One organisation's audit log, in its Durable Object. An entry says who (`userId`, and the MCP `client`
 * or none) did what (`action`, for TOPdesk also the `operation`) to which `target` in which
 * `environment`, and how it ended (`outcome`). `detail` names what changed, never its contents.
 * `read` entries changed nothing. An alarm deletes entries after the number of days
 * the organisation chose.
 */
export class AuditLog {
  /** With zero data retention, `retention.on`, entries are dropped. */
  constructor(ctx, retention = { on: false }) {
    this.ctx = ctx;
    this.retention = retention;
  }

  /**
   * Adds entries and returns their IDs, or null once the organisation is being deleted. The ID of a dropped
   * entry is null.
   */
  async recordAudit(entries) {
    if (await this.ctx.storage.get(closedKey)) return null;
    if (this.retention.on) return entries.map(() => null);
    const ids = entries.map(entry => {
      const values = columns.map(name => entry[name] ?? null);
      values[0] ??= Date.now();
      values[columns.indexOf("read")] = entry.read ? 1 : 0;
      return this.#sql("INSERT INTO audit (" + columns + ") VALUES (" + columns.map(() => "?") + ") RETURNING id", ...values)[0].id;
    });
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + dayMs);
    return ids;
  }

  /** Completes an entry that was added before its outcome was known. */
  settleAudit(id, outcome, target = null) {
    this.#sql("UPDATE audit SET outcome = ?, target = COALESCE(target, ?) WHERE id = ?", outcome, target, id);
  }

  clearAudit() {
    this.#sql("DELETE FROM audit");
  }

  async auditDays() {
    return await this.ctx.storage.get(daysKey) ?? defaultAuditDays;
  }

  /** Changes how many days entries are kept, and at once deletes the ones that are older. */
  async setAuditDays(days) {
    await this.ctx.storage.put(daysKey, days);
    await this.purgeAudit();
  }

  /**
   * A page of entries, newest first, older than the entry `before`, given as `{ at, id }`. `older` is the
   * next page's `before`, if any. Reads are stored after the writes of the same request, so IDs alone
   * don't follow time.
   */
  async listAudit({ before = null, reads = false } = {}) {
    const days = await this.auditDays();
    const rows = this.#sql("SELECT * FROM audit WHERE at > ? AND (at, id) < (?, ?)" + (reads ? "" : " AND read = 0") + " ORDER BY at DESC, id DESC LIMIT ?",
      Date.now() - days * dayMs, before?.at ?? Number.MAX_SAFE_INTEGER, before?.id ?? 0, pageSize + 1);
    const entries = rows.slice(0, pageSize);
    const { at, id } = entries.at(-1) ?? {};
    return { entries, days, older: rows.length > pageSize ? { at, id } : null };
  }

  /** Runs daily while there are entries. */
  async purgeAudit() {
    this.#sql("DELETE FROM audit WHERE at <= ?", Date.now() - await this.auditDays() * dayMs);
    if (this.#sql("SELECT id FROM audit LIMIT 1").length) await this.ctx.storage.setAlarm(Date.now() + dayMs);
  }

  /** Creates the table on first use, because most objects of this class never log anything. */
  #sql(query, ...values) {
    const { sql } = this.ctx.storage;
    sql.exec(`CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, userId TEXT,
      client TEXT, environment TEXT, action TEXT NOT NULL, operation TEXT, target TEXT, detail TEXT, outcome TEXT,
      read INTEGER NOT NULL)`);
    // One index per view of the log, so a page reads only the rows it shows.
    sql.exec("CREATE INDEX IF NOT EXISTS auditTime ON audit (at)");
    sql.exec("CREATE INDEX IF NOT EXISTS auditChanges ON audit (at) WHERE read = 0");
    return sql.exec(query, ...values).toArray();
  }
}
