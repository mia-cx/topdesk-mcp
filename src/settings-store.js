import { fieldLabel, modules, recordFields, recordLabels } from "./record-fields.js";
import { countryList, defaultCountries } from "./countries.js";
import { fieldProblem, textProblem } from "./redaction.js";
import { codeLengths, redactionTexts } from "./redaction-texts.js";
import { fixedValue, kinds, knownFields, settingTypes } from "./settings.js";
import { closedKey, instructionsKey, redactionsKey, settingsKey } from "./worker-connections.js";

/** The names of the countries an environment looks for data of. */
const countryNames = (codes = defaultCountries) => countryList.filter(({ code }) => codes.includes(code)).map(({ label }) => label).join(", ") || "any country";

const maxDescriptionLength = 500;
const maxNameLength = 64;
// About ten pages, well within what a tool may return.
const maxInstructionsLength = 20_000;
const settingName = /^[a-z][a-z0-9_]{0,63}$/i;

/** The field a setting changes. Two settings of one record type can't share it. */
const fieldOf = ({ type, field, tab, kind, number }) => [type, field ?? [tab, kind, number].join(" ")].join(" ");

/** The names in two lists that aren't in both. */
const difference = (before, after) => ({ added: after.filter(name => !before.includes(name)), removed: before.filter(name => !after.includes(name)) });

/**
 * The custom settings of an organisation's environments and their instructions for agents, stored per TOPdesk host. `TopdeskConnectionStore`
 * hands them to MCP with the credentials, and deletes them with the environment. A setting is `{ id, name,
 * description, type, kind, tab, number, field, behaviour, choose, fields }`: an asset has a `field` ID, any other
 * record type a `tab` and `number`. `behaviour` is "keep" for a value that stays, "change" for one that's put
 * back after the change, "block" for a field that keeps agents from changing the record while it's ticked, and
 * "fill" for one that gets the same `value` in every change. Agents don't hear of the last, so it has no
 * description. What's hidden from agents is `{ texts, countries, words, questions, patterns, codeLength, fields, everywhere }`, see `redaction`. `choose` says when agents have to give a value: "no", "always", or "fields" for changes to one of `fields`.
 */
export class SettingsStore {
  constructor(ctx) {
    this.ctx = ctx;
  }

  /** The environment's settings and instructions, and the record types and kinds of fields that a new setting can be for. */
  async environmentSettings(host) {
    const [settings = [], instructions = ""] = await Promise.all([settingsKey, instructionsKey].map(key => this.ctx.storage.get(key(host))));
    return { settings, instructions, types: settingTypes };
  }

  /**
   * What's hidden from agents in the environment: the kinds of text as `texts` and the `patterns`, with the `kinds`
   * an admin can choose, and per module its `label` and `records`, each `{ type, label, hidden }` with the `hidden`
   * fields as `{ field, label }`.
   */
  async environmentRedactions(host) {
    const { texts = [], countries = defaultCountries, words = [], questions = [], patterns = [], codeLength = codeLengths.default, fields = {}, everywhere = [] } = await this.ctx.storage.get(redactionsKey(host)) ?? {};
    return {
      texts, countries, countryList, words, questions, patterns, codeLength, kinds: redactionTexts,
      modules: modules.map(({ label, records }) => ({
        label, records: Object.keys(records).map(type => ({
          type, label: recordLabels[type], everywhere: everywhere.includes(type),
          hidden: (fields[type] ?? []).map(field => ({ field, label: type === "asset" ? field : fieldLabel(field) }))
        }))
      }))
    };
  }

  /** The label and fields of a record type, as `recordFields` describes them, or null when there's no such type. */
  recordType(type) {
    return Object.hasOwn(recordFields, type) ? { label: recordLabels[type], ...recordFields[type] } : null;
  }

  /** Saves how agents should work in this environment, or removes that when it's empty. Returns whether it `changed`, or an `error` for the admin. */
  saveInstructions(host, instructions) {
    if (instructions.length > maxInstructionsLength) return { error: "Enter up to " + maxInstructionsLength.toLocaleString("en-GB") + " characters." };
    return this.ctx.storage.transaction(async storage => {
      const key = instructionsKey(host);
      const [closed, previous = ""] = await Promise.all([storage.get(closedKey), storage.get(key)]);
      if (closed || !await this.#exists(storage, host)) return { error: "This environment was deleted." };
      await (instructions ? storage.put(key, instructions) : storage.delete(key));
      return { changed: instructions !== previous };
    });
  }

  async #exists(storage, host) {
    return [...(await storage.list({ prefix: "env:" })).values()].some(({ url }) => new URL(url).host === host);
  }

  /**
   * Adds a setting, or changes the one with this `id`. Returns the names of the properties that changed as
   * `changed`, or what's wrong with it as `error`, for the admin. `setting.value` is as the admin typed it.
   */
  saveSetting(host, id, setting) {
    const saved = { ...this.#cleaned(setting), id: id ?? "set_" + crypto.randomUUID().replaceAll("-", "") };
    const error = this.#problem(saved);
    if (error) return { error };
    return this.ctx.storage.transaction(async storage => {
      const [closed, stored = []] = await Promise.all([storage.get(closedKey), storage.get(settingsKey(host))]);
      const previous = stored.find(other => other.id === id);
      if (closed || (id && !previous) || !await this.#exists(storage, host)) return { error: "This setting or environment was deleted." };
      const others = stored.filter(other => other.id !== id);
      if (others.some(other => other.type === saved.type && other.name.toLowerCase() === saved.name.toLowerCase())) {
        return { error: "There's already a setting by that name for these records." };
      }
      const sameField = others.find(other => fieldOf(other) === fieldOf(saved));
      if (sameField) return { error: sameField.name + " already changes that field." };
      await storage.put(settingsKey(host), previous ? stored.map(other => other.id === id ? saved : other) : [...stored, saved]);
      return { changed: Object.keys(saved).filter(key => JSON.stringify(saved[key]) !== JSON.stringify(previous?.[key])) };
    });
  }

  /** Saves which kinds of text agents don't see. Returns what was `added` and `removed`, or an `error` for the admin. */
  async saveHiddenTexts(host, { texts, countries, words, questions, patterns, codeLength }) {
    const error = textProblem({ texts, countries, words, questions, patterns, codeLength });
    if (error) return { error };
    const names = saved => [
      ...(saved.texts ?? []).map(kind => redactionTexts.find(text => text.kind === kind))
        .map(({ label, lengths, byCountry }) => byCountry ? label + " (" + countryNames(saved.countries) + ")" : label + (lengths ? " from " + (saved.codeLength ?? codeLengths.default) + " characters" : "")),
      ...(saved.words ?? []).map(word => "\u201c" + word + "\u201d"),
      ...(saved.questions ?? []).map(question => "answers to \u201c" + question + "\u201d"), ...(saved.patterns ?? [])
    ];
    const chosen = { texts: [...new Set(texts)], countries: [...new Set(countries)], words: [...new Set(words)], questions: [...new Set(questions)], patterns: [...new Set(patterns)], codeLength };
    return this.#saveHidden(host, saved => ({ ...saved, ...chosen }), names);
  }

  /** Saves which fields of a record type agents don't see, and whether their values are hidden `everywhere` else too. Returns what was `added` and `removed`, or an `error` for the admin. */
  async saveHiddenFields(host, type, fields, everywhere) {
    const error = fieldProblem(type, fields);
    if (error) return { error };
    return this.#saveHidden(host, saved => ({
      ...saved, fields: { ...saved.fields, [type]: [...new Set(fields)] },
      everywhere: [...(saved.everywhere ?? []).filter(other => other !== type), ...(everywhere ? [type] : [])]
    }), saved => [...(saved.fields?.[type] ?? []), ...(saved.everywhere?.includes(type) ? ["their values in other fields"] : [])]);
  }

  #saveHidden(host, change, names) {
    return this.ctx.storage.transaction(async storage => {
      const [closed, saved = {}] = await Promise.all([storage.get(closedKey), storage.get(redactionsKey(host))]);
      if (closed || !await this.#exists(storage, host)) return { error: "This environment was deleted." };
      const changed = change(saved);
      await storage.put(redactionsKey(host), changed);
      return difference(names(saved), names(changed));
    });
  }

  /** Returns the name of the setting that was deleted, or null when there was none. */
  removeSetting(host, id) {
    return this.ctx.storage.transaction(async storage => {
      const stored = await storage.get(settingsKey(host)) ?? [];
      const removed = stored.find(other => other.id === id);
      if (!removed) return null;
      const left = stored.filter(other => other !== removed);
      await (left.length ? storage.put(settingsKey(host), left) : storage.delete(settingsKey(host)));
      return removed.name;
    });
  }

  /** Only the properties that apply to this record type and choice. */
  #cleaned({ name, description, type, kind, tab, number, field, behaviour, value, choose, fields }) {
    const asks = behaviour === "keep" || behaviour === "change";
    return {
      name, type, kind, ...(type === "asset" ? { field } : { tab, number }),
      behaviour, ...(behaviour === "fill" ? { value: fixedValue({ type, kind, tab, number }, value) } : { description }),
      ...(asks && { choose, ...(choose === "fields" && { fields }) })
    };
  }

  #problem({ name, description, type, kind, tab, number, field, behaviour, value, choose, fields }) {
    if (!["keep", "change", "block", "fill"].includes(behaviour)) return "Choose what the setting does.";
    // The name of a parameter goes into JSON and code. The other names are only read.
    const isParameter = behaviour === "keep" || behaviour === "change";
    if (isParameter ? !settingName.test(name) : !name || name.length > maxNameLength) return !isParameter
      ? "Enter a name of up to " + maxNameLength + " characters." : "Enter a name of letters, digits and underscores that starts with a letter, such as suppressMail.";
    if (behaviour !== "fill" && (!description || description.length > maxDescriptionLength)) return "Enter a description of up to " + maxDescriptionLength + " characters.";
    const known = settingTypes.find(option => option.type === type);
    if (!known) return "Choose a record type.";
    if (!known.kinds.includes(kind)) return kinds.includes(kind) ? "TOPdesk's API can't change this kind of field for " + known.label + "." : "Choose a kind of field.";
    if (behaviour === "block" && kind !== "boolean") return "Only a yes or no field can block changes.";
    // It's a log: TOPdesk's own example has a time and a name above each text.
    if (kind === "memo" && behaviour !== "keep") return "TOPdesk can add to a long text instead of replacing it, so agents can only fill it in.";
    if (type === "asset") {
      if (!/^[\w.-]{1,100}$/.test(field)) return "Enter the ID of the asset field.";
    } else if (![1, 2].includes(tab) || ![1, 2, 3, 4, 5].includes(number)) return "Choose a tab and a number.";
    if (behaviour === "fill" && value === undefined) {
      return kind === "searchlist" && !known.byName ? "Enter the choice by its ID, because TOPdesk's API doesn't take a name for " + known.label + "." : "Enter a value that fits the field.";
    }
    if (!isParameter) return null;
    if (!["no", "always", "fields"].includes(choose)) return "Choose when agents have to give a value.";
    if (choose !== "fields") return null;
    if (!fields.length || fields.some(name => !/^@?\w{1,100}$/.test(name))) return "Enter the names of the fields, separated by commas.";
    const names = knownFields(type);
    // A misspelt name would let every change through.
    const unknown = names && fields.filter(name => !names.includes(name));
    return unknown?.length ? "TOPdesk's API has no field called " + unknown.join(" or ") + " for " + known.label + "." : null;
  }
}
