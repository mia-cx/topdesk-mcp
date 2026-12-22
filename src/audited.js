import { lookup } from "./catalog.js";
import { isRead } from "./scopes.js";

const maxLength = 300;
const maxRecords = 5;
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// File names can say what a ticket is about.
const fileParams = new Set(["fileName", "imageName", "attachmentIdentifier"]);

/** Joins record IDs or numbers for the log, naming the first few and counting the rest. */
function records(ids) {
  const named = ids.filter(id => typeof id === "string" || typeof id === "number").map(String);
  const rest = named.length - maxRecords;
  return (named.slice(0, maxRecords).join(", ") + (rest > 0 ? " and " + rest + " more" : "")).slice(0, maxLength) || null;
}

/** The records a request names: in its path, or as lists of IDs in the body of a bulk operation. */
function target(path, body) {
  const inPath = Object.entries(path ?? {}).filter(([name]) => !fileParams.has(name)).map(([, value]) => value);
  const inBody = body && typeof body === "object" && !Array.isArray(body)
    ? Object.values(body).filter(Array.isArray).flat().filter(value => typeof value === "string" && uuid.test(value))
    : [];
  return [inPath.join(" / ").slice(0, maxLength), records(inBody)].filter(Boolean).join(": ") || null;
}

/** TOPdesk answers 200 to a bulk deletion even when some or all of it failed, and lists what did. */
const incomplete = data => ["failed", "missing", "unauthorized"].some(key => Array.isArray(data?.[key]) && data[key].length);

/** What a call does, for the audit log, or null for an unknown operation, which never reaches TOPdesk. */
function describe({ operation, family, path, body, settings }) {
  let detail;
  try {
    detail = lookup(operation, family);
  } catch {
    return null;
  }
  // Names only. Values, and the query, can hold ticket contents or personal data.
  const fields = Array.isArray(body) ? body.map(change => change?.path) : body && typeof body === "object" ? Object.keys(body) : [];
  return {
    operation,
    family: detail.family,
    action: (detail.summary?.trim() || operation).slice(0, maxLength),
    target: target(path, body),
    detail: [
      fields.filter(field => typeof field === "string").join(", "),
      settings && "settings: " + Object.keys(settings).join(", ")
    ].filter(Boolean).join("; ").slice(0, maxLength) || null,
    read: isRead(operation, detail.family)
  };
}

/**
 * Wraps `call` so that every TOPdesk operation is logged, answers from the cache included. A write is
 * logged before it is sent, and isn't sent when that fails. `log` has `add(entry)`, `start(entry)`, which
 * resolves to an ID, and `finish(id, outcome, target)`. Outcomes are TOPdesk's HTTP status, "refused" for
 * an operation outside the connection's scopes, "blocked" for a record that a custom setting keeps agents from
 * changing, "setting" for a change without a setting it needs or with a wrong one, "failed" when there was no
 * answer, and "incomplete" when TOPdesk carried out only part of a bulk operation, or none of it, or when a
 * temporary value of a custom setting couldn't be put back.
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
      outcome = result.ok && (result.stillSet || incomplete(result.data)) ? "incomplete" : String(result.status);
      if (result.ok) created = records([result.data?.results ?? result.data].flat().map(record => record?.number ?? record?.id));
      return result;
    } catch (error) {
      if (error.outcome) outcome = error.outcome;
      throw error;
    } finally {
      await log.finish(id, outcome, created);
    }
  };
}
