import { z } from "zod";

const id = z.string().min(1);
const string = z.string().optional();
const flag = z.boolean().optional();
const start = z.number().int().nonnegative().optional();
const size = max => z.number().int().min(1).max(max).optional();
const query = string.describe("FIQL filter. Use search for supported fields and examples.");
const fields = string.describe("Comma-separated response fields.");
const dryRun = flag.describe("Run reads. Preview writes locally without contacting TOPdesk.");

function workflow(name, description, shape, request, { readOnlyHint = true, refine } = {}) {
  const input = z.strictObject({ ...shape, dryRun });
  return { name, description, input: refine ? refine(input) : input, request, readOnlyHint };
}

function list(name, description, operation, shape) {
  return workflow(name, description, shape, ({ dryRun, ...query }) => ({ operation, query, dryRun }));
}

const incident = { id: id.optional(), number: id.optional() };
const oneIncidentKey = schema => schema.refine(
  ({ id, number }) => Boolean(id) !== Boolean(number), "Supply exactly one of id or number."
);
function incidentRequest(method, { id, number, ...options }) {
  const key = id ? "id" : "number";
  return { operation: method + " /tas/api/incidents/" + key + "/{" + key + "}", path: { [key]: id ?? number }, ...options };
}

const byId = z.strictObject({ id });
const byIdOrName = z.union([byId, z.strictObject({ name: id })]);
const incidentBody = {
  briefDescription: z.string().max(80).optional(),
  callerLookup: z.union([byId, z.strictObject({ email: z.email() })]).optional(),
  request: string,
  action: string,
  actionInvisibleForCaller: flag,
  category: byIdOrName.optional(),
  subcategory: byIdOrName.optional(),
  operator: byId.optional(),
  operatorGroup: byId.optional(),
  priority: byIdOrName.optional(),
  processingStatus: byIdOrName.optional(),
  targetDate: string,
  onHold: flag,
  responded: flag,
  completed: flag,
  closed: flag
};

const changeBody = z.strictObject({
  requester: z.union([
    z.strictObject({ id, branch: string, location: string }),
    z.strictObject({ identifier: id, branch: string, location: string }),
    z.strictObject({ name: id, branch: id, location: string, email: string, phoneNumber: string })
  ]),
  template: z.union([
    byId.extend({ optionalActivities: z.array(id).optional() }),
    z.strictObject({ number: id, optionalActivities: z.array(id).optional() })
  ]).optional(),
  briefDescription: z.string().max(80).optional(),
  changeType: z.enum(["simple", "extensive"]).optional(),
  request: string,
  action: string,
  actionInvisibleForCaller: flag,
  category: string,
  subcategory: string,
  externalNumber: string,
  coordinator: string,
  priority: string,
  emergencyChange: flag
}).refine(body => Boolean(body.template || (body.briefDescription && body.changeType)),
  "Supply a template or both briefDescription and changeType.");

const people = { kind: z.enum(["person", "operator"]).optional().describe("Defaults to person."), fields };
const peoplePath = kind => kind === "operator" ? "/tas/api/operators" : "/tas/api/persons";
const knowledge = "/services/knowledge-base-v1/knowledgeItems";
const knowledgeOptions = {
  family: z.enum(["knowledge-base-after-migration", "knowledge-base-before-migration"]).optional()
    .describe("Defaults to knowledge-base-after-migration."),
  fields,
  language: string.describe("BCP 47 language tag, e.g. en or nl-NL.")
};

export const workflows = [
  list("list_incidents", "List incidents with optional FIQL, paging, and field selection.", "GET /tas/api/incidents", {
    pageStart: start, pageSize: size(10000), query, fields, sort: string, all: flag,
    dateFormat: z.literal("iso8601").optional()
  }),
  workflow("get_incident", "Get an incident by ID or incident number.", incident,
    args => incidentRequest("GET", args), { refine: oneIncidentKey }),
  workflow("create_incident", "Create an incident with common fields. Use call for additional fields.", {
    body: z.strictObject({ ...incidentBody, status: z.enum(["firstLine", "secondLine", "partial"]).optional(),
      mainIncident: z.union([byId, z.strictObject({ number: id })]).optional() }).refine(
      ({ status, mainIncident }) => (status === "partial") === Boolean(mainIncident),
      "Supply mainIncident for partial incidents only."
    )
  }, args => ({ operation: "POST /tas/api/incidents", ...args }), { readOnlyHint: false }),
  workflow("update_incident", "Update common incident fields by ID or number. Use call for additional fields.", {
    ...incident, body: z.strictObject(incidentBody)
  }, args => incidentRequest("PATCH", args), { readOnlyHint: false, refine: oneIncidentKey }),
  list("list_changes", "List operator changes with optional FIQL, paging, and field selection.", "GET /tas/api/operatorChanges", {
    pageStart: start, pageSize: size(5000), query, fields, sort: string
  }),
  workflow("get_change", "Get an operator change by ID or number.", { identifier: id },
    ({ identifier, dryRun }) => ({ operation: "GET /tas/api/operatorChanges/{identifier}", path: { identifier }, dryRun })),
  workflow("create_change", "Create an operator change with common fields. Supply a requester and a template or a description and change type.", {
    body: changeBody
  }, args => ({ operation: "POST /tas/api/operatorChanges", ...args }), { readOnlyHint: false }),
  list("list_assets", "List assets by name, template, or OData-style filter.", "GET /tas/api/assetmgmt/assets", {
    pageStart: start, pageSize: z.number().int().min(0).max(1000).optional(),
    nameFragment: string, searchTerm: string, templateId: z.array(id).optional(), templateName: z.array(id).optional(),
    fields, archived: flag, showAssignments: flag, fetchCount: flag, "$filter": string, "$orderby": string
  }),
  workflow("get_asset", "Get an asset by ID, optionally including its functionalities.", {
    assetId: id, includeFunctionalities: flag
  }, ({ assetId, includeFunctionalities, dryRun }) => ({
    operation: "GET /tas/api/assetmgmt/assets/{assetId}", path: { assetId },
    query: includeFunctionalities === undefined ? {} : { includeFunctionalities: String(includeFunctionalities) }, dryRun
  })),
  workflow("list_people", "List persons or operators. Persons use pageStart/pageSize; operators use start/page_size.", {
    ...people, query, pageStart: start, pageSize: size(5000), sort: string, start, page_size: size(100)
  }, ({ kind, dryRun, ...query }) => ({ operation: "GET " + peoplePath(kind), query, dryRun }), {
    refine: schema => schema.refine(
      args => (args.kind === "operator" ? ["pageStart", "pageSize", "sort"] : ["start", "page_size"])
        .every(key => args[key] === undefined), "Use the pagination and sort fields supported by the selected kind."
    )
  }),
  workflow("get_person", "Get a person or operator by ID.", { ...people, id }, ({ kind, id, dryRun, ...query }) => ({
    operation: "GET " + peoplePath(kind) + (kind === "operator" ? "/id/{id}" : "/{id}"), path: { id }, query, dryRun
  })),
  workflow("list_knowledge_items", "List Knowledge Base items with optional FIQL, paging, and language. FIQL can't filter on title or text: use find_knowledge_items for that.", {
    ...knowledgeOptions, query, start, page_size: size(1000)
  }, ({ family, dryRun, ...query }) => ({ operation: "GET " + knowledge, family, query, dryRun })),
  workflow("get_knowledge_item", "Get a Knowledge Base item by ID or number.", { ...knowledgeOptions, identifier: id },
    ({ family, identifier, dryRun, ...query }) => ({
      operation: "GET " + knowledge + "/{identifier}", family, path: { identifier }, query, dryRun
    }))
];
