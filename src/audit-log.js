import { auditDays } from "./lib/audit.js";
import { closedKey } from "./worker-connections.js";

const dayMs = 24 * 3600_000;
const pageSize = 50;
const columns = ["at", "userId", "client", "environment", "action", "operation", "target", "detail", "outcome", "read"];

/**
 * One organisation's audit log, in its Durable Object. An entry says who (`userId`, and the MCP `client`
 * or none) did what (`action`, for TOPdesk also the `operation`) to which `target` in which
 * `environment`, and how it ended (`outcome`). `detail` names what changed, never its contents.
 * `read` entries changed nothing. An alarm deletes entries after `auditDays`.
 */
export class AuditLog {
  constructor(ctx) {
    this.ctx = ctx;
  }

  /** Adds entries and returns their IDs, or null once the organisation is being deleted. */
  async recordAudit(entries) {
    if (await this.ctx.storage.get(closedKey)) return null;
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

  /** A page of entries, newest first, older than the entry `before`. `older` is the next page's `before`, if any. */
  listAudit({ before = null, reads = false } = {}) {
    const rows = this.#sql("SELECT * FROM audit WHERE at > ? AND id < ? AND read <= ? ORDER BY id DESC LIMIT ?",
      Date.now() - auditDays * dayMs, before ?? Number.MAX_SAFE_INTEGER, reads ? 1 : 0, pageSize + 1);
    const entries = rows.slice(0, pageSize);
    return { entries, older: rows.length > pageSize ? entries.at(-1).id : null };
  }

  /** Runs daily while there are entries. */
  async purgeAudit() {
    this.#sql("DELETE FROM audit WHERE at <= ?", Date.now() - auditDays * dayMs);
    if (this.#sql("SELECT id FROM audit LIMIT 1").length) await this.ctx.storage.setAlarm(Date.now() + dayMs);
  }

  /** Creates the table on first use, because most objects of this class never log anything. */
  #sql(query, ...values) {
    const { sql } = this.ctx.storage;
    sql.exec(`CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, userId TEXT,
      client TEXT, environment TEXT, action TEXT NOT NULL, operation TEXT, target TEXT, detail TEXT, outcome TEXT,
      read INTEGER NOT NULL)`);
    return sql.exec(query, ...values).toArray();
  }
}
