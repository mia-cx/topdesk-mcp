import { environmentReader, methodsAt } from "./environment-reader.js";
import { Fault } from "./fault.js";
import { fieldLabel, recordFields } from "./record-fields.js";
import { closedKey, fieldNamesKey, modulesKey } from "./worker-connections.js";

const freshMs = 24 * 3600_000;
// Also after a refusal, because somebody may give the account permission in TOPdesk.
const retryMs = 10 * 60_000;
const patienceMs = 3000;
const maxNameLength = 80;

/** TOPdesk's database table for each type of record with optional fields. Operators and operator groups share one. */
const tables = {
  incident: "incident", change: "change", changeActivity: "changeactivity", operationalActivity: "om_activiteit",
  reservation: "reservation", visitor: "bezoeker", person: "persoon", personGroup: "persoongroep",
  operator: "actiedoor", operatorGroup: "actiedoor", branch: "vestiging", location: "locatie"
};
/** What TOPdesk calls each kind of field when it's asked for their names. */
const askedKinds = { text: "text", memo: "memo", number: "number", date: "datetime", boolean: "boolean", searchlist: "search_field" };
// The columns of the second tab start with "att", such as attvrijetekst1.
const column = /^(att)?vrije[a-z]*([1-5])$/i;

/** A name from TOPdesk, on one line and not too long. */
export const cleanName = name => Array.from(String(name).replace(/[\p{C}\s]+/gu, " ").trim()).slice(0, maxNameLength).join("");

/** The names in TOPdesk's answer for one kind of field, by `<tab>.<number>`, or undefined when it's not the answer we know. */
function namesIn(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return undefined;
  const entries = Object.entries(data).flatMap(([key, value]) => {
    const [, second, number] = column.exec(key) ?? [];
    return number && typeof value === "string" ? [[(second ? 2 : 1) + "." + number, cleanName(value)]] : [];
  });
  return entries.length || !Object.keys(data).length ? Object.fromEntries(entries) : undefined;
}

/**
 * Every optional field of a type of record as `{ field, tab, kind, number, name, plain, label, used }`. `name` is the one
 * from TOPdesk or null, `plain` says where the field is, and `label` is what people see: the name, with `plain` behind it
 * when another field has the same one, or else `plain`. `used` is false when TOPdesk named others of this record but not this one, and
 * null when that's unknown.
 */
function described(type, kinds = {}) {
  const { groups, tabs } = recordFields[type];
  const fields = tabs.flatMap(({ field, kinds: has }) => has.flatMap(({ kind }) => [1, 2, 3, 4, 5].map(number => {
    const tab = Number(field.at(-1));
    return { field: field + "." + kind + number, tab, kind, number, name: kinds[kind]?.[tab + "." + number] || null };
  })));
  const count = new Map();
  for (const label of [...groups.flatMap(group => group.fields.map(({ field }) => fieldLabel(field))), ...fields.map(({ name }) => name ?? "")]) {
    count.set(label.toLowerCase(), (count.get(label.toLowerCase()) ?? 0) + 1);
  }
  // An empty answer for everything can also mean that TOPdesk doesn't know the table.
  const anyNamed = fields.some(({ name }) => name);
  return fields.map(field => {
    const plain = fieldLabel(field.field);
    const same = field.name && count.get(field.name.toLowerCase()) > 1;
    return {
      ...field, plain, used: field.name ? true : anyNamed && kinds[field.kind] ? false : null,
      label: !field.name ? plain : field.name + (same ? " (" + plain[0].toLowerCase() + plain.slice(1) + ")" : "")
    };
  });
}

/**
 * The names that a TOPdesk's administrators gave its optional fields. They're kept per environment and type of record,
 * and asked for again in the background after a day, or when an admin changes the sign-in methods. `store` and
 * `sessions` are the organisation's own.
 */
export class FieldNames {
  #asking = new Map();

  constructor(ctx, store, sessions) {
    this.ctx = ctx;
    this.store = store;
    this.sessions = sessions;
  }

  /**
   * The optional fields of a type of record, see `described`. Only waits for TOPdesk when there are no names to show
   * yet, and has plain names when TOPdesk doesn't give any. A user-delegated method is used as the admin `userId`.
   */
  async fieldNames(host, type, userId) {
    if (!Object.hasOwn(tables, type)) return [];
    const [{ methods, version }, saved] = await Promise.all([methodsAt(this.store, host), this.#saved(host, type)]);
    const same = saved?.version === version;
    if (same && saved.at + (saved.failed ? retryMs : freshMs) > Date.now()) return described(type, saved.kinds);
    const key = [host, type, userId].join(" ");
    if (!this.#asking.has(key)) {
      this.#asking.set(key, this.#ask(host, type, { methods, version, saved, userId })
        .catch(error => {
          console.error(new Fault("Reading field names failed", { cause: error }));
          return saved?.kinds;
        }).finally(() => this.#asking.delete(key)));
    }
    const asking = this.#asking.get(key);
    const named = Object.values(saved?.kinds ?? {}).some(names => Object.keys(names).length);
    if (!same && !named) return described(type, await asking);
    this.ctx.waitUntil(asking);
    return described(type, saved.kinds);
  }

  /** Technical field names as the audit log has them: behind the names people know them by, from what's saved. */
  async loggedFields(host, type, fields) {
    const known = type === "asset" ? (await this.ctx.storage.get(modulesKey(host)))?.assetFields.map(({ field, label }) => ({ field, name: label })) ?? []
      : Object.hasOwn(tables, type) ? described(type, (await this.#saved(host, type))?.kinds) : [];
    const names = new Map(known.map(({ field, name }) => [field, name]));
    return fields.map(field => {
      const name = names.get(field) ?? field;
      // Of two asset fields with one name, the name has it already.
      return name === field || name.endsWith(" (" + field + ")") ? name : name + " (" + field + ")";
    });
  }

  async #saved(host, type) {
    return (await this.ctx.storage.get(fieldNamesKey(host)))?.[type];
  }

  async #ask(host, type, { methods, version, saved, userId }) {
    const reader = await environmentReader(this.store, this.sessions, methods, userId);
    const request = kind => ({ operation: "GET /tas/api/optionalfields/{table}/fields/{type}", path: { table: tables[type], type: askedKinds[kind] } });
    // Nothing is saved, so that it works as soon as somebody adds a personal API token.
    if (!reader.canAsk(request("text"))) return saved?.kinds;
    const signal = AbortSignal.timeout(patienceMs);
    const asked = Object.keys(askedKinds);
    const answers = await Promise.all(asked.map(kind => reader.ask(request(kind), signal)));
    const kinds = Object.fromEntries(asked.map((kind, index) => [kind, answers[index] ? namesIn(answers[index].data) : saved?.kinds[kind]])
      .filter(([, names]) => names));
    await this.ctx.storage.transaction(async storage => {
      const [closed, methodsLeft, all = {}] = await Promise.all([storage.get(closedKey), storage.list({ prefix: "env:" }), storage.get(fieldNamesKey(host))]);
      if (closed || ![...methodsLeft.values()].some(({ url }) => new URL(url).host === host)) return;
      await storage.put(fieldNamesKey(host), { ...all, [type]: { at: Date.now(), version, failed: !answers.every(Boolean), kinds } });
    });
    return kinds;
  }
}
