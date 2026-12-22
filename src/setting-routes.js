import { lookup, operations, requestFields, schemaFields } from "./catalog.js";
import { isRead } from "./scopes.js";

/**
 * The kinds of records that can have custom settings, with the `collections` that TOPdesk's paths have them
 * in. The first is where they are read and changed.
 */
export const recordTypes = {
  incident: { label: "incidents", collections: ["incidents"] },
  change: { label: "changes", collections: ["operatorChanges", "requesterChanges", "managerAuthorizableChanges"] },
  changeActivity: { label: "change activities", collections: ["operatorChangeActivities", "managerAuthorizableActivities"] },
  operationalActivity: { label: "operational activities", collections: ["operationalActivities"] },
  reservation: { label: "reservations", collections: ["reservations"] },
  visitor: { label: "visitors", collections: ["visitors"] },
  person: { label: "persons", collections: ["persons"] },
  personGroup: { label: "person groups", collections: ["persongroups"] },
  operator: { label: "operators", collections: ["operators"] },
  operatorGroup: { label: "operator groups", collections: ["operatorgroups"] },
  branch: { label: "branches", collections: ["branches"] },
  location: { label: "locations", collections: ["locations"] },
  asset: { label: "assets", collections: ["assetmgmt/assets", "assetmgmt/import/assets"] }
};

// Assets have fields of their own instead of numbered ones, so their operations can't be told by their body.
const assets = "/tas/api/assetmgmt/assets";
const assetWrites = [
  "POST " + assets, "POST " + assets + "/{assetId}",
  "POST " + assets + "/templateId/{templateId}", "PATCH " + assets + "/templateId/{templateId}/{assetId}",
  "POST " + assets + "/gridFieldAsset"
];

const changing = operations.filter(operation => !isRead(operation, lookup(operation).family));

/** Matches an operation that names a record of the type in its path, whatever TOPdesk calls the parameter. */
const recordPath = ({ collections }) => new RegExp("^\\w+ /tas/api/(?<requester>requester/)?(?:" + collections.join("|") +
  ")/(?:templateId/\\{templateId\\}/)?(?<style>id/|number/)?\\{(?<param>\\w+)\\}(?=/|$)");

/**
 * How each operation that can carry settings does so, by name. `tabs` has the custom fields of each tab, with
 * their schema, under the body's name for the tab. Assets have none. `patch` says the body is a JSON Patch.
 */
export const writes = new Map();
/**
 * For each operation, the record in its path as `{ type, param, route }`, or in its query with `place`. A `route` can
 * `read` and `update` one record.
 */
const inPath = new Map();
/** Per type, the route that takes an ID, which is all that TOPdesk's answer to a creation gives. */
export const routeById = {};

for (const [type, { collections }] of Object.entries(recordTypes)) {
  const own = new RegExp("^(POST|PUT|PATCH) /tas/api/(requester/)?" + collections[0] + "(/|$)");
  const candidates = (type === "asset" ? assetWrites : changing.filter(operation => own.test(operation))).map(operation => {
    const detail = lookup(operation);
    const tabs = type === "asset" ? [] : Object.entries(requestFields(detail)).filter(([name]) => /^optionalFields(Tab)?[12]$/.test(name))
      .map(([name, schema]) => [name, schemaFields(detail.family, schema)]);
    return { operation, type, family: detail.family, tabs: Object.fromEntries(tabs), patch: detail.media?.[0] === "application/json-patch+json" };
  });
  const hasTabs = ({ tabs }) => Object.keys(tabs).length > 0;
  const { tabs } = candidates.find(hasTabs) ?? candidates[0];
  for (const { operation, ...write } of candidates) {
    // A JSON Patch names the same fields as the body of a creation.
    if (type === "asset" || hasTabs(write) || write.patch) writes.set(operation, write.patch ? { ...write, tabs } : write);
  }

  const path = recordPath(recordTypes[type]);
  const routes = [...writes.keys()].filter(operation => writes.get(operation).type === type && operation.endsWith("}") &&
    operation.startsWith(type === "asset" ? "POST " : "PATCH ") && !operation.includes("{templateId}")).map(update => {
    const { requester, style, param } = path.exec(update).groups;
    return { requester, style, param, update, read: update.replace(/^\w+/, "GET") };
  });
  routeById[type] = routes.find(({ requester, style }) => !requester && style !== "number/");
  for (const operation of changing) {
    const found = path.exec(operation)?.groups;
    if (!found) continue;
    // A read for requesters may leave out the custom fields, so then it's the one for operators.
    const route = routes.find(({ requester, style }) => requester === found.requester && style === found.style) ??
      routes.find(({ requester, style }) => !requester && style === found.style) ?? routeById[type];
    inPath.set(operation, { type, param: found.param, route });
  }
}

// A row of a grid is an asset of its own.
inPath.set("POST " + assets + "/gridFieldAsset", { type: "asset", param: "assetId", place: "query", route: routeById.asset });

const byType = type => (...ids) => ids.flat().filter(id => id !== undefined && id !== null).map(value => ({ type, value }));
const asset = byType("asset");
/** A task that assets are linked to, by the name that Asset Management has for its type. */
const task = (name, id) => {
  const type = name === "omActivity" ? "operationalActivity" : name;
  return ["incident", "change", "changeActivity", "operationalActivity"].includes(type) ? byType(type)(id) : [];
};
/** The records that an operation changes and names elsewhere than in the usual place in its path. */
const elsewhere = {
  ["PUT " + assets + "/assignments"]: ({ body }) => asset(body?.assetIds),
  ["POST " + assets + "/delete"]: ({ body }) => asset(body?.unids),
  ["POST " + assets + "/gridFieldAsset"]: ({ query }) => asset(query?.hostAssetId),
  ["POST " + assets + "/deleteGridFieldAsset"]: ({ query, body }) => asset(query?.assetId, query?.hostAssetId, body?.unid),
  ["POST " + assets + "/linkedKnowledgeItem"]: ({ body }) => asset(body?.assetIds),
  ["POST " + assets + "/linkedService"]: ({ body }) => asset(body?.assetIds),
  ["POST " + assets + "/linkedTask"]: ({ body }) => [...asset(body?.assetIds), ...task(body?.taskType, body?.taskId)],
  ["POST " + assets + "/unlink/{type}/{targetId}"]: ({ path, body }) => [...asset(body?.assetIds), ...task(path?.type, path?.targetId)],
  "POST /tas/api/assetmgmt/assetLinks": ({ body }) => asset(body?.sourceId, body?.targetId),
  "POST /tas/api/assetmgmt/stockQuantities": ({ body }) => asset(body?.bulkItemId, body?.stockId),
  "POST /tas/api/assetmgmt/uploads": ({ query }) => asset(query?.assetId),
  ...Object.fromEntries(["child", "parent", "incoming/{linkTypeId}", "outgoing/{linkTypeId}"].map(link =>
    ["PUT /tas/api/assetmgmt/import/assets/{assetId}/links/" + link, ({ body }) => asset(body?.ids)])),
  "POST /tas/api/services/{id}/linkedAssets": ({ body }) => asset([body].flat().map(entry => entry?.id ?? entry?.assetId)),
  ...Object.fromEntries(["PUT", "DELETE"].map(method =>
    [method + " /tas/api/services/{id}/linkedAssets/{objectId}", ({ path }) => asset(path?.objectId)])),
  // An activity is part of its change.
  "POST /tas/api/operatorChangeActivities": ({ body }) => byType("change")(body?.changeId)
};

/** The records of these types that a request changes, as `{ type, value, route }`, where `value` is an ID or number. */
export function changedRecords(args) {
  const { operation } = args;
  const named = inPath.get(operation);
  const value = named && args[named.place ?? "path"]?.[named.param];
  const records = [
    ...(value !== undefined ? [{ ...named, value }] : []),
    ...(elsewhere[operation]?.(args) ?? []).map(record => ({ ...record, route: routeById[record.type] }))
  ];
  return records.filter(({ type, value }, index) => records.findIndex(other => other.type === type && other.value === value) === index);
}

/** The one record that an operation is about, or undefined for an operation without one, such as a creation. */
export const pathRecord = operation => inPath.get(operation);

/** Whether the body says which records a request changes. */
export const namesInBody = operation => Boolean(elsewhere[operation]) && !["GET", "DELETE"].includes(operation.split(" ")[0]) &&
  !lookup(operation).media?.some(media => media.startsWith("multipart/"));
