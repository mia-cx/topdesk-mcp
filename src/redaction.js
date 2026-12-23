import { RE2JS } from "re2js";
import { fieldNames, lookup } from "./catalog.js";
import { readable } from "./knowledge-text.js";
import { isRead } from "./scopes.js";
import { recordTypes } from "./setting-routes.js";

/** What an agent sees in place of hidden data. */
export const marker = "[redacted]";

const collections = {
  ...recordTypes,
  knowledgeItem: { label: "knowledge items", collections: ["knowledgeItems"] },
  service: { label: "services", collections: ["services"] }
};
/** The record types a field can be hidden in. Without one it's hidden everywhere. */
export const redactionTypes = Object.entries(collections).map(([type, { label }]) => ({ type, label }));
const paths = Object.entries(collections).map(([type, { collections }]) =>
  [type, new RegExp("^\\w+ /(?:tas/api|services/knowledge-base-v1)/(?:requester/)?(?:" + collections.join("|") + ")(?:/|$)")]);

/** The type of record an operation is about, or null when it can answer with others too, as reports and searches do. */
function typeOf(operation) {
  // The change that an activity belongs to.
  if (/\/change(\/|$)/.test(operation)) return null;
  return paths.find(([, path]) => path.test(operation))?.[0] ?? null;
}

// TOPdesk's APIs don't write a name the same everywhere: phoneNumber, phone_number.
const plain = name => name.toLowerCase().replaceAll("_", "");
const parts = field => field.split(".").map(plain);

/** Where the text of one field is under another name, by the end of the path. */
const elsewhere = [
  { path: /\/(requests|progresstrail)(\/|$)/, field: "request", names: ["memotext", "plaintext"] },
  { path: /\/(actions|progresstrail)(\/|$)/, field: "action", names: ["memotext", "plaintext"] }
];
// An asset's history names the field that changed, with its old and new value, so with any hidden field those go.
const history = { path: /\/history\//, names: ["field", "summary"] };

/** Every way that a rule's field can end the path to a value in an answer to this operation. */
function endings({ field }, operation) {
  const path = parts(field);
  const last = path.at(-1);
  const names = elsewhere.filter(other => other.field === last && other.path.test(operation)).flatMap(({ names }) => names);
  // The same text, with and without its formatting.
  if (last === "memotext") names.push("plaintext");
  if (last === "plaintext") names.push("memotext");
  if (history.path.test(operation)) names.push(...history.names);
  return [path, ...names.map(name => [name])];
}

const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
/**
 * Returns a function that finds where `source` matches a text and `valid` accepts it, as `[start, end]`. IDs never
 * count, also those in links. Like all finders it gives them one by one, because a large text can have very many.
 */
function finder(source, flags = "", valid = () => true) {
  const pattern = new RegExp(uuid + "|(?<found>" + source + ")", "g" + flags);
  return function* (text) {
    for (const { index, groups: { found } } of text.matchAll(pattern)) if (found && valid(found)) yield [index, index + found.length];
  };
}

/** A Dutch citizen service number has a check digit, which keeps most other numbers of nine digits out. */
function isBsn(text) {
  const digits = text.replace(/\D/g, "");
  const sum = [...digits].reduce((sum, digit, index) => sum + digit * (index === 8 ? -1 : 9 - index), 0);
  return Number(digits) > 0 && sum % 11 === 0;
}

function isIban(text) {
  const plain = text.replaceAll(" ", "");
  const digits = [...plain.slice(4) + plain.slice(0, 4)].map(character => parseInt(character, 36)).join("");
  return BigInt(digits) % 97n === 1n;
}

/** Words after an IBAN can look like a part of it, so this tries ever shorter ones. */
function* ibans(text) {
  for (const { index, 0: match } of text.matchAll(/(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}/g)) {
    for (let end = match.length; end >= 15; end--) {
      if (match[end - 1] === " " || /^[A-Z0-9]/.test(match.slice(end)) || !isIban(match.slice(0, end))) continue;
      yield [index, index + end];
      break;
    }
  }
}

const day = "(?:0?[1-9]|[12]\\d|3[01])";
const month = "(?:0?[1-9]|1[0-2])";
const monthName = "(?:jan(?:uar[iy])?|feb(?:ruar[iy])?|maart|march|mrt|mar|apr(?:il)?|mei|may|jun[ie]?|jul[iy]?|aug(?:ust(?:us)?)?|" +
  "sep(?:t(?:ember)?)?|o[ck]t(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?";
const dates = [
  "(?<!\\d)(?:19|20)\\d{2}(?<mark>[-/.])" + month + "\\k<mark>" + day + "(?!\\d)",
  // With dots only a full year, because 10.0.12 is more often a version or an address.
  "(?<![\\d.])" + day + "(?:(?<mark>[-/])" + month + "\\k<mark>(?:\\d{4}|\\d{2})|\\." + month + "\\.\\d{4})(?!\\d)",
  "(?<!\\d)" + day + "(?:e|st|nd|rd|th)?[ -](?:of )?" + monthName + "(?:,?[ -]\\d{4}(?!\\d))?",
  "\\b" + monthName + " " + day + "(?:st|nd|rd|th)?\\b(?:,? \\d{4}(?!\\d))?"
].map(source => finder(source, "i"));

/** The kinds of text that can be hidden without writing a pattern. */
const textKinds = {
  bsn: { label: "BSNs", find: finder("(?<!\\d)(?:\\d{9}|\\d{4}[. \\u00a0-]\\d{2}[. \\u00a0-]\\d{3}|\\d{3}[. \\u00a0-]\\d{3}[. \\u00a0-]\\d{3})(?!\\d)", "i", isBsn) },
  date: { label: "Dates", *find(text) { for (const find of dates) yield* find(text); } },
  email: { label: "E-mail addresses", find: finder("[\\w.%+'-]{1,64}@[a-z0-9-]+(?:\\.[a-z0-9-]+)+", "i") },
  phone: {
    label: "Phone numbers",
    find: finder("(?<![\\d+])(?:" + [
      "(?:\\+|00)31[ -]?(?:\\(0\\)[ -]?)?[1-9](?:[ -]?\\d){8}", "(?:\\+|00)[1-9]\\d{0,2}[ -]?(?:\\(0\\)[ -]?)?\\d(?:[ -]?\\d){6,11}",
      "0[1-9]\\d{8}", "06(?<mark>[ .-])\\d{2}(?:\\k<mark>\\d{2}){3}",
      // An area code has two to four digits and the number has the rest of the ten.
      ...[["06", 8], ["0[1-9]\\d", 7], ["0[1-9]\\d{2}", 6]].map(([area, rest]) =>
        "(?:\\(" + area + "\\) ?|" + area + "(?: ?[-/] ?| ))\\d(?: ?\\d){" + (rest - 1) + "}")
    ].join("|") + ")(?!\\d)")
  },
  iban: { label: "IBANs", find: ibans }
};

export const redactionKinds = [
  { kind: "field", label: "A field" },
  ...Object.entries(textKinds).map(([kind, { label }]) => ({ kind, label })),
  { kind: "pattern", label: "Text that matches a pattern" }
];

/** What people see for a rule. */
export function redactionName({ kind, field, pattern }) {
  return kind === "field" ? field : kind === "pattern" ? pattern : textKinds[kind].label;
}

const maxPatternLength = 500;

/** What's wrong with a rule, for the admin, or null. */
export function redactionProblem({ kind, field, type, pattern }) {
  if (kind === "field") {
    if (type && !Object.hasOwn(collections, type)) return "Choose where to hide the field.";
    if (field.length > 200 || !/^[\w@-]+(\.[\w@-]+)*$/.test(field)) return "Enter the field's name as TOPdesk's API has it, such as email or optionalFields1.text1.";
    if (["id", "unid"].includes(parts(field).at(-1))) return "Agents need the ID of a record to work with it, so it can't be hidden.";
    // A misspelt name would hide nothing. Only assets have fields that TOPdesk's API doesn't list.
    const unknown = type === "asset" ? [] : field.split(".").filter(name => !knownNames.has(plain(name)));
    return unknown.length ? "TOPdesk's API has no field called " + unknown.join(" or ") + ". For an asset's own field, choose assets." : null;
  }
  if (kind !== "pattern") return Object.hasOwn(textKinds, kind) ? null : "Choose what to hide.";
  if (!pattern || pattern.length > maxPatternLength) return "Enter a pattern of up to " + maxPatternLength + " characters.";
  try {
    return RE2JS.compile(pattern).matcher("").find() ? "This pattern also matches nothing at all, so it would match everywhere." : null;
  } catch (error) {
    return "This isn't a pattern that works here: " + error.message.replace(/^error parsing regexp: /, "") + ".";
  }
}

const numbered = name => /^(boolean|number|text|memo|date|searchlist)1$/.exec(name)?.[1];
/** Every name TOPdesk's API has for a field. Some of its schemas list only the first of five custom fields. */
export const knownFieldNames = [...new Set(fieldNames.flatMap(name => numbered(name) ? [1, 2, 3, 4, 5].map(number => numbered(name) + number) : [name]))].sort();
const knownNames = new Set(knownFieldNames.map(plain));

// The value of a date field. Agents plan with those, so only rules for a field hide them.
const timestamp = /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})?$/;
const wholeId = new RegExp("^" + uuid + "$", "i");

/** The words of a GraphQL query, without what GraphQL skips between them. */
const graphql = body => (typeof body === "string" ? body : typeof body?.query === "string" ? body.query : JSON.stringify(body ?? ""))
  .replace(/#[^\n]*/g, " ").replaceAll(",", " ");

/**
 * The data an environment's admins hide from agents, from the `rules` that `SettingsStore` keeps: a field, by the
 * end of its path in an answer, or text that looks like something, in any field. `apply` wraps an identity's
 * `call`, outside the read cache and the custom settings, which need the real values. TOPdesk still searches
 * and filters on the real values, so agents can find records by what's hidden in them. `cleaned` hides text
 * that the server put together itself.
 */
export function redaction(rules = []) {
  const fields = rules.filter(({ kind }) => kind === "field");
  const texts = rules.filter(({ kind }) => kind !== "field").map(({ kind, pattern }) => {
    if (kind !== "pattern") return textKinds[kind].find;
    const compiled = RE2JS.compile(pattern);
    return function* (text) {
      for (const matcher = compiled.matcher(text); matcher.find();) yield [matcher.start(), matcher.end()];
    };
  });
  const here = operation => {
    const type = typeOf(operation);
    return fields.filter(rule => !rule.type || !type || rule.type === type);
  };

  /**
   * Hides what the rules find in the text itself, or in how it reads: formatting can split up a number. All
   * of them look at the whole text, so that one doesn't leave a piece for another that it no longer recognises.
   */
  function cleaned(text) {
    if (!texts.length || !text || timestamp.test(text) || wholeId.test(text)) return text;
    // Per character: 1 is hidden, and 2 is where something hidden starts.
    const hide = new Uint8Array(text.length);
    let any = false;
    const mark = (view, source = at => [at, at + 1]) => {
      for (const find of texts) for (const [start, end] of find(view)) {
        let first = true;
        for (let at = start; at < end; at++) {
          const [from, to] = source(at);
          if (from === to) continue;
          for (let place = from; place < to; place++) hide[place] ||= 1;
          if (first) hide[from] = 2;
          first = false;
          any = true;
        }
      }
    };
    mark(text);
    if (/[<&\t\u00a0\u2000-\u200a\u202f\u3000]|\p{Cf}|(?!-)\p{Pd}|\s\s/u.test(text)) {
      const { text: view, source } = readable(text);
      mark(view, source);
    }
    if (!any) return text;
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

  function clean(value, hidden, path) {
    if (value === null || value === undefined || typeof value === "boolean") return value;
    if (typeof value === "string") return cleaned(value);
    if (typeof value === "number") {
      const text = String(value);
      return cleaned(text) === text ? value : marker;
    }
    if (Array.isArray(value)) return value.map(item => clean(item, hidden, path));
    return Object.fromEntries(Object.entries(value).map(([name, item]) => {
      const here = [...path, plain(name)];
      const hides = hidden.some(ending => ending.every((part, index) => here[here.length - ending.length + index] === part));
      return [name, hides && item !== null && item !== "" ? marker : clean(item, hidden, here)];
    }));
  }

  /** Hides data in an answer. What can't be searched for it is left out. */
  function redact(args, result) {
    if (!result?.headers) return result;
    const hidden = here(args.operation).flatMap(rule => endings(rule, args.operation));
    const type = result.headers["content-type"]?.split(";")[0].trim().toLowerCase() ?? "";
    const headers = Object.fromEntries(Object.entries(result.headers).map(([name, value]) => [name, cleaned(value)]));
    const without = note => ({ ...result, headers, data: null, note: [result.note, note].filter(Boolean).join(" ") });
    const { data } = result;
    if (typeof data === "string" && /xml|csv/.test(type)) {
      // It only describes the feed.
      if (args.operation.endsWith("/$metadata")) return result;
      if (hidden.length) return without("The answer isn't shown, because an admin hides some fields and they can only be found in JSON. Ask for JSON.");
    }
    if (texts.length && typeof data?.base64 === "string") {
      return without("The file isn't shown, because an admin hides some kinds of text and a file can't be checked for them. The user can open it in TOPdesk.");
    }
    return { ...result, headers, data: clean(data, hidden, []) };
  }

  /** Refuses requests that would return a hidden field under another name, or that would store the marker. */
  function check({ operation, family, body, query, path, settings }) {
    const detail = lookup(operation, family);
    if (!isRead(operation, detail.family) && JSON.stringify([body, settings])?.includes(marker)) {
      throw new Error("Nothing was changed, because the change contains " + marker + ". That stands for data an admin hides, and it would replace the real data. " +
        "Leave out the fields or text with it, or ask the user for the value.");
    }
    const names = new Set(here(operation).flatMap(({ field }) => parts(field)));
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
    return binary && !texts.length && !here(args.operation).length ? { binary, ...args } : args;
  }

  function apply(call) {
    if (!rules.length) return call;
    const redacted = async (args, signal, how) => {
      check(args);
      return redact(args, await call(asText(args), signal, how));
    };
    return call.recall ? Object.assign(redacted, {
      recall: async args => {
        const result = await call.recall(asText(args));
        return result && redact(args, result);
      }
    }) : redacted;
  }

  const instructions = rules.length > 0 && "An admin hides some data from you, which shows as " + marker + ". " +
    "TOPdesk still searches and filters on the real values, so a record can match a term that you don't see in it. " +
    "Tell the user when something they need is hidden. Never try to work out what it says, and never put " + marker + " in a change.";
  return { apply, cleaned, instructions };
}
