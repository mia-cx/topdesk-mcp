import { answerFields, lookup, operations } from "./catalog.js";
import { recordTypes } from "./setting-routes.js";

/**
 * The modules of TOPdesk with the types of record that agents can read in them. `probe` reads one record, to see
 * whether TOPdesk answers for that type. Some of TOPdesk's lists can't be limited, and then it's a lookup.
 */
const list = (collection, query = { pageSize: 1 }) => ({ operation: "GET /tas/api/" + collection, query });
export const modules = [
  { label: "Incidents", records: { incident: list("incidents") } },
  { label: "Changes", records: { change: list("operatorChanges"), changeActivity: list("operatorChangeActivities") } },
  { label: "Operations Management", records: { operationalActivity: list("operationalActivities") } },
  { label: "Knowledge items", records: { knowledgeItem: { operation: "GET /services/knowledge-base-v1/knowledgeItems", query: { page_size: 1 } } } },
  { label: "Services", records: { service: list("services", { $top: 1 }) } },
  { label: "Assets", records: { asset: list("assetmgmt/assets") } },
  { label: "Reservations", records: { reservation: list("reservations", { $top: 1 }) } },
  { label: "Visitors", records: { visitor: list("visitors") } },
  {
    label: "Supporting Files",
    records: {
      person: list("persons"), personGroup: list("persongroups"), operator: list("operators", { page_size: 1 }),
      operatorGroup: list("operatorgroups", { page_size: 1 }), branch: list("branches/lookup", { $top: 1 }), location: list("locations", { pageSize: 1 })
    }
  }
];

const others = {
  knowledgeItem: { label: "knowledge items", collections: ["knowledgeItems"] },
  service: { label: "services", collections: ["services"] }
};
const collections = { ...recordTypes, ...others };
const capital = text => text[0].toUpperCase() + text.slice(1);
/** What people see for each type of record. */
export const recordLabels = Object.fromEntries(Object.entries(collections).map(([type, { label }]) => [type, capital(label)]));

const under = ({ collections }) => "(?:tas/api|services/knowledge-base-v1)/(?:requester/)?(?:" + collections.join("|") + ")";
const paths = Object.entries(collections).map(([type, collection]) => [type, new RegExp("^\\w+ /" + under(collection) + "(?:/|$)")]);

/** The type of record an operation is about, or null when it can answer with others too, as reports and searches do. */
export function typeOf(operation) {
  // The change that an activity belongs to.
  if (/\/change(\/|$)/.test(operation)) return null;
  return paths.find(([, path]) => path.test(operation))?.[0] ?? null;
}

const spelling = { id: "ID", sla: "SLA", ssd: "SSP", ssp: "SSP", vat: "VAT", api: "API", tas: "TAS", email: "e-mail", budgetholder: "budget holder", a: "A", b: "B" };
// In a record the first two are only links. The requests of a ticket have an answer of their own.
const ownNames = { requests: "Link to the requests", attachments: "Link to the attachments", callerBranch: "Caller branch (customer)" };
/** A name as TOPdesk's API has it, in words: `briefDescription` is "Brief description". */
const inWords = path => ownNames[path.join(".")] ?? capital(path.flatMap(name => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").split(/[ _]/))
  .map(word => spelling[word.toLowerCase()] ?? word.toLowerCase()).join(" ").replace(/\bsur name/, "surname").replace(/\bdynamic name/, "full name"));

const custom = /^optionalFields(?:Tab)?([12])$/;
const customKinds = { text: "Text", memo: "Long text", number: "Number", date: "Date", boolean: "Yes or no", searchlist: "Choice list" };
// What TOPdesk adds to an answer, such as the link to the next page.
const skipped = /^(_.*|@.*)$/;
// These say little by themselves, so a part of a record with only a name next to them is one field.
export const idOrLink = /^(id|unid|attachments|requests|externalLinks|link|href|self)$/i;
const personal = /^(email|telephone|(phone|mobile|mobilePhone|fax)(number)?|(sur|first|birth|dynamic|login|tasLogin|networkLogin|mainframeLogin)name|(first)?initials|prefixes|gender|employeeNumber|exchangeAccount|identification(type|number)|numberPlate|carPark)$/i;
const people = /^(caller|requester|host|visitor|person|persons|visitors|reservedForOther|manager)$/;
/** Whether a field has a person's name or contact details. `above` is the field it's in. */
export const isPersonal = (name, above) => personal.test(name) || (name === "name" && people.test(above));
// For whoever serves several organisations, the caller's branch is the customer.
const customer = "callerBranch";
const kindLabels = { text: "Text", date: "Dates", number: "Numbers", boolean: "Yes or no", choice: "Choices", other: "Other" };
const personalLabel = "Names and contact details";
const technicalLabel = "IDs and links";

/** The fields of two answers with the same record. One for requesters, for example, leaves some out. */
function merged(first, second) {
  const both = { ...first };
  for (const [name, field] of Object.entries(second)) {
    both[name] = first[name]?.fields && field.fields ? { fields: merged(first[name].fields, field.fields) } : first[name]?.fields ? first[name] : field;
  }
  return both;
}

/** The fields of the records in an operation's answers. Most lists have their records in one of these. */
function answered(operation) {
  const fields = answerFields(lookup(operation));
  return fields.results?.fields ?? fields.item?.fields ?? fields;
}

/** Whether TOPdesk says that a record in this operation's answers can have the field. It doesn't know those of assets. */
export function answersWith(operation, field) {
  if (typeOf(operation) === "asset") return true;
  let fields = answered(operation);
  return field.split(".").every(name => {
    const found = fields?.[name];
    fields = found?.fields;
    return Boolean(found);
  });
}

/**
 * The fields of a type of record, as `groups`, each `{ label, main, whole, fields }` with a field as `{ field, label }`,
 * and the custom ones as `tabs`. A group for a part of the record, such as the caller, has that part's own field as
 * `whole`, which hides all of it. The `main` groups are what admins look for first, and start with people.
 */
function describe(type) {
  // A list can have fields that a single record leaves out.
  const reads = new RegExp("^GET /" + under(collections[type]) + "(?:/(?:id/)?\\{\\w+\\})?$");
  const found = operations.filter(operation => reads.test(operation)).map(answered).reduce(merged, {});
  const groups = new Map(Object.values({ personal: personalLabel, ...kindLabels }).map(label => [label, { fields: [] }]));
  const tabs = [];
  const add = (label, path, name = path) => {
    if (!groups.has(label)) groups.set(label, { fields: [] });
    groups.get(label).fields.push({ field: path.join("."), label: inWords(name) });
  };
  const visit = (fields, above) => {
    for (const [name, { kind, fields: parts }] of Object.entries(fields)) {
      if (skipped.test(name)) continue;
      const path = [...above, name];
      const tab = above.length ? null : custom.exec(name);
      if (tab) {
        const kinds = Object.keys(customKinds).filter(kind => Object.hasOwn(parts ?? {}, kind + 1));
        tabs.push({ field: name, label: "Optional fields " + tab[1], kinds: kinds.map(kind => ({ kind, label: customKinds[kind] })) });
      // Something in a part of a record is hidden as a whole, except the texts of a knowledge item.
      } else if ((!above.length || name === "content") && Object.keys(parts ?? {}).filter(part => !skipped.test(part) && !idOrLink.test(part)).length > 1) {
        groups.set(inWords(path), { whole: path.join("."), person: people.test(name) || name === customer, fields: [] });
        visit(parts, path);
      } else if (above.length) add(inWords(above), path, [name]);
      else if (isPersonal(name)) add(personalLabel, path);
      else if (idOrLink.test(name)) add(technicalLabel, path);
      else add(kindLabels[parts ? "choice" : kind], path);
    }
  };
  visit(found, []);
  const described = Array.from(groups, ([label, { whole = null, person = false, fields }]) => ({
    label, whole, person, main: person || [personalLabel, kindLabels.text].includes(label),
    fields: fields.sort((first, second) => first.label.endsWith("ID") - second.label.endsWith("ID"))
  }))
    .filter(({ fields }) => fields.length).sort((first, second) => second.person - first.person || (first.label === technicalLabel) - (second.label === technicalLabel));
  return { groups: described.map(({ person, ...group }) => group), tabs };
}

/** Per type of record, what `describe` says. An asset's fields are up to each TOPdesk. */
export const recordFields = Object.fromEntries(Object.keys(collections).map(type => [type, type === "asset" ? { groups: [], tabs: [] } : describe(type)]));

const known = Object.fromEntries(Object.entries(recordFields).map(([type, { groups, tabs }]) => [type, new Set([
  ...groups.flatMap(({ whole, fields }) => [...(whole ? [whole] : []), ...fields.map(({ field }) => field)]),
  ...tabs.flatMap(({ field, kinds }) => [field, ...kinds.flatMap(({ kind }) => [1, 2, 3, 4, 5].map(number => field + "." + kind + number))])
])]));

/** What people see for a field when its group isn't next to it. */
export function fieldLabel(field) {
  const [, tab, kind, number] = /^optionalFields(?:Tab)?([12])(?:\.([a-z]+)(\d))?$/.exec(field) ?? [];
  return tab ? "Optional fields " + tab + (kind ? ", " + customKinds[kind].toLowerCase() + " " + number : "") : inWords(field.split("."));
}

/** Whether a type of record can have this field. Any name could be a field of an asset. */
export const isField = (type, field) => type === "asset" ? /^(?!(id|unid|@etag)$)[\w@.-]{1,100}$/i.test(field) : Boolean(known[type]?.has(field));
