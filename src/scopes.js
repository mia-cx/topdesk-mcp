/** Sign-in operations change whose credentials a connection uses, so they count as neither reads nor writes. */
export const sessions = new Set(["GET /tas/api/login/operator", "GET /tas/api/login/person", "GET /tas/api/logout",
  "GET /services/oauth/authorize", "POST /oauth/token"]);

// The same as GET /assets, for filters too long for a URL.
const assetFilter = "POST /tas/api/assetmgmt/assets/filter";

export const isRead = (operation, family) =>
  operation.startsWith("GET ") && !sessions.has(operation) || family === "knowledgebase-graphql" || operation === assetFilter;

const areas = {
  incident: "incidents",
  change: "changes",
  "operations-management": "operational-activities",
  "knowledge-base-before-migration": "knowledge-items",
  "knowledge-base-after-migration": "knowledge-items",
  "knowledgebase-graphql": "knowledge-items",
  odata: "reporting",
  ...Object.fromEntries(["services", "assets", "supporting-files", "reservations", "visitors"].map(name => [name, name]))
};

// General operations that show or change records of another area, or list the names those records use.
const anyTaskRead = [["incidents.read"], ["changes.read"], ["other.read"]];
const exceptions = new Map(Object.entries({
  "GET /tas/api/search": [["incidents.read"]],
  "GET /tas/api/emails/id/{id}": [["incidents.read", "changes.read"]],
  "DELETE /tas/api/emails/id/{id}": [["incidents.write", "changes.write"]],
  "GET /tas/api/archiving-reasons": anyTaskRead,
  "GET /tas/api/timespent-reasons": anyTaskRead,
  "GET /tas/api/categories": anyTaskRead
}));

/**
 * What an operation needs: any one of the returned lists, each of `<area>.<access>` pairs that are all
 * required. TOPdesk names its user-delegated scopes the same way.
 */
function requiredScopes(operation, family) {
  if (sessions.has(operation)) return [];
  if (exceptions.has(operation)) return exceptions.get(operation);
  const area = operation.includes("/services/action-v1/") ? "webhooks" : areas[family] ?? "other";
  const access = isRead(operation, family) ? "read" : /\/(un)?archive$/.test(operation) ? "archive" : "write";
  return [[area + "." + access]];
}

/** One scope an admin can turn on, giving MCP every `<area>.<access>` in `grants`. */
const scope = (id, label, grants = [id]) => ({ id, label, grants });
const byAccess = (area, accesses = ["Read", "Write", "Archive"]) =>
  accesses.map(label => scope(area + "." + label.toLowerCase(), label));
const byId = ids => ids.map(id => scope(id, id));
const tasks = access => ["incidents." + access, "changes." + access];

/** Every scope TOPdesk has for a user-delegated integration. */
const oauthGroups = [
  { label: "Incidents", scopes: byId(["incidents.read", "incidents.write", "incidents.archive"]) },
  { label: "Knowledge items", scopes: byId(["knowledge-items.read"]) },
  { label: "Services", scopes: byId(["services.read"]) }
];
const oauthScopes = oauthGroups.flatMap(group => group.scopes.map(({ id }) => id));

const accountGroups = [
  { label: "Incidents", scopes: byAccess("incidents") },
  { label: "Changes", scopes: byAccess("changes") },
  { label: "Operations Management", scopes: byAccess("operational-activities", ["Read", "Write"]) },
  { label: "Knowledge items", scopes: byAccess("knowledge-items") },
  { label: "Services", scopes: byAccess("services", ["Read", "Write"]) },
  { label: "Assets", scopes: byAccess("assets") },
  { label: "Reservations", scopes: byAccess("reservations") },
  { label: "Visitors", scopes: byAccess("visitors") },
  { label: "Supporting Files", scopes: byAccess("supporting-files") },
  { label: "Reporting data", scopes: byAccess("reporting", ["Read"]) },
  { label: "Action Management", scopes: [scope("webhooks.write", "Trigger webhooks")] },
  { label: "Everything else", scopes: byAccess("other", ["Read", "Write"]) }
];

/** What a user-delegated integration has no scope for, so a member needs a personal API token. */
const apiTokenGroups = accountGroups
  .map(({ label, scopes }) => ({ label, apiToken: true, scopes: scopes.filter(({ id }) => !oauthScopes.includes(id)) }))
  .filter(({ scopes }) => scopes.length);

/**
 * The scopes of each mode, grouped and named as TOPdesk shows them: a user-delegated integration's
 * scopes, an application integration's permissions, and for API accounts, which have neither, the
 * TOPdesk modules. Groups with `apiToken` need the member's personal API token. Permissions that no
 * operation in the catalog needs, such as SCIM, are left out.
 */
export const scopeGroups = {
  delegated: [...oauthGroups, ...apiTokenGroups],
  application: [
    { label: "Tasks", scopes: [
      scope("tasks.read", "Read tasks", tasks("read")),
      scope("tasks.write", "Write tasks", tasks("write")),
      scope("tasks.archive", "Archive tasks", tasks("archive"))
    ] },
    { label: "Knowledge items", scopes: [scope("knowledge-items.read", "Read knowledge base")] },
    { label: "Reporting data", scopes: [scope("reporting.read", "Read reporting data")] },
    { label: "Assets", scopes: [
      scope("assets.read", "Read assets"), scope("assets.write", "Write assets"), scope("assets.archive", "Archive assets")
    ] },
    { label: "Action Management", scopes: [scope("webhooks.write", "Trigger webhooks")] }
  ],
  account: accountGroups
};

const modeScopes = mode => (scopeGroups[mode] ?? []).flatMap(group => group.scopes);

/** Semantic search needs this scope, which has the same ID in every mode. */
export const knowledgeScope = "knowledge-items.read";

/** The IDs in `ids` that are scopes of this mode. */
export const knownScopes = (mode, ids) => modeScopes(mode).map(({ id }) => id).filter(id => ids.includes(id));

/** The IDs in `ids` that work only with the member's personal API token. None outside user-delegated mode. */
export const apiTokenScopes = (mode, ids) => mode === "delegated" ? ids.filter(id => !oauthScopes.includes(id)) : [];

/**
 * What an environment starts with, and what one saved before scopes existed has: reading only, without
 * what needs a personal API token.
 */
export const readScopes = mode => {
  const reads = modeScopes(mode).map(({ id }) => id).filter(id => id.endsWith(".read"));
  const needToken = apiTokenScopes(mode, reads);
  return reads.filter(id => !needToken.includes(id));
};

/** Whether these scopes let MCP change anything. */
export const canWrite = ids => ids.some(id => !id.endsWith(".read"));

/**
 * The `TOPDESK_SCOPES` setting for an environment's scopes. `granted` is the space-separated scope of a
 * user-delegated TOPdesk token, which leaves out what TOPdesk didn't grant. It is empty for integrations
 * made before TOPdesk had scopes, which have full access. It says nothing about a personal API token.
 */
export function scopeSetting(mode, ids, granted) {
  const grants = modeScopes(mode).filter(({ id }) => ids.includes(id)).flatMap(scope => scope.grants);
  const limit = granted?.split(" ").filter(Boolean);
  if (!limit?.length) return grants.join(" ");
  const needToken = apiTokenScopes(mode, grants);
  return grants.filter(grant => limit.includes(grant) || needToken.includes(grant)).join(" ");
}

/**
 * What a connection may use. `TOPDESK_SCOPES` lists it as `<area>.<access>` pairs; without it, everything
 * can be read and `TOPDESK_ALLOW_WRITES` turns on the rest. `refusal` explains a refused operation,
 * `summary` tells the client what to expect, and `scopes` lists the pairs, if they're set.
 *
 * `TOPDESK_API_TOKEN_SCOPES` lists the scopes that a user-delegated connection has only through the
 * member's personal API token, so not at all without one. An operation uses that token
 * (`usesApiToken`) only when the other scopes don't allow it.
 */
export function connectionAccess(env) {
  if (env.TOPDESK_SCOPES !== undefined) {
    const chosen = env.TOPDESK_SCOPES.split(" ").filter(Boolean);
    const needToken = env.TOPDESK_API_TOKEN_SCOPES?.split(" ") ?? [];
    const withoutToken = chosen.filter(scope => !needToken.includes(scope));
    const scopes = env.TOPDESK_API_KEY ? chosen : withoutToken;
    const covers = (scopes, operation, family) =>
      requiredScopes(operation, family).some(needed => needed.every(scope => scopes.includes(scope)));
    return {
      scopes,
      allows: (operation, family) => covers(scopes, operation, family),
      usesApiToken: (operation, family) => covers(scopes, operation, family) && !covers(withoutToken, operation, family),
      refusal: (operation, family) => covers(chosen, operation, family)
        ? "It needs a personal API token. The member can add one to this environment in the TOPdesk MCP dashboard."
        : "This connection's scopes don't include it. An organisation admin chooses them in the dashboard, within what TOPdesk grants.",
      summary: "This connection can use " + (scopes.join(", ") || "no operations") + ". Anything else is refused and left out of search."
    };
  }
  const writes = env.TOPDESK_ALLOW_WRITES === "true";
  return {
    allows: (operation, family) => writes || isRead(operation, family),
    usesApiToken: () => false,
    refusal: () => "Read-only mode. Set TOPDESK_ALLOW_WRITES=true to enable it.",
    summary: writes ? "" : "This connection is read-only. Writes are refused and left out of search."
  };
}
