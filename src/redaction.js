import { RE2JS } from "re2js";
import { lookup } from "./catalog.js";
import { readable } from "./knowledge-text.js";
import { isField, typeOf } from "./record-fields.js";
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

/** Every way that a hidden field can end the path to a value in an answer to this operation. */
function endings(field, operation) {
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

const atDomain = /@[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)+/gu;
const beforeAt = /^[\p{L}\p{M}\p{N}.!#$%&'*+/=?^_`{|}~-]$/u;
const maxQuoted = 64;
// Anything can be between quotes, also an @ or a quote with a backslash.
const quotedName = new RegExp('"(?:[^"\\\\\\n]|\\\\.){1,' + maxQuoted + '}"$');
/** The last character before `end`, which can be two units long. */
const lastCharacter = (text, end) => /[\udc00-\udfff]/.test(text[end - 1]) ? text.slice(Math.max(0, end - 2), end) : text[end - 1];

/**
 * Finds e-mail addresses, or only the name in them with `keepDomain`. It goes back from each @ over everything a
 * name may have in it, also when that takes the start of a link along. Addresses can follow each other directly.
 */
const addresses = keepDomain => function* (text) {
  let previous = { at: -1, end: 0 };
  for (const { index: at, 0: found } of text.matchAll(atDomain)) {
    const from = (limit, part = beforeAt) => {
      let start = at;
      for (let character; start > limit && part.test(character = lastCharacter(text, start));) start -= character.length;
      return start;
    };
    const quoted = quotedName.exec(text.slice(Math.max(0, at - 2 * maxQuoted - 2), at));
    let start = quoted ? at - quoted[0].length : from(previous.end);
    // What looked like the end of the previous domain is this name.
    if (start === at) start = from(previous.at + 1);
    // Something else is right in front of the @, such as a symbol, so then it's everything since the last space.
    if (start === at) start = from(previous.end, /[^\s<>]/);
    const end = at + found.length;
    if (start < at) yield [start, keepDomain ? at : end];
    previous = { at, end };
  }
};

/** The kinds of text that can be hidden without writing a pattern. */
const textKinds = {
  bsn: { label: "BSNs", find: finder("(?<!\\d)(?:\\d{9}|\\d{4}[. \\u00a0-]\\d{2}[. \\u00a0-]\\d{3}|\\d{3}[. \\u00a0-]\\d{3}[. \\u00a0-]\\d{3})(?!\\d)", "i", isBsn) },
  date: { label: "Dates", *find(text) { for (const find of dates) yield* find(text); } },
  email: { label: "E-mail addresses", find: addresses(false) },
  // The domain says which customer an unknown sender belongs to.
  emailName: { label: "E-mail addresses, except the domain", find: addresses(true), insteadOf: "email", option: "Show the domain" },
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

/** The kinds of text an admin can choose, each `{ kind, label }`. One can be an `option` of another, `insteadOf` which it's then used. */
export const redactionTexts = Object.entries(textKinds).map(([kind, { label, insteadOf, option }]) => ({ kind, label, ...(insteadOf && { insteadOf, option }) }));

const maxPatternLength = 500;
const maxPatterns = 20;

/** What's wrong with the kinds of text and patterns to hide, for the admin, or null. */
export function textProblem({ texts, patterns }) {
  if (texts.some(kind => !Object.hasOwn(textKinds, kind))) return "Choose what to hide.";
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

/** The words of a GraphQL query, without what GraphQL skips between them. */
const graphql = body => (typeof body === "string" ? body : typeof body?.query === "string" ? body.query : JSON.stringify(body ?? ""))
  .replace(/#[^\n]*/g, " ").replaceAll(",", " ");

/**
 * What an environment's admins hide from agents, as `SettingsStore` keeps it: `fields` has the names of fields by
 * type of record, each the end of its path in an answer, and `texts` and `patterns` say what to hide in any text.
 * `apply` wraps an identity's `call`, outside the read cache and the custom settings, which need the real values.
 * TOPdesk still searches and filters on the real values, so agents can find records by what's hidden in them.
 * `cleaned` hides text that the server put together itself.
 */
export function redaction({ texts: kinds = [], patterns = [], fields = {} } = {}) {
  const texts = [...kinds.map(kind => textKinds[kind].find), ...patterns.map(pattern => {
    const compiled = RE2JS.compile(pattern);
    return function* (text) {
      for (const matcher = compiled.matcher(text); matcher.find();) yield [matcher.start(), matcher.end()];
    };
  })];
  const any = texts.length > 0 || Object.values(fields).some(names => names.length);
  /** The fields to hide in an operation's answers. Reports and searches can have any type of record in them. */
  const here = operation => {
    const type = typeOf(operation);
    return type ? fields[type] ?? [] : Object.values(fields).flat();
  };

  /**
   * Hides what the rules find in the text itself, or in how it reads: formatting can split up a number. All
   * of them look at the whole text, so that one doesn't leave a piece for another that it no longer recognises.
   */
  function cleaned(text) {
    if (!texts.length || !text || timestamp.test(text) || wholeId.test(text)) return text;
    // Per character: 1 is hidden, and 2 is where something hidden starts.
    const hide = new Uint8Array(text.length);
    let found = false;
    const mark = (view, source = at => [at, at + 1]) => {
      for (const find of texts) for (const [start, end] of find(view)) {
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
    if (/[<&\t\u00a0\u2000-\u200a\u202f\u3000]|\p{Cf}|(?!-)\p{Pd}|\s\s/u.test(text)) {
      const { text: view, source } = readable(text);
      mark(view, source);
    }
    mark(text);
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
    const hidden = here(args.operation).flatMap(field => endings(field, args.operation));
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
    return binary && !texts.length && !here(args.operation).length ? { binary, ...args } : args;
  }

  function apply(call) {
    if (!any) return call;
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

  const instructions = any && "An admin hides some data from you, which shows as " + marker + ". " +
    (kinds.includes("emailName") ? marker + "@example.com is an e-mail address of which you may only see the domain. " : "") +
    "TOPdesk still searches and filters on the real values, so a record can match a term that you don't see in it. " +
    "Tell the user when something they need is hidden. Never try to work out what it says, and never put " + marker + " in a change.";
  return { apply, cleaned, instructions };
}
