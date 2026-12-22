export const fiql = {
  parameter: "Pass raw FIQL as query where supported.",
  operators: {
    "==": "equals", "!=": "not equal", "=gt=": "greater than", "=ge=": "greater than or equal",
    "=lt=": "less than", "=le=": "less than or equal", "=in=": "in a list", "=out=": "not in a list"
  },
  logic: "; for AND, , for OR, () for groups and lists.",
  quoting: 'Use single or double quotes: lastName=="De Vries".',
  dates: "ISO 8601 with time zone: 2025-01-01T00:00:00Z."
};

const knowledgeItems = "/services/knowledge-base-v1/knowledgeItems";
const knowledgeQuirks = [
  "Use start and page_size, not pageStart and pageSize.",
  "language is a BCP 47 tag. Items without a translation for the selected language are omitted.",
  "TOPdesk can't filter on title, keywords or text. The find_knowledge_items tool finds items by those."
];

const hints = new Map(Object.entries({
  incident: {
    quirks: [
      "The REST card number is number, not the OData field incidentNumber.",
      "For writes, category and processingStatus take {id} or {name}; operator takes {id}."
    ],
    examples: [
      { operation: "GET /tas/api/incidents", query: { query: "closed==false", fields: "id,number,briefDescription", pageSize: 5 } },
      { operation: "GET /tas/api/incidents", query: { query: 'number=in=("I 2501 0001","I 2501 0002")', all: true, pageSize: 2 } },
      { operation: "GET /tas/api/incidents/number/{number}", path: { number: "I 2501 0001" } },
      { operation: "POST /tas/api/incidents", body: { briefDescription: "Printer offline", callerLookup: { email: "caller@example.com" } } },
      ...["id", "number"].map(key => ({
        operation: "PATCH /tas/api/incidents/" + key + "/{" + key + "}",
        path: { [key]: key === "id" ? "3fa85f64-5717-4562-b3fc-2c963f66afa6" : "I 2501 0001" },
        body: { action: "Printer reconnected", completed: true }
      }))
    ]
  },
  change: {
    quirks: [
      "Do not mix FIQL query with legacy filters such as open or archived.",
      "Creation uses requester (not caller) and plain strings for category and priority. Supply a template or both briefDescription and changeType."
    ],
    examples: [
      { operation: "GET /tas/api/operatorChanges", query: { query: "changeType==simple", fields: "number,briefDescription", pageSize: 5 } },
      { operation: "POST /tas/api/operatorChanges", body: {
        requester: { identifier: "caller@example.com" }, briefDescription: "Replace printer", changeType: "simple"
      } }
    ]
  },
  assets: {
    quirks: [
      "The asset list's $filter uses OData-style syntax, not FIQL. For simple partial-name matching use nameFragment.",
      "Requested field values are in dataSet and field metadata is in columns. Template field keys can differ from their display labels."
    ],
    examples: [
      { operation: "GET /tas/api/assetmgmt/assets", query: { "$filter": "name gt 'CAR0042'", pageSize: 5 } },
      { operation: "GET /tas/api/assetmgmt/assets/{assetId}", path: { assetId: "3fa85f64-5717-4562-b3fc-2c963f66afa6" },
        query: { includeFunctionalities: "true" } }
    ]
  },
  "supporting-files": {
    quirks: [
      "Persons use pageStart/pageSize; operators use start/page_size.",
      "The person list's FIQL example filters on lastName, while the person's field selection uses surName.",
      "Person by ID is /persons/{id}; operator by ID is /operators/id/{id}."
    ],
    examples: [
      { operation: "GET /tas/api/persons", query: { query: "lastName==Adams;archived==false", fields: "firstName,surName", pageSize: 5 } },
      { operation: "GET /tas/api/operators", query: { query: "archived==false", page_size: 5 } }
    ]
  },
  "knowledge-base-after-migration": {
    quirks: [...knowledgeQuirks, "Filter folders by parent.name or parent.id. When updating an item, use PATCH."],
    examples: [
      { operation: "GET " + knowledgeItems, family: "knowledge-base-after-migration",
        query: { query: 'parent.name=="IT Support"', fields: "parent,status,content", language: "en", page_size: 5 } }
    ]
  },
  "knowledge-base-before-migration": {
    quirks: [...knowledgeQuirks, "Filter folders by parent.number or parent.id, not parent.name. An item update uses POST, not PATCH."],
    examples: [
      { operation: "GET " + knowledgeItems, family: "knowledge-base-before-migration",
        query: { query: "parent.id==3fa85f64-5717-4562-b3fc-2c963f66afa6", fields: "parent,status,content", language: "en", page_size: 5 } }
    ]
  },
  odata: {
    quirks: [
      "Use $filter, $select and $top, not FIQL query, fields and pageSize.",
      "Reporting field names differ from the REST cards: Incidents uses incidentNumber, not number. Inspect the entity's fields or the tenant's $metadata."
    ],
    examples: [
      { operation: "GET /services/reporting/v2/odata/Incidents",
        query: { "$filter": "closed eq false", "$select": "id,incidentNumber", "$top": 5 } }
    ]
  }
}));

/** Notes and examples for a family, limited to the examples `allows(operation, family)` accepts. */
export function familyHints(family, allows, operation) {
  const hint = hints.get(family);
  if (!hint) return;
  const usable = hint.examples.filter(example => allows(example.operation, family));
  const examples = usable.filter(example => example.operation === operation);
  return { family, quirks: hint.quirks, examples: examples.length ? examples : usable };
}
