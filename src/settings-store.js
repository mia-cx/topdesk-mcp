import { kinds, knownFields, settingTypes } from "./settings.js";
import { closedKey, settingsKey } from "./worker-connections.js";

const maxDescriptionLength = 500;
const maxNameLength = 64;
const settingName = /^[a-z][a-z0-9_]{0,63}$/i;

/** The field a setting changes. Two settings of one record type can't share it. */
const fieldOf = ({ type, field, tab, kind, number }) => [type, field ?? [tab, kind, number].join(" ")].join(" ");

/**
 * The custom settings of an organisation's environments, stored per TOPdesk host. `TopdeskConnectionStore`
 * hands them to MCP with the credentials, and deletes them with the environment. A setting is `{ id, name,
 * description, type, kind, tab, number, field, behaviour, choose, fields }`: an asset has a `field` ID, any other
 * record type a `tab` and `number`. `behaviour` is "keep" for a value that stays, "change" for one that's put
 * back after the change, and "block" for a field that keeps agents from changing the record while it's ticked.
 * `choose` says when agents have to give a value: "no", "always", or "fields" for changes to one of `fields`.
 */
export class SettingsStore {
  constructor(ctx) {
    this.ctx = ctx;
  }

  /** The environment's settings, and the record types and kinds of fields that a new one can be for. */
  async environmentSettings(host) {
    return { settings: await this.ctx.storage.get(settingsKey(host)) ?? [], types: settingTypes };
  }

  /**
   * Adds a setting, or changes the one with this `id`. Returns the names of the properties that changed as
   * `changed`, or what's wrong with it as `error`, for the admin.
   */
  saveSetting(host, id, setting) {
    const saved = { ...this.#cleaned(setting), id: id ?? "set_" + crypto.randomUUID().replaceAll("-", "") };
    const error = this.#problem(saved);
    if (error) return { error };
    return this.ctx.storage.transaction(async storage => {
      const [closed, stored = []] = await Promise.all([storage.get(closedKey), storage.get(settingsKey(host))]);
      const previous = stored.find(other => other.id === id);
      const methods = [...(await storage.list({ prefix: "env:" })).values()];
      if (closed || (id && !previous) || !methods.some(({ url }) => new URL(url).host === host)) return { error: "This setting or environment was deleted." };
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
  #cleaned({ name, description, type, kind, tab, number, field, behaviour, choose, fields }) {
    return {
      name, description, type, kind, ...(type === "asset" ? { field } : { tab, number }),
      behaviour, ...(behaviour !== "block" && { choose, ...(choose === "fields" && { fields }) })
    };
  }

  #problem({ name, description, type, kind, tab, number, field, behaviour, choose, fields }) {
    if (!["keep", "change", "block"].includes(behaviour)) return "Choose what the setting does.";
    // The name of a parameter goes into JSON and code. The name of a block is only read.
    if (behaviour === "block" ? !name || name.length > maxNameLength : !settingName.test(name)) return behaviour === "block"
      ? "Enter a name of up to " + maxNameLength + " characters." : "Enter a name of letters, digits and underscores that starts with a letter, such as suppressMail.";
    if (!description || description.length > maxDescriptionLength) return "Enter a description of up to " + maxDescriptionLength + " characters.";
    const known = settingTypes.find(option => option.type === type);
    if (!known) return "Choose a record type.";
    if (!known.kinds.includes(kind)) return kinds.includes(kind) ? "TOPdesk's API can't change this kind of field for " + known.label + "." : "Choose a kind of field.";
    if (behaviour === "block" && kind !== "boolean") return "Only a yes or no field can block changes.";
    if (type === "asset") {
      if (!/^[\w.-]{1,100}$/.test(field)) return "Enter the ID of the asset field.";
    } else if (![1, 2].includes(tab) || ![1, 2, 3, 4, 5].includes(number)) return "Choose a tab and a number.";
    if (behaviour === "block") return null;
    if (!["no", "always", "fields"].includes(choose)) return "Choose when agents have to give a value.";
    if (choose !== "fields") return null;
    if (!fields.length || fields.some(name => !/^@?\w{1,100}$/.test(name))) return "Enter the names of the fields, separated by commas.";
    const names = knownFields(type);
    // A misspelt name would let every change through.
    const unknown = names && fields.filter(name => !names.includes(name));
    return unknown?.length ? "TOPdesk's API has no field called " + unknown.join(" or ") + " for " + known.label + "." : null;
  }
}
