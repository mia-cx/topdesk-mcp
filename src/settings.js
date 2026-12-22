import { lookup, requestFields, schemaFields } from "./catalog.js";
import { Fault } from "./fault.js";
import { RecordTurns } from "./record-turns.js";
import { changedRecords, namesInBody, pathRecord, recordTypes, routeById, writes } from "./setting-routes.js";

/** A custom field's kind, by the name TOPdesk gives its fields: `boolean1`, `memo3` and so on. */
export const kinds = ["boolean", "number", "text", "memo", "date", "searchlist"];

/** The name a write's body has for the tab a setting is on. */
const tabName = ({ tabs }, { tab }) => Object.keys(tabs).find(name => name.endsWith(String(tab)));
const fieldName = ({ kind, number }) => kind + number;
/**
 * What TOPdesk's schema says about the setting's field in this write. Undefined if it can't carry it, or for an
 * asset. Some schemas only have the first field of each kind, as one of five.
 */
const fieldSchema = (write, setting) => write.tabs?.[tabName(write, setting)]?.[setting.kind + 1];
const carries = (write, setting) => write.type === setting.type && (write.type === "asset" || Boolean(fieldSchema(write, setting)));

/** Whether a choice can be made by name, next to by ID. */
function byName(write, setting) {
  const schema = fieldSchema(write, setting);
  // A change takes the ID or the name as one text.
  return Boolean(schema) && (schema.type === "string" || Object.hasOwn(schemaFields(write.family, schema), "name"));
}

const text = { type: "string", minLength: 1 };
const objectWith = key => ({ type: "object", properties: { [key]: text }, required: [key], additionalProperties: false });

/** Per kind: the value's JSON schema, how a message names it, and whether a value is one. */
const values = {
  boolean: { schema: () => ({ type: "boolean" }), words: () => "true or false", valid: value => typeof value === "boolean" },
  number: {
    schema: (write, setting) => ({ type: fieldSchema(write, setting)?.type === "integer" ? "integer" : "number" }),
    words: (write, setting) => fieldSchema(write, setting)?.type === "integer" ? "a whole number" : "a number",
    valid: (value, write, setting) => fieldSchema(write, setting)?.type === "integer" ? Number.isInteger(value) : Number.isFinite(value)
  },
  text: { schema: () => ({ type: "string" }), words: () => "text", valid: value => typeof value === "string" },
  memo: { schema: () => ({ type: "string" }), words: () => "text", valid: value => typeof value === "string" },
  date: {
    schema: () => ({ type: "string", format: "date-time" }), words: () => "an ISO 8601 date and time",
    valid: value => typeof value === "string" && /^\d{4}-\d\d-\d\d/.test(value) && !Number.isNaN(Date.parse(value))
  },
  searchlist: {
    schema: (write, setting) => byName(write, setting) ? { anyOf: [objectWith("id"), objectWith("name")] } : objectWith("id"),
    words: (write, setting) => byName(write, setting) ? "{id} or {name}" : "{id}",
    valid(value, write, setting) {
      const [key, ...others] = Object.keys(value && typeof value === "object" ? value : {});
      return !others.length && (key === "id" || (key === "name" && byName(write, setting))) && typeof value[key] === "string" && value[key] !== "";
    }
  }
};

/** The value as this write sends it. Null empties the field. */
function sent(write, setting, value) {
  if (value === null) return null;
  const isAsset = write.type === "asset";
  // TOPdesk's examples for assets are all texts, the one of a number too.
  if (setting.kind === "number" && isAsset) return String(value);
  const asText = isAsset || fieldSchema(write, setting)?.type === "string";
  return setting.kind === "searchlist" && asText ? value.id ?? value.name : value;
}

/**
 * Splits off what makes a change depend on the version of the record that the client has: an asset's `@etag`
 * or an If-Match header. The first request has to carry it, because that one already gives the record a new version.
 */
function splitVersion({ body, headers, ...change }) {
  const isMatch = ([name]) => name.toLowerCase() === "if-match";
  const given = Object.entries(headers ?? {});
  const hasTag = Boolean(body) && !Array.isArray(body) && Object.hasOwn(body, "@etag");
  const { "@etag": tag, ...rest } = hasTag ? body : {};
  return {
    version: { body: hasTag ? { "@etag": tag } : {}, headers: Object.fromEntries(given.filter(isMatch)) },
    change: { ...change, body: hasTag ? rest : body, ...(headers && { headers: Object.fromEntries(given.filter(entry => !isMatch(entry))) }) }
  };
}

/** `body` with each `[setting, value]` in its field. */
function withValues(write, body, chosen) {
  if (!chosen.length) return body;
  const entries = chosen.map(([setting, value]) => [setting, sent(write, setting, value)]);
  if (write.patch) {
    const steps = entries.map(([setting, value]) => {
      const path = "/" + tabName(write, setting) + "/" + fieldName(setting);
      return value === null ? { op: "remove", path } : { op: "replace", path, value };
    });
    // TOPdesk doesn't say which of two steps for one field wins, so there's only one.
    const others = (body ?? []).filter(step => step?.op === "test" || !steps.some(({ path }) => step?.path === path));
    return [...others, ...steps];
  }
  const result = { ...body };
  for (const [setting, value] of entries) {
    if (write.type === "asset") result[setting.field] = value;
    else result[tabName(write, setting)] = { ...result[tabName(write, setting)], [fieldName(setting)]: value };
  }
  return result;
}

/** Whether the fields in a body can be told. Another media type could hide them. */
const isJson = (body, contentType) => (body === undefined || Boolean(body && typeof body === "object")) &&
  (contentType === undefined || /^[^;]*[/+]json\s*(;|$)/i.test(contentType));

/** The steps of a JSON Patch that change something. A test only compares. */
const patchChanges = body => (Array.isArray(body) ? body : []).filter(step => step?.op !== "test");

/** The names of the top-level fields that a body changes. */
const changedFields = (write, body) => write.patch
  ? patchChanges(body).map(change => String(change?.path).split("/")[1])
  : Object.keys(body && typeof body === "object" ? body : {});

/** Whether the body itself has the setting's field too. A test in a JSON Patch counts, because it would see the setting's value. */
function usesField(write, body, setting) {
  if (write.type === "asset") return Object.hasOwn(body ?? {}, setting.field);
  const tab = tabName(write, setting);
  if (!write.patch) return Object.hasOwn(body?.[tab] ?? {}, fieldName(setting));
  return Array.isArray(body) && body.some(change => ["/" + tab, "/" + tab + "/" + fieldName(setting)].includes(change?.path));
}

/** The setting's value in a record that TOPdesk returned: null when empty, undefined when the record doesn't show the field. */
function current(data, setting) {
  if (setting.type !== "asset") return data?.[tabName(writes.get(routeById[setting.type].update), setting)]?.[fieldName(setting)];
  const value = data?.data?.[setting.field];
  return value === undefined && Object.hasOwn(data?.fields ?? {}, setting.field) ? null : value;
}

/** A choice as TOPdesk returns it, `{ id, name }`, or for some asset fields as an ID or in a list. */
const choice = value => [value].flat().map(entry => typeof entry === "string" ? { id: entry } : entry)[0] ?? null;

/** Whether a yes or no field is on. Asset Management may give it as text, as its examples do for numbers. */
const isTicked = value => Boolean(value) && value !== "false";

/** Whether a field that holds `now` already has the value. */
function holds({ kind }, now, value) {
  if (kind === "boolean") return isTicked(now) === value;
  if (kind === "text" || kind === "memo") return (now ?? "") === value;
  if (now === null) return false;
  if (kind === "number") return Number(now) === value;
  if (kind === "date") return Date.parse(now) === Date.parse(value);
  const { id, name } = choice(now) ?? {};
  return value.id ? id?.toLowerCase() === value.id.toLowerCase() : name === value.name;
}

/** What to write to give a field back what it held. */
function original({ kind }, now) {
  if (kind === "boolean") return now ?? false;
  if (kind !== "searchlist") return now;
  const id = choice(now)?.id;
  return id ? { id } : null;
}

const listed = words => words.length < 2 ? words.join() : words.slice(0, -1).join(", ") + " or " + words.at(-1);
const names = chosen => chosen.map(([{ name }]) => name).join(", ");
const joined = (...sentences) => sentences.filter(Boolean).join(" ");

/** An error for the client. `outcome` says in the audit log why nothing was sent, see `audited`. */
const refusal = (outcome, message, cause) => Object.assign(new Error(message, { cause }), { outcome });

/** When agents have to choose, as a sentence for them. */
const requirement = ({ choose, fields }) =>
  choose === "always" ? "Required." : choose === "fields" ? "Required when the body includes " + listed(fields) + "." : "";

/**
 * The custom settings of one environment, for one MCP request. `defined` are the ones its admins made, see
 * `SettingsStore`. Most are parameters for agents. A setting that blocks isn't: while its field is ticked,
 * agents can't change the record at all. Nor is one that fills in: it adds its own value to every change that
 * can carry it, without a word to the agent.
 *
 * A change with a value that TOPdesk only gets for the moment goes on when the client is gone, so that the
 * record gets its own value back. The hosted server keeps the request alive for it with `keepAlive`. Changes to
 * one record take `turns`, which that server shares between requests.
 */
export function customSettings(defined = [], { keepAlive = () => {}, turns = new RecordTurns() } = {}) {
  const parameters = defined.filter(({ behaviour }) => behaviour === "keep" || behaviour === "change");
  const fixed = defined.filter(({ behaviour }) => behaviour === "fill");
  const blocks = defined.filter(({ behaviour }) => behaviour === "block");
  const isTemporary = ({ behaviour }) => behaviour === "change";
  const of = (operation, some = parameters) => {
    const write = writes.get(operation);
    return write ? some.filter(setting => carries(write, setting)) : [];
  };
  const describe = (write, setting) =>
    setting.name + " (" + values[setting.kind].words(write, setting) + "): " + JSON.stringify(setting.description);

  /** The JSON schema of `settings` for this operation, or null if it has none. */
  function schema(operation) {
    const write = writes.get(operation);
    const here = of(operation);
    if (!here.length) return null;
    const required = here.filter(({ choose }) => choose === "always").map(({ name }) => name);
    return {
      type: "object",
      description: "Settings an admin added for " + recordTypes[write.type].label + ".",
      properties: Object.fromEntries(here.map(setting => [setting.name, {
        ...values[setting.kind].schema(write, setting),
        description: joined(setting.description, isTemporary(setting) && "Applies to this change only.", requirement(setting))
      }])),
      ...(required.length && { required }),
      additionalProperties: false
    };
  }

  /** `text(setting)` of each setting in `some` and what records it's for, if `allows(operation, family)` accepts a change of those. */
  function listing(some, allows, text) {
    const usable = new Set([...writes].filter(([operation, { family }]) => allows(operation, family)).map(([, { type }]) => type));
    return Object.entries(recordTypes).filter(([type]) => usable.has(type)).map(([type, { label }]) => {
      const found = some.filter(setting => setting.type === type).map(text);
      return found.length ? found.join(", ") + " for " + label : null;
    }).filter(Boolean).join("; ");
  }
  const summary = allows => listing(parameters, allows, ({ name }) => name);

  /** What the client hears about the settings at the start. Empty without any that it can meet. */
  function instructions(allows) {
    const usable = summary(allows);
    const blocking = listing(blocks, allows, ({ name, description }) => JSON.stringify(name) + " (" + description + ")");
    return joined(
      usable && "An admin added settings for changing records, which you pass as settings next to body: " + usable +
        ". Tools and search describe them. If one is required and missing, nothing is sent and the answer says what to choose.",
      blocking && "Agents can't change a record while one of these fields is ticked on it: " + blocking + "."
    );
  }

  /** Refuses settings that this operation doesn't have, wrong values, and changes that leave out a required one. */
  function check({ operation, body, contentType, settings: given }) {
    const refuse = message => { throw refusal("setting", message); };
    const write = writes.get(operation);
    const here = of(operation);
    if (write && (here.length || of(operation, fixed).length) && (!isJson(body, contentType) || (body !== undefined && Array.isArray(body) !== write.patch))) {
      refuse("Pass the body as " + (write.patch ? "a JSON Patch array" : "a JSON object") + ", because this environment has settings for it.");
    }
    if (!here.length) {
      if (given !== undefined) refuse(operation + " has no settings." + (parameters.length ? " There are settings for " + summary(() => true) + "." : ""));
      return;
    }
    const available = "The settings here are: " + here.map(setting => describe(write, setting)).join("; ") + ".";
    if (given !== undefined && (!given || typeof given !== "object" || Array.isArray(given))) refuse("Pass settings as an object. " + available);
    for (const [name, value] of Object.entries(given ?? {})) {
      const setting = here.find(setting => setting.name === name);
      if (!setting) refuse("There's no setting " + JSON.stringify(name) + " for " + operation + ". " + available);
      if (!values[setting.kind].valid(value, write, setting)) {
        refuse("The setting " + name + " has to be " + values[setting.kind].words(write, setting) + ". " + available);
      }
      if (usesField(write, body, setting)) {
        refuse("The body already has the field of the setting " + name + ". Leave it out of the body or out of settings.");
      }
    }
    const changed = changedFields(write, body);
    const missing = here.filter(({ name, choose, fields }) => !Object.hasOwn(given ?? {}, name) &&
      (choose === "always" || (choose === "fields" && fields.some(field => changed.includes(field)))));
    if (missing.length) {
      refuse("Nothing was changed yet. Choose a value in settings first for " + missing.map(setting => describe(write, setting)).join("; ") + ".");
    }
  }

  /** Runs `work` after the earlier changes to any of the same records, see `RecordTurns`. */
  async function inTurn(records, work) {
    const id = await turns.takeTurn(records.map(({ type, value }) => ({ type, value: String(value) })));
    try {
      return await work();
    } finally {
      // The change is done, so its answer counts. The turn also ends by itself.
      await Promise.resolve(turns.endTurn(id)).catch(error => console.error(new Fault("Ending a turn failed", { cause: error })));
    }
  }

  /** Wraps the outermost `call`, so that a change that has something to put back also gets to finish and be logged. */
  const finishing = call => (args, signal) => {
    const result = call(args, signal);
    if (of(args.operation).some(isTemporary)) keepAlive(result.catch(() => {}));
    return result;
  };

  /**
   * Wraps one identity's `call`, so that every request of a change runs as that identity, with its `access`. A
   * value to keep goes into the change itself. A temporary one is written before the change and put back after
   * it, each in a request of its own, because TOPdesk's events look at the stored record.
   */
  function apply(call, access) {
    const readOf = ({ route, value }) => ({ operation: route.read, path: { [route.param]: value } });
    const updateOf = ({ route, value }, chosen) => ({
      operation: route.update, path: { [route.param]: value }, body: withValues(writes.get(route.update), undefined, chosen)
    });

    /** Returns the record if no setting blocks changes to it. When that can't be told, it counts as blocked. */
    async function unblocked(record, signal) {
      const here = blocks.filter(({ type }) => type === record.type);
      const which = recordTypes[record.type].label + " " + JSON.stringify(record.value);
      const unknown = (reason, cause) => refusal("blocked", "Nothing was changed, because it couldn't be checked whether agents may change this record (" +
        which + "). " + reason, cause);
      const stored = await call(readOf(record), signal, { fresh: true }).catch(error => {
        signal?.throwIfAborted();
        throw unknown("Changing it also needs permission to read it. " + error.message, error);
      });
      if (!stored.ok) throw unknown("TOPdesk answered HTTP " + stored.status + " when it was read. Changing it also needs permission to read it.");
      for (const setting of here) {
        const ticked = current(stored.data, setting);
        if (ticked === undefined) throw unknown("It doesn't show the field of " + JSON.stringify(setting.name) + ". An admin can check that setting in the TOPdesk MCP dashboard.");
        if (isTicked(ticked)) {
          throw refusal("blocked", JSON.stringify(setting.name) + " is ticked on this record (" + which + "), so agents can't change it: " +
            JSON.stringify(setting.description) + ". Only a person can, in TOPdesk itself. Tell the user that, and don't try another way.");
        }
      }
      return stored;
    }

    /** Gives a record its own values back, and returns what to tell the client if that fails. */
    async function putBack(record, before) {
      const problem = await call(updateOf(record, before), undefined, { certain: true })
        .then(({ ok, status }) => ok ? null : "TOPdesk answered HTTP " + status + ".", error => error.message);
      return problem && names(before) + " couldn't be put back, so it's still set on this record. " + problem +
        " Tell the user, because somebody has to correct it in TOPdesk.";
    }
    const finished = (result, problem) => problem ? {
      ...result, stillSet: true,
      note: joined(result.note, result.ok && "The change itself succeeded, so don't repeat it.", problem)
    } : result;

    async function preview(main, record, temporary, signal) {
      const result = await call(main, signal);
      if (!temporary.length) return result;
      const step = async args => (await call({ ...args, dryRun: true }, signal, { fresh: true })).preview;
      const before = record ? [await step(readOf(record)), await step(updateOf(record, temporary))] : [];
      const created = { route: routeById[temporary[0][0].type], value: "ID_FROM_THE_ANSWER" };
      return { ...result, preview: { ...result.preview, before, after: [await step(updateOf(record ?? created, temporary))] } };
    }

    async function create(main, type, temporary, signal) {
      const before = temporary.filter(([setting, value]) => !holds(setting, null, value)).map(([setting]) => [setting, original(setting, null)]);
      if (!before.length) return call(main, signal);
      // Without the answer there's no ID to put the value back with, so it isn't cut off.
      const result = await call(main);
      if (!result.ok) return result;
      const { data } = result;
      const ids = (data?.results ?? [data]).map(record => record?.id ?? record?.data?.unid ?? record?.data?.id);
      const problems = await Promise.all(ids.map(value => value ? putBack({ route: routeById[type], value }, before)
        : names(before) + " is still set on the new record, because TOPdesk didn't say which one it is. Tell the user."));
      return finished(result, problems.find(Boolean));
    }

    /** Changes one record with temporary values. `stored` is the record as it was read just now, if it was. */
    async function changeAround(main, record, temporary, stored, signal) {
      stored ??= await call(readOf(record), signal, { fresh: true }).catch(error => {
        throw new Error("Nothing was changed, because the current value of " + names(temporary) + " couldn't be read. " + error.message, { cause: error });
      });
      if (!stored.ok) {
        return { ...stored, note: joined("Nothing was changed, because the current value of " + names(temporary) + " couldn't be read.", stored.note) };
      }
      const now = temporary.map(([setting, value]) => [setting, value, current(stored.data, setting)]);
      const unknown = now.filter(([, , held]) => held === undefined);
      if (unknown.length) {
        throw new Error("Nothing was changed, because this record doesn't show the field of " + names(unknown) + ". An admin can check that setting in the TOPdesk MCP dashboard.");
      }
      // A field that has the value already was set on purpose, so it also stays that way.
      const differing = now.filter(([setting, value, held]) => !holds(setting, held, value));
      if (!differing.length) return call(main, signal);
      const before = differing.map(([setting, , held]) => [setting, original(setting, held)]);
      signal?.throwIfAborted();
      // From here on nothing is cut off, because a request that was may still have changed the record.
      const failed = "The change wasn't sent, because " + names(before) + " couldn't be set first.";
      const { version, change } = splitVersion(main);
      const first = updateOf(record, differing);
      const versioned = Array.isArray(first.body) ? first : { ...first, body: { ...first.body, ...version.body } };
      const set = await call({ ...versioned, headers: version.headers }).catch(async error => {
        throw new Error(joined(failed, error.message, await putBack(record, before)), { cause: error });
      });
      if (!set.ok) {
        return finished({ ...set, note: joined(failed, set.note) }, set.status >= 500 ? await putBack(record, before) : null);
      }
      let result;
      try {
        signal?.throwIfAborted();
        result = await call(change);
      } catch (error) {
        const problem = await putBack(record, before);
        throw problem ? new Error(joined(error.message, problem), { cause: error }) : error;
      }
      return finished(result, await putBack(record, before));
    }

    async function applied(args, signal) {
      const { settings: given, ...change } = args;
      const { operation } = change;
      const here = of(operation);
      const filled = of(operation, fixed).map(setting => [setting, setting.value]);
      const records = changedRecords(change);
      const guarded = records.filter(({ type }) => blocks.some(block => block.type === type));
      const guards = guarded.length > 0 || (blocks.length > 0 && namesInBody(operation));
      if (!defined.length || (!here.length && !filled.length && !guards && given === undefined)) return call(args, signal);
      // Outside the scopes nothing may be sent, so the client's refusal comes first.
      if (!change.dryRun && !access.allows(operation, lookup(operation, change.family).family)) return call(change, signal);
      if (guards && namesInBody(operation) && !isJson(change.body, change.contentType)) {
        throw refusal("blocked", "Pass the body as JSON, because it has to be checked whether agents may change the records in it.");
      }
      const work = async () => {
        signal?.throwIfAborted();
        const stored = new Map(await Promise.all(guarded.map(async record => [record, await unblocked(record, signal)])));
        check(args);
        const chosen = here.filter(({ name }) => Object.hasOwn(given ?? {}, name)).map(setting => [setting, given[setting.name]]);
        const temporary = chosen.filter(([setting]) => isTemporary(setting));
        const named = pathRecord(operation);
        const record = named && records.find(({ type, param }) => type === named.type && param === named.param);
        // Without its ID in the path the client refuses it.
        if (named && !record) return call(change, signal);
        // TOPdesk doesn't say whether a PUT empties what it leaves out, so that one repeats the temporary values.
        const inBody = [...(record && !operation.startsWith("PUT ") ? chosen.filter(([setting]) => !isTemporary(setting)) : chosen), ...filled];
        const main = inBody.length ? { ...change, body: withValues(writes.get(operation), change.body, inBody) } : change;
        if (change.dryRun) return preview(main, record, temporary, signal);
        if (!temporary.length) return call(main, signal);
        return record ? changeAround(main, record, temporary, stored.get(record), signal) : create(main, temporary[0][0].type, temporary, signal);
      };
      return records.length && (guards || here.some(isTemporary)) ? inTurn(records, work) : work();
    }
    return call.recall ? Object.assign(applied, { recall: call.recall }) : applied;
  }

  return { schema, summary, instructions, finishing, apply };
}

const writesOf = type => [...writes.values()].filter(write => write.type === type);

/** The record types an admin can choose from, with the kinds of fields each can have, and whether a choice can go `byName`. */
export const settingTypes = Object.entries(recordTypes).map(([type, { label }]) => {
  const own = writesOf(type);
  const choices = { type, tab: 1, kind: "searchlist" };
  return {
    type, label, kinds: kinds.filter(kind => own.some(write => carries(write, { type, tab: 1, kind }))),
    byName: own.filter(write => carries(write, choices)).every(write => byName(write, choices))
  };
});

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The value of a setting that fills in, from what an admin typed, or undefined if the setting's records can't take it. */
export function fixedValue(setting, typed) {
  if (!typed) return undefined;
  const value = {
    boolean: () => typed === "true" ? true : typed === "false" ? false : undefined,
    number: () => Number(typed),
    // Noon, so that it's the same day in every European and American time zone.
    date: () => typed + "T12:00:00Z",
    searchlist: () => uuid.test(typed) ? { id: typed } : { name: typed }
  }[setting.kind]?.() ?? (setting.kind === "text" ? typed : undefined);
  const usable = writesOf(setting.type).filter(write => carries(write, setting));
  return usable.every(write => values[setting.kind].valid(value, write, setting)) ? value : undefined;
}

/** The names a body for this record type can have at its top level, or null when TOPdesk doesn't list them all. */
export function knownFields(type) {
  const own = [...writes].filter(([, write]) => write.type === type);
  if (type === "asset" || own.some(([, { patch }]) => patch)) return null;
  return [...new Set(own.flatMap(([operation]) => Object.keys(requestFields(lookup(operation)))))];
}
