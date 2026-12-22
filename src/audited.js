import { lookup } from "./catalog.js";
import { isRead } from "./scopes.js";

const maxLength = 300;

/** What a call does, for the audit log, or null for an unknown operation, which never reaches TOPdesk. */
function describe({ operation, family, path, body }) {
  let detail;
  try {
    detail = lookup(operation, family);
  } catch {
    return null;
  }
  // Field names only. Their values, and the query, can hold ticket contents or personal data.
  const fields = Array.isArray(body) ? body.map(change => change?.path) : body && typeof body === "object" ? Object.keys(body) : [];
  return {
    operation,
    family: detail.family,
    action: (detail.summary?.trim() || operation).slice(0, maxLength),
    target: Object.values(path ?? {}).join(" / ").slice(0, maxLength) || null,
    detail: fields.filter(field => typeof field === "string").join(", ").slice(0, maxLength) || null,
    read: isRead(operation, detail.family)
  };
}

/**
 * Wraps `call` so that every TOPdesk operation is logged, answers from the cache included. A write is
 * logged before it is sent, and isn't sent when that fails. `log` has `add(entry)`, `start(entry)`, which
 * resolves to an ID, and `finish(id, outcome, target)`. Outcomes are TOPdesk's HTTP status, "refused" for
 * an operation outside the connection's scopes, and "failed" when there was no answer.
 */
export function audited(call, access, log) {
  return async (args, signal) => {
    const described = describe(args);
    // A dry run doesn't send writes.
    if (!described || (args.dryRun && !described.read)) return call(args, signal);
    const { family, ...entry } = described;
    const allowed = access.allows(entry.operation, family);
    if (entry.read || !allowed) {
      let outcome = allowed ? "failed" : "refused";
      try {
        const result = await call(args, signal);
        outcome = String(result.status);
        return result;
      } finally {
        log.add({ ...entry, outcome });
      }
    }
    const id = await log.start(entry);
    let outcome = "failed";
    let created = null;
    try {
      const result = await call(args, signal);
      outcome = String(result.status);
      if (result.ok) created = result.data?.number ?? result.data?.id;
      return result;
    } finally {
      await log.finish(id, outcome, typeof created === "string" ? created.slice(0, maxLength) : null);
    }
  };
}
