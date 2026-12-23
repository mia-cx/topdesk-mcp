import snapshot from "#snapshot";
import { gunzipSync } from "node:zlib";
import { z } from "zod";
import { familyHints, fiql } from "./hints.js";
import { workflows } from "./workflows.js";

const { modules, tables, files } = JSON.parse(gunzipSync(new Uint8Array(snapshot)));
const routes = new Map();

function register(operation, family, detail) {
  const variants = routes.get(operation) ?? new Map();
  variants.set(family, detail);
  routes.set(operation, variants);
}

for (const [family, api] of Object.entries(modules)) {
  for (const [operation, detail] of Object.entries(api.operations)) {
    register(operation, family, detail);
  }
}

const feed = "GET /services/reporting/v2/odata";
register(feed, "odata", { summary: "List the tenant's OData entity sets" });
register(feed + "/$metadata", "odata", { summary: "Get the tenant's OData metadata (XML)" });
register(feed + "/{resource}", "odata", {
  summary: "Query an OData resource, including nested paths and $count",
  parameters: [{ name: "resource", in: "path", required: true }]
});
for (const [table, fields] of Object.entries(tables)) {
  // The reporting dictionary displays "Action Sequences" but links to ActionSequences.id.
  const entity = table === "Action Sequences" ? "ActionSequences" : table;
  register(feed + "/" + entity, "odata", { summary: "Report on " + table, fields });
}

/** The operations a workflow tool can use. Some pick one by ID or number, or by the kind of person. */
export const toolOperations = tool =>
  [...new Set([{ id: "" }, { id: "x" }, { kind: "operator", id: "x" }].map(args => tool.request(args).operation))];

/** The workflow tools that can do something with the operations `allows(operation, family)` accepts. */
export const allowedTools = allows =>
  workflows.filter(tool => toolOperations(tool).some(operation => allows(operation, lookup(operation).family)));

export function lookup(operation, family) {
  const variants = routes.get(operation);
  if (!variants) {
    // Clients sometimes pass the name of a workflow tool, which search lists next to the operations.
    const tool = workflows.find(({ name }) => name === operation);
    if (tool) {
      throw new Error(operation + " is a separate tool, not an operation. Use that tool, or in call and execute use " +
        toolOperations(tool).map(name => JSON.stringify(name)).join(" or ") + ".");
    }
    throw new Error("Unknown operation. Use search and copy the exact operation, including placeholders.");
  }
  const selected = family ?? [...variants.keys()].at(-1);
  const detail = variants.get(selected);
  if (!detail) throw new Error("Choose a family from " + [...variants.keys()].join(", "));
  return { family: selected, ...detail };
}

export const searchInput = z.strictObject({
  dryRun: z.boolean().optional().describe("Search always runs offline."),
  query: z.string().max(256).optional(),
  family: z.string().optional(),
  operation: z.string().optional().describe("Exact operation for details"),
  ref: z.string().optional().describe("Look up a $ref with its operation"),
  offset: z.number().int().nonnegative().default(0),
  limit: z.number().int().min(1).max(30).default(10)
});

function schema(family, ref) {
  const match = ref.match(/^#\/(definitions|components\/schemas)\/([^/]+)$/);
  if (!match || !modules[family]) throw new Error("Expected a local schema $ref");
  const api = modules[family];
  const definitions = match[1] === "definitions" ? api.definitions : api.components.schemas;
  if (!definitions || !Object.hasOwn(definitions, match[2])) throw new Error("Unknown schema");
  return definitions[match[2]];
}

/** The fields of an object schema, by name, with the schemas it refers to. */
export function schemaFields(family, node) {
  const resolved = node?.$ref ? schema(family, node.$ref) : node;
  return Object.assign({}, resolved?.properties, ...(resolved?.allOf ?? []).map(part => schemaFields(family, part)));
}

/** The top-level fields of an operation's body, by name. `detail` comes from `lookup`. */
export function requestFields(detail) {
  const bodies = [
    ...Object.values(detail.request?.content ?? {}),
    ...(detail.parameters ?? []).filter(param => param.in === "body")
  ];
  return Object.assign({}, ...bodies.map(({ schema: body }) => schemaFields(detail.family, body)));
}

/**
 * What's in one record that this operation answers with, by name: `fields` for something with parts, and else its `kind`,
 * "text", "date", "number", "boolean" or "other".
 */
export function answerFields(detail) {
  const visit = (node, seen) => {
    const name = node?.$ref;
    if (!node || seen.includes(name)) return { kind: "other" };
    const { type, format, items, properties, allOf = [], oneOf = [], anyOf = [] } = name ? schema(detail.family, name) : node;
    const within = name ? [...seen, name] : seen;
    if (items) return visit(items, within);
    const parts = [...allOf, ...oneOf, ...anyOf].map(part => visit(part, within));
    const fields = Object.assign({}, ...parts.map(part => part.fields),
      Object.fromEntries(Object.entries(properties ?? {}).map(([key, value]) => [key, visit(value, within)])));
    if (Object.keys(fields).length) return { fields };
    const known = parts.find(({ kind }) => kind && kind !== "other");
    return known ?? { kind: type === "string" ? format?.startsWith("date") ? "date" : "text" : type === "integer" ? "number" : ["number", "boolean"].includes(type) ? type : "other" };
  };
  const answer = detail.responses?.["200"];
  return visit(answer?.$ref || answer?.schema ? answer.schema ?? answer : Object.values(answer ?? {})[0]?.schema, []).fields ?? {};
}

/** Every operation's name. */
export const operations = [...routes.keys()];

const index = [];
for (const [operation, variants] of routes) {
  for (const family of variants.keys()) {
    const detail = lookup(operation, family);
    const { summary, operationId, tags, fields } = detail;
    const title = (operation + " " + summary).toLowerCase();
    // Body fields make searches like "close incident" find the relevant update routes.
    const keywords = [title, family, operationId, tags, ...Object.keys(requestFields(detail)), ...Object.keys(fields ?? {})];
    const result = { operation, family, summary };
    if (variants.size > 1) result.variants = [...variants.keys()];
    index.push({ result, title, keywords: keywords.join(" ").toLowerCase(), primary: family === [...variants.keys()].at(-1) });
  }
}

/** Searches the operations that `allows(operation, family)` accepts, by default all of them. */
export function search(input, allows = () => true) {
  const { operation, family, ref, query, offset, limit } = searchInput.parse(input);
  if (operation) {
    const detail = lookup(operation, family);
    if (!allows(operation, detail.family)) throw new Error("This connection can't use " + operation + ".");
    if (ref) return schema(detail.family, ref);
    const hints = familyHints(detail.family, allows, operation);
    return { operation, ...detail, source: files[detail.family] ?? "odata_ui", ...(hints && { hints }) };
  }
  if (ref) throw new Error("Supply the operation that returned this $ref");
  if (!query && !family) {
    const usable = index.map(entry => entry.result).filter(({ operation, family }) => allows(operation, family));
    return {
      families: [...new Set(usable.map(result => result.family))],
      operations: new Set(usable.map(result => result.operation)).size,
      fiql, workflowTools: allowedTools(allows).map(tool => tool.name)
    };
  }

  const terms = query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  const matches = [];
  for (const { result, title, keywords, primary } of index) {
    if (family ? family !== result.family : !primary) continue;
    if (!allows(result.operation, result.family)) continue;
    if (!terms.every(term => keywords.includes(term))) continue;
    const route = result.operation.toLowerCase();
    const score = terms.filter(term => title.includes(term)).length +
      terms.filter(term => route.includes(term)).length;
    matches.push({ score, result });
  }
  matches.sort((a, b) => b.score - a.score || a.result.operation.length - b.result.operation.length);
  const results = matches.slice(offset, offset + limit).map(m => m.result);
  const families = family ? [family] : [...new Set(results.map(result => result.family))];
  const hints = families.map(family => familyHints(family, allows)).filter(Boolean);
  return { total: matches.length, results, ...(hints.length && { hints }) };
}
