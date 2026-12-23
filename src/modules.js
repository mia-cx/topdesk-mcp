import { lookup } from "./catalog.js";
import { createClient } from "./client.js";
import { Fault } from "./fault.js";
import { modules } from "./record-fields.js";
import { connectionAccess } from "./scopes.js";
import { clientConfig, isShared, modulesKey } from "./worker-connections.js";

const freshMs = 24 * 3600_000;
const patienceMs = 5000;
const probes = Object.assign({}, ...modules.map(({ records }) => records));
const allows = (access, { operation }) => access.allows(operation, lookup(operation).family);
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
    const methods = (await this.store.listMethods()).filter(method => method.host === host);
    const version = JSON.stringify(methods.map(({ envId, id, version, scopes }) => [envId, id, version, scopes]));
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
    const clients = await Promise.all(methods.map(method => this.#client(method, userId)));
    const signal = AbortSignal.timeout(patienceMs);
    /** Asks with one method after another until TOPdesk answers. Returns that answer, false if it refused all, or null if that's unknown. */
    const ask = async request => {
      const able = clients.filter(({ access }) => allows(access, request));
      let sure = true;
      for (const { call, shared } of able) {
        const status = await call?.(request, signal).then(answer => answer.ok ? answer : answer.status, error => {
          console.warn("Finding modules failed: " + error.message);
          return null;
        });
        if (typeof status === "object" && status) return status;
        // The admin may not see what a member can. With any other answer, the module may still be there.
        if (status !== 404 && !(shared && [401, 403].includes(status))) sure = false;
      }
      return sure ? false : null;
    };
    const [inventories, answers] = await Promise.all([assetFields, Object.values(probes)].map(requests => Promise.all(requests.map(ask))));
    const used = inventories.flatMap(inventory => inventory?.data?.fields ?? []).filter(({ id, inUse }) => typeof id === "string" && inUse !== false);
    const found = {
      at: Date.now(), version,
      types: Object.keys(probes).filter((type, index) => answers[index] !== false),
      assetFields: [...new Map(used.map(field => [field.id, field])).values()].map(({ id, label, displayName, name }) => ({ field: id, label: String(label ?? displayName ?? name ?? id) }))
        .sort((a, b) => a.label.localeCompare(b.label))
    };
    // Next time the admin may have connected TOPdesk, or TOPdesk may answer.
    if (!answers.includes(null)) await this.ctx.storage.put(modulesKey(host), found);
    return found;
  }

  /** What a method can do here, with a `call` if it can be tried now. */
  async #client({ envId, mode }, userId) {
    const shared = isShared(mode);
    const credentials = await this.store.credentials(envId);
    if (!credentials) return { access: { allows: () => false } };
    const [{ session }, apiToken] = shared ? [{}, null]
      : await Promise.all([this.sessions.topdeskSession(envId, userId), this.store.getApiToken(envId, userId)]);
    const config = clientConfig(credentials, { session, apiToken });
    // Members can have an API token when the admin doesn't.
    const access = shared ? connectionAccess(config) : connectionAccess({ ...config, TOPDESK_API_KEY: "any" });
    const own = connectionAccess(config);
    const client = createClient(config);
    return { shared, access, call: shared || session ? async (request, signal) => {
      if (!allows(own, request)) return { ok: false, status: null };
      return client(request, signal);
    } : null };
  }
}
