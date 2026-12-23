import { environmentReader, methodsAt } from "./environment-reader.js";
import { Fault } from "./fault.js";
import { cleanName } from "./field-names.js";
import { modules } from "./record-fields.js";
import { modulesKey } from "./worker-connections.js";

const freshMs = 24 * 3600_000;
const patienceMs = 5000;
const probes = Object.assign({}, ...modules.map(({ records }) => records));
// TOPdesk says per category which fields are used.
const assetFields = ["asset", "stock", "bulkItem"].map(resourceCategory => ({
  operation: "GET /tas/api/assetmgmt/fields", query: { includeInUse: true, resourceCategory }, headers: { Accept: "application/x.topdesk-am-fields-v2+json" }
}));

/**
 * Finds out which types of record agents can read in an environment. TOPdesk doesn't say which modules somebody
 * bought, so this asks each one for a record, with the sign-in methods that have a scope for it. The answers are
 * kept until those methods change, and after a day it asks again in the background. `store` and `sessions` are the organisation's own.
 */
export class ModuleFinder {
  #finding = new Map();

  constructor(ctx, store, sessions) {
    this.ctx = ctx;
    this.store = store;
    this.sessions = sessions;
  }

  /**
   * For the environment at `host`: the `types` of record that agents can read there, and the `assetFields`, each
   * `{ field, label }`. A user-delegated method is tried as the admin `userId`. What it isn't sure about counts as there.
   */
  async findModules(host, userId) {
    const { methods, version } = await methodsAt(this.store, host);
    const known = await this.ctx.storage.get(modulesKey(host));
    const current = known?.version === version;
    if (current && known.at + freshMs > Date.now()) return known;
    const key = host + " " + userId;
    if (!this.#finding.has(key)) {
      this.#finding.set(key, this.#find(host, methods, version, userId).finally(() => this.#finding.delete(key)));
    }
    const finding = this.#finding.get(key);
    if (!current) return finding;
    this.ctx.waitUntil(finding.catch(error => console.error(new Fault("Finding modules again failed", { cause: error }))));
    return known;
  }

  async #find(host, methods, version, userId) {
    const reader = await environmentReader(this.store, this.sessions, methods, userId);
    const signal = AbortSignal.timeout(patienceMs);
    const ask = request => reader.ask(request, signal);
    const [inventories, answers] = await Promise.all([assetFields, Object.values(probes)].map(requests => Promise.all(requests.map(ask))));
    const used = inventories.flatMap(inventory => inventory?.data?.fields ?? []).filter(({ id, inUse }) => typeof id === "string" && inUse !== false);
    const named = [...new Map(used.map(field => [field.id, field])).values()].map(({ id, label, displayName, name }) => ({ field: id, label: cleanName(label ?? displayName ?? name ?? "") || id }));
    const same = ({ label }) => named.filter(other => other.label.toLowerCase() === label.toLowerCase()).length > 1;
    const found = {
      at: Date.now(), version,
      types: Object.keys(probes).filter((type, index) => answers[index] !== false),
      assetFields: named.map(({ field, label }) => ({ field, label: same({ label }) ? label + " (" + field + ")" : label }))
        .sort((a, b) => a.label.localeCompare(b.label))
    };
    // Next time the admin may have connected TOPdesk, or TOPdesk may answer.
    if (!answers.includes(null)) await this.ctx.storage.put(modulesKey(host), found);
    return found;
  }
}
