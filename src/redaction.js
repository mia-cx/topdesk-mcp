import { RE2JS } from "re2js";
import { lookup, operations } from "./catalog.js";
import { readable } from "./knowledge-text.js";
import { answersWith, isField, isPersonal, idOrLink, typeOf } from "./record-fields.js";
import { defaultCountries, isCountry } from "./countries.js";
import { codeLengths, finderOf, textKinds, uuid } from "./redaction-texts.js";
import { capitalised, nameFinders, wordFinder } from "./words-in-text.js";
import { answerFinder, hasLines, namesInForms, needsLines } from "./forms-in-text.js";
import { isRead } from "./scopes.js";

/** What an agent sees in place of hidden data. */
export const marker = "[redacted]";

// TOPdesk's APIs don't write a name the same everywhere: phoneNumber, phone_number.
const plain = name => name.toLowerCase().replaceAll("_", "");
const parts = field => field.split(".").map(plain);

/** Where the text of one field is under another name, by the end of the path. */
const elsewhere = [
  { path: /\/(requests|progresstrail)(\/|$)/, field: "request", names: ["memotext", "plaintext"] },
  { path: /\/(actions|progresstrail)(\/|$)/, field: "action", names: ["memotext", "plaintext"] },
  { path: /\/actions(\/|$)/, field: "actions", names: ["memotext", "plaintext"] },
  { path: /\/progresstrail(\/|$)/, field: "progresstrail", names: ["memotext", "plaintext"] }
];
// An asset's history names the field that changed, with its old and new value, so with any hidden field those go.
const history = { path: /\/history\//, names: ["field", "summary"] };

// Where a record starts, for a field that only counts in the record itself.
const root = "^";
const recordNumber = [root, "number"];
// What TOPdesk puts around the records of a list.
const wrappers = new Set(["results", "item", "dataset"]);

/** Every way that a hidden field can end the path to a value in an answer to this operation. */
function endings(field, operation) {
  const path = parts(field);
  // The ID of a ticket isn't that of its operator, which has a field of its own. In reports and searches it can be anywhere.
  if (path.length === 1 && idOrLink.test(field) && typeOf(operation)) return [[root, ...path]];
  const last = path.at(-1);
  const names = elsewhere.filter(other => other.field === last && other.path.test(operation)).flatMap(({ names }) => names);
  // The same text, with and without its formatting.
  if (last === "memotext") names.push("plaintext");
  if (last === "plaintext") names.push("memotext");
  if (history.path.test(operation)) names.push(...history.names);
  return [path, ...names.map(name => [name])];
}

const maxPatternLength = 500;
const maxPatterns = 20;

const minWordLength = 2;
const maxWordLength = 100;
const maxWords = 200;
const maxQuestions = 50;

/** What's wrong with the kinds of text, words and patterns to hide, for the admin, or null. */
export function textProblem({ texts, countries = defaultCountries, words = [], questions = [], patterns, codeLength = codeLengths.default }) {
  if (!countries.every(isCountry)) return "Choose countries from the list.";
  if (texts.some(kind => !Object.hasOwn(textKinds, kind))) return "Choose what to hide.";
  if (!Number.isInteger(codeLength) || codeLength < codeLengths.min || codeLength > codeLengths.max) {
    return "Enter a length from " + codeLengths.min + " to " + codeLengths.max + " characters for keys and other long codes.";
  }
  if (words.length > maxWords) return "Enter up to " + maxWords + " words.";
  const word = words.find(word => word.length < minWordLength || word.length > maxWordLength || !/[\p{L}\p{N}]/u.test(word));
  if (word) return "Enter words of " + minWordLength + " to " + maxWordLength + " characters, with a letter or digit in them, instead of " + word + ".";
  if (questions.length > maxQuestions) return "Enter up to " + maxQuestions + " questions.";
  const question = questions.find(text => text.length < minWordLength || text.length > maxWordLength || !/\p{L}/u.test(text));
  if (question) return "Enter questions of " + minWordLength + " to " + maxWordLength + " characters, with a letter in them, instead of " + question + ".";
  if (patterns.length > maxPatterns) return "Enter up to " + maxPatterns + " patterns.";
  for (const pattern of patterns) {
    if (pattern.length > maxPatternLength) return "Enter patterns of up to " + maxPatternLength + " characters.";
    try {
      if (RE2JS.compile(pattern).matcher("").find()) return pattern + " also matches nothing at all, so it would match everywhere.";
    } catch (error) {
      return pattern + " isn't a pattern that works here: " + error.message.replace(/^error parsing regexp: /, "") + ".";
    }
  }
  return null;
}

/** What's wrong with the fields to hide in a type of record, for the admin, or null. */
export function fieldProblem(type, fields) {
  const unknown = fields.filter(field => !isField(type, field));
  return unknown.length ? "There's no field " + unknown.join(" or ") + " to hide here." : null;
}

// The value of a date field. Agents plan with those, so only rules for a field hide them.
const timestamp = /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})?$/;
const wholeId = new RegExp("^" + uuid + "$", "i");

// Values that agents pass back to TOPdesk, such as the start of the next page. They can look like a key.
const technical = /^(next|prev|previous|first|last|self|href|rel|.*(id|ids|url|uri|link|links|cursor|pagetoken|etag|path))$/;

/**
 * The operation that reads the record an answer belongs to, with its arguments, or null when the answer is about
 * the record itself. A ticket's requests and actions come without the caller, whose name can be in their text.
 */
function recordOf({ operation, path }) {
  const [, start, name] = /^(GET \/.+?)\{(\w+)\}\/./.exec(operation) ?? [];
  if (!name) return null;
  const found = operations.find(other => (other.startsWith(start) || other.startsWith(start + "id/")) && /^(id\/)?\{\w+\}$/.test(other.slice(start.length)));
  return found ? { operation: found, path: { [/\{(\w+)\}$/.exec(found)[1]]: path?.[name] } } : null;
}

// The text of a ticket, which has the answers when somebody made it with a form.
const formField = "request";
const minValueLength = 3;
const maxValueLength = 200;

/** The query parameter with which an operation's answers can be limited to some fields, if it has one. */
const fieldsParameter = ({ operation, family }) => lookup(operation, family).parameters?.find(({ name, in: place }) => place === "query" && /^\$?fields$/.test(name))?.name;

/** What a field is called in a request. Knowledge items have their texts deeper in the answer, and incidents only list whole parts. */
const requestName = (operation, field) => typeOf(operation) === "knowledgeItem" ? field.replace(/^translation\.(content\.)?/, "") :
  typeOf(operation) === "incident" ? field.split(".")[0] : field;

/**
 * Adds these fields to a request that asks for only some, because without them it isn't clear what to hide in the
 * rest. Returns the `args` to use, and what was `added` and has to go from the answer again.
 */
function withFields(fields, args) {
  const parameter = fields.length && fieldsParameter(args);
  const asked = parameter && args.query?.[parameter];
  if (!asked?.length) return { args, added: [] };
  const names = String(asked).split(",").map(name => name.trim());
  if (names.some(name => /^(all|\*)$/i.test(name))) return { args, added: [] };
  const missing = fields.filter(field => answersWith(args.operation, field) &&
    !names.some(name => [field, requestName(args.operation, field)].some(own => own === name || own.startsWith(name + "."))));
  const added = missing.filter(field => !names.some(name => name.split(".")[0] === requestName(args.operation, field).split(".")[0]))
    .map(field => typeOf(args.operation) === "knowledgeItem" ? field : field.split(".")[0]);
  if (!missing.length) return { args, added };
  const query = { ...args.query, [parameter]: [...new Set([...names, ...missing.map(field => requestName(args.operation, field))])].join(",") };
  return { args: { ...args, query }, added };
}

/** What TOPdesk calls the list in an answer with one, or undefined when the answer is the list, or has none. */
const listName = data => Array.isArray(data) ? undefined : ["results", "item", "dataSet"].find(name => Array.isArray(data?.[name]));
/** The records in an answer with a list of them, or null when it's something else. */
const listed = data => Array.isArray(data) ? data : data?.[listName(data)] ?? null;

/** Takes these fields out of the records in an answer. */
function leaveOut(data, fields) {
  if (!fields.length || !data) return data;
  const tidy = record => {
    if (!record || typeof record !== "object") return record;
    const copy = { ...record };
    for (const field of fields) {
      const [top, ...rest] = field.split(".");
      const left = rest.length && copy[top] && typeof copy[top] === "object" ? leaveOut(copy[top], [rest.join(".")]) : undefined;
      if (left && Object.keys(left).length) copy[top] = left;
      else delete copy[top];
    }
    return copy;
  };
  const records = listed(data);
  if (!records) return tidy(data);
  const tidied = records.map(tidy);
  if (data === records) return tidied;
  // Assets come with a description of each column.
  const columns = Array.isArray(data.columns) && { columns: data.columns.filter(({ fieldName }) => !fields.includes(fieldName)) };
  return { ...data, ...columns, [listName(data)]: tidied };
}

/**
 * The request for only these fields of the records in an answer, when it came without them, or null. Some of
 * TOPdesk's lists leave out fields by themselves.
 */
function requestFor(fields, { query, ...args }, data) {
  const parameter = fieldsParameter(args);
  if (!parameter || !data || typeof data !== "object") return null;
  const missing = fields.filter(field => answersWith(args.operation, field) && !contains(data, parts(field)));
  return missing.length ? { ...args, query: { ...query, [parameter]: [...new Set(["id", ...missing.map(field => requestName(args.operation, field))])].join(",") } } : null;
}

/** Whether every record of a list is in another one too. The list can have changed in between. */
function covers(source, data) {
  const ids = new Set((listed(source) ?? []).map(record => record?.id));
  return !listed(data)?.some(record => record?.id && !ids.has(record.id));
}

/** Whether an answer has a value for the field at this path, which can also be null, in one of its records. */
function contains(item, ending, path = []) {
  if (Array.isArray(item)) return !item.length || item.some(part => contains(part, ending, path));
  if (!item || typeof item !== "object") return false;
  return Object.entries(item).some(([name, part]) => {
    const here = [...path, plain(name)];
    if (!hides([ending], here)) return contains(part, ending, here) && !(Array.isArray(part) && !part.length);
    // With only its ID, it's still not clear what it's called.
    return !part || typeof part !== "object" || Object.keys(part).some(name => name === "name" || isPersonal(name, here.at(-1)));
  });
}

/** Whether a path ends in one of these. */
function hides(hidden, path) {
  const start = path.findIndex(name => !wrappers.has(name));
  const whole = [root, ...path.slice(start === -1 ? path.length - 1 : start)];
  return hidden.some(ending => ending.every((part, index) => whole[whole.length - ending.length + index] === part));
}

/** Finders for the values of hidden fields in other text: people by their names in any order, and the rest as it is. */
function valueFinders(values) {
  const names = values.filter(({ person }) => person).map(({ value }) => value);
  const others = values.map(({ value }) => value).filter(value => value.length >= minValueLength && /\p{L}{2}|\d{4}/u.test(value));
  return [...nameFinders(names), ...(others.length ? [wordFinder(others)] : [])];
}

/** The words of a GraphQL query, without what GraphQL skips between them. */
const graphql = body => (typeof body === "string" ? body : typeof body?.query === "string" ? body.query : JSON.stringify(body ?? ""))
  .replace(/#[^\n]*/g, " ").replaceAll(",", " ");

/**
 * What an environment's admins hide from agents, as `SettingsStore` keeps it: `fields` has the names of fields by
 * type of record, each the end of its path in an answer, and for the types in `everywhere` their values are hidden
 * in the rest of the answer too. `texts`, `words`, `questions` of forms and `patterns` say what to hide in any text, `countries`
 * whose numbers, dates and addresses to look for, and `codeLength` from how many characters something can be a key.
 * `apply` wraps an identity's `call`, outside the read cache and the custom settings, which need the real values.
 * TOPdesk still searches and filters on the real values, so agents can find records by what's hidden in them.
 * `cleaned` hides text that the server put together itself.
 */
export function redaction({ texts: kinds = [], words = [], questions = [], patterns = [], fields = {}, everywhere = [], countries = defaultCountries, codeLength = codeLengths.default } = {}) {
  const finders = kinds.map(kind => ({ kind, find: finderOf(kind, { countries, codeLength }) }));
  const codes = finders.filter(({ kind }) => kind === "code").map(({ find }) => find);
  const texts = [...finders.filter(({ kind }) => kind !== "code").map(({ find }) => find), ...(words.length ? [wordFinder(words)] : []), ...(questions.length ? [answerFinder(questions)] : []), ...patterns.map(pattern => {
    const compiled = RE2JS.compile(pattern);
    return function* (text) {
      for (const matcher = compiled.matcher(text); matcher.find();) yield [matcher.start(), matcher.end()];
    };
  })];
  const anyText = texts.length > 0 || codes.length > 0;
  const any = anyText || Object.values(fields).some(names => names.length);
  /** The fields to hide in an operation's answers. Reports and searches can have any type of record in them. */
  const here = operation => {
    const type = typeOf(operation);
    return type ? fields[type] ?? [] : Object.values(fields).flat();
  };

  /** The fields whose values are hidden in the rest of this operation's answers too. */
  const spread = operation => {
    const type = typeOf(operation);
    return (type ? [type] : Object.keys(fields)).filter(type => everywhere.includes(type)).flatMap(type => fields[type] ?? []);
  };
  /** The fields to look for in an answer, to know what else to hide in it: those of `spread`, and the text with the names from a form. */
  const sources = operation => [...new Set([
    ...spread(operation), ...(kinds.includes("name") && typeOf(operation) !== "asset" && answersWith(operation, formField) ? [formField] : [])
  ])];
  const spreadEndings = operation => spread(operation).flatMap(field => endings(field, operation));

  /**
   * Hides what the rules find in the text itself, or in how it reads: formatting can split up a number. All
   * of them look at the whole text, so that one doesn't leave a piece for another that it no longer recognises.
   */
  const cleaned = text => cleanedOf(text, [...texts, ...codes]);
  function cleanedOf(text, finders) {
    if (!finders.length || !text || timestamp.test(text) || wholeId.test(text)) return text;
    // Per character: 1 is hidden, and 2 is where something hidden starts.
    const hide = new Uint8Array(text.length);
    let found = false;
    const mark = (used, view, source = at => [at, at + 1]) => {
      for (const find of used) for (const [start, end] of find(view)) {
        let first = true;
        for (let at = start; at < end; at++) {
          const [from, to] = source(at);
          if (from === to) continue;
          // What starts inside something that's hidden already is part of that.
          if (first && !hide[from]) hide[from] = 2;
          for (let place = from; place < to; place++) hide[place] ||= 1;
          first = false;
          found = true;
        }
      }
    };
    // Some look at lines. HTML has its own, and in other text they're where somebody typed them.
    const [lines, others] = [finders.filter(needsLines), finders.filter(find => !needsLines(find))];
    const html = lines.length > 0 && hasLines.test(text);
    if (/[<&\t\u00a0\u2000-\u200a\u202f\u3000]|\p{Cf}|(?!-)\p{Pd}|\s\s/u.test(text)) {
      const { text: view, source } = readable(text);
      mark(html ? finders : others, view, source);
      if (lines.length && !html) {
        const { text: view, source } = readable(text, true);
        mark(lines, view, source);
      }
    }
    mark(html ? others : finders, text);
    if (!found) return text;
    let result = "";
    for (let at = 0; at < text.length;) {
      let end = at;
      let begins = false;
      while (end < text.length && !hide[end] === !hide[at]) begins = hide[end++] === 2 || begins;
      // The rest of something that formatting splits up goes without a marker of its own.
      result += !hide[at] ? text.slice(at, end) : begins ? marker : "";
      at = end;
    }
    return result;
  }

  function clean(value, hidden, values, path = []) {
    if (value === null || value === undefined || typeof value === "boolean") return value;
    // Agents need a record's number, and a part of it can be the same as some other value.
    const text = () => cleanedOf(String(value), [...texts, ...(hides([recordNumber], path) ? [] : values), ...(technical.test(path.at(-1) ?? "") ? [] : codes)]);
    if (typeof value === "string") return text();
    if (typeof value === "number") return text() === String(value) ? value : marker;
    if (Array.isArray(value)) return value.map(item => clean(item, hidden, values, path));
    return Object.fromEntries(Object.entries(value).map(([name, item]) => {
      const here = [...path, plain(name)];
      return [name, hides(hidden, here) && item !== null && item !== "" ? marker : clean(item, hidden, values, here)];
    }));
  }

  /**
   * The values of hidden fields, each `{ value, person }`. In a part of a record that's hidden as a whole those are
   * all of its own, the names of what it refers to, such as the caller's branch, and any contact details in it.
   * `depth` is how far in such a part this is, and 0 outside it.
   */
  function* valuesIn(item, hidden, path = [], depth = 0) {
    if (Array.isArray(item)) {
      for (const part of item) yield* valuesIn(part, hidden, path, depth);
    } else if (item && typeof item === "object") {
      for (const [name, part] of Object.entries(item)) {
        const here = [...path, plain(name)];
        const itself = hides(hidden, here);
        if (part && typeof part === "object") yield* valuesIn(part, hidden, here, itself ? 1 : depth && depth + 1);
        else if (["string", "number"].includes(typeof part) && String(part).length <= maxValueLength && !timestamp.test(part) && !wholeId.test(part) &&
          (itself || depth === 1 || (depth === 2 && name === "name") || (depth && isPersonal(name, path.at(-1))))) {
          yield { value: String(part).trim(), person: /name$/.test(here.at(-1)) && isPersonal(name, path.at(-1)) };
        }
      }
    }
  }

  /** The names that people gave in a form, anywhere in this data, as `valueFinders` takes them. */
  function* formNames(item) {
    if (typeof item === "string") {
      if (!/[\n\t:<]/.test(item)) return;
      for (const view of hasLines.test(item) ? [readable(item).text] : [item, readable(item, true).text]) for (const name of namesInForms(view)) yield { value: capitalised(name), person: true };
    } else if (item && typeof item === "object") for (const part of Object.values(item)) yield* formNames(part);
  }

  /**
   * Hides data in an answer. What can't be searched for it is left out. `record` has what else is known about it: the
   * one record that it all belongs to with `parent`, see `recordOf`, and otherwise the same records with other fields.
   */
  function redact(args, result, record, parent = false) {
    if (!result?.headers) return result;
    const hidden = here(args.operation).flatMap(field => endings(field, args.operation));
    const type = result.headers["content-type"]?.split(";")[0].trim().toLowerCase() ?? "";
    const headers = Object.fromEntries(Object.entries(result.headers).map(([name, value]) => [name, cleanedOf(value, texts)]));
    const without = note => ({ ...result, headers, data: null, note: [result.note, note].filter(Boolean).join(" ") });
    const { data } = result;
    if (typeof data === "string" && /xml|csv/.test(type)) {
      // It only describes the feed.
      if (args.operation.endsWith("/$metadata")) return result;
      if (hidden.length) return without("The answer isn't shown, because an admin hides some fields and they can only be found in JSON. Ask for JSON.");
    }
    if ((anyText || spread(args.operation).length) && typeof data?.base64 === "string") {
      return without("The file isn't shown, because an admin hides some kinds of text and a file can't be checked for them. The user can open it in TOPdesk.");
    }
    const copied = spreadEndings(args.operation);
    const cleanRecord = (item, about) => clean(item, hidden, valueFinders([
      ...(copied.length ? [...valuesIn(item, copied), ...valuesIn(about, copied)] : []), ...(kinds.includes("name") ? [...formNames(item), ...formNames(about)] : [])
    ]));
    // In a list each record has its own caller and form. The other fields of a list have nothing about one record.
    const records = parent ? null : listed(data);
    if (!records || !typeOf(args.operation)) return { ...result, headers, data: cleanRecord(data, record) };
    const about = new Map((listed(record) ?? []).map(other => [other?.id, other]));
    const cleaned = records.map(item => cleanRecord(item, about.get(item?.id) ?? record));
    return { ...result, headers, data: data === records ? cleaned : { ...clean(Object.fromEntries(Object.entries(data).filter(([, value]) => value !== records)), hidden, []), [listName(data)]: cleaned } };
  }

  /** Refuses requests that would return a hidden field under another name, or that would store the marker. */
  function check({ operation, family, body, query, path, settings }) {
    const detail = lookup(operation, family);
    if (!isRead(operation, detail.family) && JSON.stringify([body, settings])?.includes(marker)) {
      throw new Error("Nothing was changed, because the change contains " + marker + ". That stands for data an admin hides, and it would replace the real data. " +
        "Leave out the fields or text with it, or ask the user for the value.");
    }
    const names = new Set(here(operation).flatMap(parts));
    if (!names.size) return;
    const mentions = text => (String(text).match(/\w+/g) ?? []).some(word => names.has(plain(word)));
    const refuse = how => { throw new Error("An admin hides a field in this request, so " + how + " You can filter on it."); };
    if (detail.family === "knowledgebase-graphql" &&
        Array.from(graphql(body).matchAll(/\w+\s*:\s*(\w+)/g)).some(([, name]) => mentions(name))) refuse("it can't get another name.");
    if (detail.family !== "odata") return;
    if (path?.resource && mentions(String(path.resource).replace(/\([^)]*\)/g, ""))) refuse("it can't be requested by itself.");
    const calculations = Object.entries(query ?? {}).filter(([name]) => /^\$?(apply|compute)$/i.test(name)).flatMap(([, value]) => value);
    if (calculations.some(text => /\bas\b/i.test(text) && mentions(text))) refuse("it can't be used in a calculation that gets another name.");
    if (Object.entries(query ?? {}).flatMap(([, value]) => value).some(text => /\$(apply|compute)\b/i.test(text) && mentions(text))) refuse("it can't be used in a calculation.");
  }

  /** Asks for text where there's something to hide in it. Base64 would keep it from the rules, and what isn't text comes back as that anyway. */
  function asText({ binary, ...args }) {
    return binary && !anyText && !here(args.operation).length ? { binary, ...args } : args;
  }

  function apply(call) {
    if (!any) return call;
    const redacted = async (args, signal, how) => {
      check(args);
      const parent = recordOf(args);
      const owner = parent && sources(parent.operation).length ? parent : null;
      const copied = parent ? [] : sources(args.operation);
      const { args: full, added } = withFields(copied, args);
      const [result, record] = await Promise.all([call(asText(full), signal, how), owner && call(owner, signal)]);
      const rest = copied.length && result?.ok ? requestFor(copied, args, result.data) : null;
      const source = rest ? await call(rest, signal) : record;
      if ((owner || rest) && result?.ok && (!source?.ok || (rest && !covers(source.data, result.data)))) {
        throw new Error("The answer isn't shown, because an admin hides some data and TOPdesk didn't return what to look for. Try again later.");
      }
      const redacted = redact(args, result, source?.data, Boolean(owner));
      return added.length && redacted?.ok ? { ...redacted, data: leaveOut(redacted.data, added) } : redacted;
    };
    return call.recall ? Object.assign(redacted, {
      recall: async args => {
        const parent = recordOf(args);
        if (parent && sources(parent.operation).length) return undefined;
        const copied = parent ? [] : sources(args.operation);
        const result = await call.recall(asText(args));
        if (copied.length && result?.ok && requestFor(copied, args, result.data)) return undefined;
        return result && redact(args, result);
      }
    }) : redacted;
  }

  const instructions = any && "An admin hides some data from you, which shows as " + marker + ". " +
    (kinds.includes("emailName") ? marker + "@example.com is an e-mail address of which you may only see the domain. " : "") +
    "TOPdesk still searches and filters on the real values, so a record can match a term that you don't see in it. " +
    "Tell the user when something they need is hidden. Never try to work out what it says, and never put " + marker + " in a change.";
  return { apply, cleaned, instructions };
}
