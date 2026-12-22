export const incidentList = "GET /tas/api/incidents";
const oneIncident = /^GET \/tas\/api\/incidents\/(id|number)\/\{\1\}$/;
const incidentWrite = /^\w+ \/tas\/api\/(?:requester\/)?incidents\/(?:id|number)\/\{(\w+)\}/;

/** Ignores case, spaces and dashes, in case a write spells an ID or number unlike TOPdesk's own answers. */
export const normalize = value => String(value).toLowerCase().replace(/[^a-z0-9]/g, "");

/** The request for one incident by `kind`, `id` or `number`. */
export const incidentRead = (kind, value) => ({
  operation: "GET /tas/api/incidents/" + kind + "/{" + kind + "}", path: { [kind]: value }
});

/** `{ kind, value }` when the request reads one whole incident and nothing else, otherwise null. */
export function incidentLookup({ operation, path, dryRun, family, ...options }) {
  const kind = oneIncident.exec(operation)?.[1];
  const value = path?.[kind];
  // Other characters could end the quoted value in a FIQL filter.
  if (!kind || typeof value !== "string" || !/^[\w .-]+$/.test(value) || Object.keys(options).length) return null;
  return { kind, value };
}

/** The ID and number of an incident that stays the same when other incidents change, otherwise null. */
export function unlinkedIncident(record) {
  if (typeof record?.id !== "string" || typeof record.number !== "string") return null;
  const { status, mainIncident, partialIncidents, majorCall, majorCallObject } = record;
  if (status === "partial" || mainIncident || partialIncidents?.length || majorCall || majorCallObject) return null;
  return [normalize(record.id), normalize(record.number)];
}

/** The one incident this write can change, or null when it may reach further. */
export function writtenIncident({ operation, path, body }) {
  const value = path?.[incidentWrite.exec(operation)?.[1]];
  if (value === undefined || Array.isArray(body) || typeof body === "string") return null;
  if (Object.keys(body ?? {}).some(field => /^(main|major|partial)/i.test(field))) return null;
  return normalize(value) || null;
}
