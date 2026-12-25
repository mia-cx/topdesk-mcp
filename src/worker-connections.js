import { timingSafeEqual } from "node:crypto";
import { Fault } from "./fault.js";
import { base64url, digest, open, randomToken, seal } from "./sealed.js";
import { apiTokenScopes, knowledgeScope, readScopes, scopeSetting } from "./scopes.js";
import { orgId } from "./workos.js";

/**
 * An environment is one TOPdesk, known by its URL, with one or more methods to sign in to it. Each method
 * has a mode: as each member through a user-delegated integration (`delegated`), or as one identity that
 * members share, either an application integration (`application`) or an API account with an application
 * password (`account`). `modeNames` is what a method without a name of its own is called.
 */
const modeNames = {
  delegated: "User-delegated integration", application: "Application integration", account: "API account"
};
export const modes = Object.keys(modeNames);
/** Shared methods act as one TOPdesk identity and get a header token for clients without OAuth. */
export const isShared = mode => mode !== "delegated";
/** The ID of a method. It says `env` because every method used to be an environment. */
export const environmentId = /^env_[a-f0-9]{24}$/;

export function tenantName(name) {
  return typeof name === "string" && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(name) ? name : null;
}

export function storageReady(env) {
  return Boolean(env.TOPDESK_CONNECTIONS && env.TOPDESK_STORAGE_PASSWORD?.length >= 32);
}

/** The Durable Object that holds one organisation's environments and member TOPdesk sessions. */
export function orgStore(env, organizationId) {
  return env.TOPDESK_CONNECTIONS.getByName(organizationId);
}

/** The name of the index that semantic search uses for a TOPdesk URL in one organisation. */
export const knowledgeName = (organizationId, url) => "knowledge:" + organizationId + ":" + new URL(url).host;

/** The Durable Object that holds a semantic search index, see `KnowledgeIndex`. */
export function knowledgeIndex(env, name) {
  return env.TOPDESK_CONNECTIONS.getByName(name);
}

/**
 * Resolves a shared environment's `<org>.<env>.<secret>` header token to its TOPdesk client `config`,
 * the `actor` for the audit log, the name of the `knowledge` index it may search, if any, the
 * environment's custom `settings`, `redactions` and `instructions` for agents, and whether its organisation has `zeroRetention`.
 */
export async function storedConnection(env, token) {
  if (!storageReady(env)) return null;
  const [organizationId, envId, secret, extra] = token.split(".");
  if (extra !== undefined || !orgId.test(organizationId) || !environmentId.test(envId ?? "") ||
    !/^[\w-]{43}$/.test(secret ?? "")) return null;
  const credentials = await orgStore(env, organizationId).resolveToken(envId, secret);
  return credentials && {
    config: clientConfig(credentials),
    actor: { orgId: organizationId, envId, mode: credentials.mode, environment: credentials.label, client: "Header token" },
    knowledge: credentials.knowledge,
    settings: credentials.settings,
    redactions: credentials.redactions,
    instructions: credentials.instructions,
    zeroRetention: credentials.zeroRetention
  };
}

/**
 * Maps stored environment credentials to the TOPdesk client config. An API account signs in with
 * Basic auth. The other modes store an OAuth client: an application integration gets its own token
 * by client credentials, and a user-delegated integration works with a member's TOPdesk `session`, plus their
 * personal API token if they have one. Without a session, `signedOut` says what to tell the client. In every
 * mode it means that nothing can be sent.
 */
export function clientConfig({ mode, url, id, secret, scopes }, { session, signedOut, apiToken } = {}) {
  const config = { TOPDESK_URL: url, TOPDESK_SCOPES: scopeSetting(mode, scopes, session?.scope) };
  if (!isShared(mode)) {
    return {
      ...config,
      ...(session ? { TOPDESK_BEARER_TOKEN: session.accessToken } : { TOPDESK_SIGNED_OUT: signedOut }),
      TOPDESK_API_TOKEN_SCOPES: apiTokenScopes(mode, scopes).join(" "),
      ...(apiToken && { TOPDESK_USERNAME: apiToken.loginName, TOPDESK_API_KEY: apiToken.token })
    };
  }
  if (signedOut) return { ...config, TOPDESK_SIGNED_OUT: signedOut };
  return mode === "account"
    ? { ...config, TOPDESK_USERNAME: id, TOPDESK_API_KEY: secret }
    : { ...config, TOPDESK_CLIENT_ID: id, TOPDESK_CLIENT_SECRET: secret };
}

/**
 * The environment scopes a member may use: the ones an admin chose for them, or else the default, which
 * is all of them or none. The environment's own scopes are always the limit.
 */
function memberScopes({ mode, scopes = readScopes(mode), everyone = true, members = {} }, userId) {
  const chosen = members[userId] ?? (everyone ? scopes : []);
  return scopes.filter(id => chosen.includes(id));
}

const hostOf = ({ url }) => new URL(url).host;
/** What people see for a method. */
export const methodName = ({ name, mode }) => name || modeNames[mode];
/**
 * The method's name among all `records`. Two in one environment can have the same one if they're from before
 * environments were combined. Those get part of their ID, so that nobody uses one for the other.
 */
function uniqueName(record, records) {
  const same = other => other.url === record.url && methodName(other).toLowerCase() === methodName(record).toLowerCase();
  return methodName(record) + (records.filter(same).length > 1 ? " (" + record.envId.slice(-4) + ")" : "");
}
/** Where an MCP client works, and as whom if that isn't the member. `name` is the method's `uniqueName`. */
const connectionLabel = (method, name) => hostOf(method) + (isShared(method.mode) ? " as " + name : "");

// Durable Object storage deletes at most 128 keys per call.
const maxDeleteBatch = 128;
export const closedKey = "closed";
const twoStepKey = "twoStepRequired";
const envKey = envId => "env:" + envId;
const settingsPrefix = "settings:";
/** Where the custom settings of an environment are, see `SettingsStore`. */
export const settingsKey = host => settingsPrefix + host;
const instructionsPrefix = "instructions:";
/** Where the instructions for agents in an environment are, see `SettingsStore`. */
export const instructionsKey = host => instructionsPrefix + host;
const redactionsPrefix = "redactions:";
/** Where the rules for data that agents don't get to see are, see `SettingsStore`. */
export const redactionsKey = host => redactionsPrefix + host;
const modulesPrefix = "modules:";
/** Where the modules found in an environment are, see `ModuleFinder`. */
export const modulesKey = host => modulesPrefix + host;
const fieldNamesPrefix = "fieldNames:";
/** Where the names of an environment's optional fields are, see `FieldNames`. */
export const fieldNamesKey = host => fieldNamesPrefix + host;
const userTokenPrefix = "userToken:";
const userTokenKey = (envId, userId) => userTokenPrefix + envId + ":" + userId;
const apiTokenPrefix = "apiToken:";
const apiTokenKey = (envId, userId) => apiTokenPrefix + envId + ":" + userId;
const codePrefix = "oauth-code:";
const grantKey = (userId, grantId) => "grant:" + userId + ":" + grantId;
// Members see the day a client was last used, so storing it once an hour is enough.
const usedAtPrecisionMs = 3600_000;

/**
 * Storage for one organisation. There's a record per sign-in method, under `env:`, and those with the same
 * `url` together are an environment. It keeps the method's scopes and who may use them, its sealed secret, a
 * `version` that changes with every new secret (revoking MCP tokens issued against it) and, in a shared
 * mode, the hash of its header token. Delegated methods also have one TOPdesk session per member, and their
 * personal API token if they added one. `knowledge` names the search index a method is the source of. An
 * environment's custom settings are under `settings:` and its host, its instructions for agents under `instructions:`, and what agents don't get to see under `redactions:`. A grant record per connected MCP client
 * lets members see and revoke theirs.
 */
export class TopdeskConnectionStore {
  /** `retention` says whether the organisation has zero data retention, see `ZeroRetention`. */
  constructor(ctx, env, retention) {
    this.ctx = ctx;
    this.env = env;
    this.retention = retention;
  }

  /**
   * Every sign-in method, with the `host` of its environment and its `label`. With a `userId`, `scopes` are
   * the ones that member may use, which is none without access.
   */
  async listMethods(userId = null) {
    const records = await this.#methods();
    return records.map(record => {
      const { envId, name = "", url, mode, id, version, scopes = readScopes(mode), everyone = true, members = {} } = record;
      const shown = { envId, name, label: uniqueName(record, records), url, host: hostOf(record), mode, id, version };
      return userId ? { ...shown, scopes: memberScopes(record, userId) }
        : { ...shown, scopes, everyone, members, knowledge: Boolean(record.knowledge) };
    });
  }

  async #methods() {
    return [...(await this.ctx.storage.list({ prefix: "env:" })).values()];
  }

  /** Whether members need two-step sign-in to use this organisation. */
  async twoStepRequired() {
    return Boolean(await this.ctx.storage.get(twoStepKey));
  }

  requireTwoStep(on) {
    return on ? this.ctx.storage.put(twoStepKey, true) : this.ctx.storage.delete(twoStepKey);
  }

  /** Whether members without scopes of their own may use the method. */
  setDefaultAccess(envId, everyone) {
    return this.#updateEnvironment(envId, record => ({ ...record, everyone }));
  }

  /** Limits a member to `scopes`, where an empty list means no access. Null gives them the default again. */
  setMemberAccess(envId, userId, scopes) {
    return this.#updateEnvironment(envId, record => {
      const { [userId]: _, ...members } = record.members ?? {};
      return { ...record, members: scopes ? { ...members, [userId]: scopes } : members };
    });
  }

  #updateEnvironment(envId, change) {
    return this.ctx.storage.transaction(async storage => {
      const record = await storage.get(envKey(envId));
      if (record) await storage.put(envKey(envId), change(record));
    });
  }

  /**
   * Creates or changes a sign-in method. `config.everyone` sets the default access of a new one. Without
   * `config.secret` it keeps the saved secret, version and header token, so no client is signed out, also when
   * the ID changes. For that, `config.shownId` is the ID the admin saw, so that an old form doesn't undo a
   * later change. There's no saved secret for another mode, and it's never sent to another tenant. Semantic search stays on as long as the method is shared, has its scope and keeps its
   * URL; `knowledgeOff` says it was turned off. An environment has one user-delegated method at most.
   */
  async saveMethod(envId, config) {
    const id = envId ?? "env_" + Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString("hex");
    const token = config.secret && isShared(config.mode) ? randomToken() : null;
    const secret = config.secret && await seal(this.env.TOPDESK_STORAGE_PASSWORD, envKey(id), config.secret);
    const tokenHash = token && base64url(await digest(token));
    const { knowledge, ...result } = await this.ctx.storage.transaction(async storage => {
      if (await storage.get(closedKey)) return { error: "missing" };
      const previous = await storage.get(envKey(id));
      if (envId && !previous) return { error: "missing" };
      const siblings = [...(await storage.list({ prefix: "env:" })).values()]
        .filter(record => record.envId !== id && record.url === config.url);
      const moved = !previous || previous.url !== config.url || previous.mode !== config.mode;
      if (moved && !isShared(config.mode) && siblings.some(({ mode }) => mode === config.mode)) return { error: "delegated" };
      // Members and admins tell methods apart by label, so two in one environment can't share one. Some already
      // did when environments were combined, and those can still be saved as they are.
      const label = methodName(config).toLowerCase();
      const renamed = moved || methodName(previous).toLowerCase() !== label;
      if (renamed && siblings.some(record => methodName(record).toLowerCase() === label)) return { error: "duplicate" };
      const keepsKnowledge = previous?.knowledge && isShared(config.mode) && previous.url === config.url &&
        config.scopes.includes(knowledgeScope);
      const kept = { knowledge: keepsKnowledge ? previous.knowledge : undefined };
      const saved = { envId: id, token, knowledge: previous?.knowledge, knowledgeOff: Boolean(previous?.knowledge && !keepsKnowledge) };
      const sameAccount = previous && ["url", "id", "mode"].every(key => previous[key] === config[key]);
      if (!secret && moved) return { error: "secret" };
      if (!secret && previous.id !== config.id && previous.id !== config.shownId) return { error: "stale" };
      if (previous && !sameAccount) await this.#deleteUserTokens(storage, owner => owner.startsWith(id + ":"));
      if (!secret) {
        await storage.put(envKey(id), { ...previous, ...kept, name: config.name, id: config.id, scopes: config.scopes });
        return saved;
      }
      await storage.put(envKey(id), {
        envId: id, name: config.name, url: config.url, mode: config.mode, id: config.id, scopes: config.scopes,
        everyone: previous ? previous.everyone : config.everyone, members: previous?.members,
        secret, tokenHash, version: randomToken(), ...kept
      });
      await this.#deleteUnusedSettings(storage);
      return saved;
    });
    if (result.knowledgeOff) await this.#eraseKnowledge(knowledge);
    return result;
  }

  removeMethod(envId) {
    return this.#removeMethods(record => record.envId === envId);
  }

  /** Removes every sign-in method for this host. */
  removeEnvironment(host) {
    return this.#removeMethods(record => hostOf(record) === host);
  }

  /** Deletes the custom settings, redactions and instructions of environments that have no sign-in method left, so aren't there anymore. */
  async #deleteUnusedSettings(storage) {
    const hosts = [...(await storage.list({ prefix: "env:" })).values()].map(hostOf);
    for (const prefix of [settingsPrefix, redactionsPrefix, modulesPrefix, fieldNamesPrefix, instructionsPrefix]) {
      const keys = [...(await storage.list({ prefix })).keys()];
      await this.#deleteKeys(storage, keys.filter(key => !hosts.includes(key.slice(prefix.length))));
    }
  }

  /** Removes the methods that match, with their TOPdesk sign-ins and API tokens: all of them or, when it fails, none. */
  async #removeMethods(matches) {
    const removed = await this.ctx.storage.transaction(async storage => {
      const records = [...(await storage.list({ prefix: "env:" })).values()].filter(matches);
      await this.#deleteKeys(storage, records.map(({ envId }) => envKey(envId)));
      await this.#deleteUserTokens(storage, owner => records.some(({ envId }) => owner.startsWith(envId + ":")));
      await this.#deleteUnusedSettings(storage);
      return records;
    });
    for (const { knowledge } of removed) if (knowledge) await this.#eraseKnowledge(knowledge);
  }

  /**
   * Turns semantic search on for the method's environment, with this shared method as the source. When it's
   * on already, this updates the whole index now. Returns whether it's possible: it needs the scope, and
   * only one method per environment can be the source.
   */
  async turnOnKnowledge(organizationId, envId) {
    const name = await this.ctx.storage.transaction(async storage => {
      const records = await storage.list({ prefix: "env:" });
      const record = records.get(envKey(envId));
      if (await storage.get(closedKey) || !record || !isShared(record.mode)) return null;
      if (!(record.scopes ?? readScopes(record.mode)).includes(knowledgeScope)) return null;
      const knowledge = knowledgeName(organizationId, record.url);
      if ([...records.values()].some(other => other.envId !== envId && other.knowledge === knowledge)) return null;
      await storage.put(envKey(envId), { ...record, knowledge });
      return knowledge;
    });
    if (name) await knowledgeIndex(this.env, name).startKnowledge(organizationId, envId);
    return Boolean(name);
  }

  /** Lets the organisation's indexes forget how often items were found. One that can't be reached does so at its next alarm. */
  async forgetFoundItems() {
    const records = await this.ctx.storage.list({ prefix: "env:" });
    await Promise.all([...records.values()].filter(({ knowledge }) => knowledge).map(({ knowledge }) =>
      knowledgeIndex(this.env, knowledge).forgetFound()
        .catch(error => console.error(new Fault("Couldn't delete the counts of a knowledge index", { cause: error })))));
  }

  /** Turns semantic search off and deletes its index. Returns whether it was on. */
  async turnOffKnowledge(envId) {
    const record = await this.ctx.storage.get(envKey(envId));
    if (!record?.knowledge) return false;
    await this.#updateEnvironment(envId, ({ knowledge, ...rest }) => rest);
    await this.#eraseKnowledge(record.knowledge);
    return true;
  }

  /**
   * For the index: the `credentials` of the method it reads with, which are null while the organisation
   * is closed, and whether the organisation has `zeroRetention`. Returns null once semantic search is off, and the index then deletes itself.
   */
  async knowledgeSource(envId) {
    const record = await this.ctx.storage.get(envKey(envId));
    return record?.knowledge ? { credentials: await this.credentials(envId), zeroRetention: this.retention.on } : null;
  }

  /** If this fails, the index deletes itself at its next alarm, because it has no source anymore. */
  async #eraseKnowledge(name) {
    try {
      await knowledgeIndex(this.env, name).eraseKnowledge();
    } catch (error) {
      console.error(new Fault("Couldn't erase a knowledge index", { cause: error }));
    }
  }

  /**
   * Organisation deletion runs close → delete in WorkOS → removeAll. While closed, no environment
   * can be saved or used; `reopen` undoes `close` if the WorkOS deletion fails.
   */
  close() {
    return this.ctx.storage.put(closedKey, true);
  }

  reopen() {
    return this.ctx.storage.delete(closedKey);
  }

  /** Erases everything but stays closed, so a late request can't recreate the organisation's data. */
  async removeAll() {
    const records = await this.ctx.storage.list({ prefix: "env:" });
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.put(closedKey, true);
    for (const { knowledge } of records.values()) if (knowledge) await this.#eraseKnowledge(knowledge);
  }

  /**
   * A method's full credentials for server-side use: `{ envId, name, label, url, mode, id, secret, version, scopes,
   * knowledge, settings, redactions, instructions, zeroRetention }`, where `label` says where MCP works and as whom. With a `userId`, only what that member
   * may use, and null when that is nothing. `knowledge` names the environment's semantic search index when it's on and in scope.
   */
  async credentials(envId, userId = null) {
    const [record, closed] = await Promise.all([
      this.ctx.storage.get(envKey(envId)),
      this.ctx.storage.get(closedKey)
    ]);
    if (!record || closed) return null;
    const scopes = userId ? memberScopes(record, userId) : record.scopes ?? readScopes(record.mode);
    if (!scopes.length) return null;
    const secret = await open(this.env.TOPDESK_STORAGE_PASSWORD, envKey(envId), record.secret);
    if (typeof secret !== "string") return null;
    const { url, mode, id, version } = record;
    const records = await this.#methods();
    const knowledge = scopes.includes(knowledgeScope)
      ? records.find(other => other.knowledge && other.url === url)?.knowledge ?? null : null;
    const [settings = [], redactions = {}, instructions = ""] = await Promise.all(
      [settingsKey, redactionsKey, instructionsKey].map(key => this.ctx.storage.get(key(hostOf(record)))));
    const name = uniqueName(record, records);
    return { envId, name, label: connectionLabel(record, name), url, mode, id, secret, version, scopes, knowledge, settings, redactions, instructions, zeroRetention: this.retention.on };
  }

  async resolveToken(envId, token) {
    const record = await this.ctx.storage.get(envKey(envId));
    if (!record || !isShared(record.mode) || !record.tokenHash) return null;
    const expected = Buffer.from(record.tokenHash, "base64url");
    const actual = await digest(token);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    return this.credentials(envId);
  }

  /** Saves a member's TOPdesk session if the method still has the `version` and client `id` it was obtained with. */
  async saveUserToken(envId, userId, { version, id }, tokenData) {
    const record = await this.ctx.storage.get(envKey(envId));
    if (record?.mode !== "delegated" || record.version !== version || record.id !== id || record.url !== tokenData.tenantUrl ||
      typeof tokenData.sessionId !== "string") return false;
    const sealed = await seal(this.env.TOPDESK_STORAGE_PASSWORD, userTokenKey(envId, userId), tokenData);
    await this.ctx.storage.put(userTokenKey(envId, userId), {
      tenantUrl: tokenData.tenantUrl, sessionId: tokenData.sessionId, sealed
    });
    return true;
  }

  async updateUserToken(envId, userId, expectedSessionId, tokenData) {
    if (typeof expectedSessionId !== "string" || tokenData.sessionId !== expectedSessionId) return false;
    const key = userTokenKey(envId, userId);
    const sealed = await seal(this.env.TOPDESK_STORAGE_PASSWORD, key, tokenData);
    return this.ctx.storage.transaction(async storage => {
      const [record, existing] = await Promise.all([storage.get(envKey(envId)), storage.get(key)]);
      if (!record || !existing || record.url !== tokenData.tenantUrl || existing.sessionId !== expectedSessionId) {
        return false;
      }
      await storage.put(key, { tenantUrl: tokenData.tenantUrl, sessionId: tokenData.sessionId, sealed });
      return true;
    });
  }

  getUserToken(envId, userId) {
    return this.#openToken(envId, userTokenKey(envId, userId));
  }

  /** A member's TOPdesk session or API token, unless it was saved for another tenant. */
  async #openToken(envId, key) {
    const [record, stored] = await Promise.all([this.ctx.storage.get(envKey(envId)), this.ctx.storage.get(key)]);
    if (!record || !stored || stored.tenantUrl !== record.url) return null;
    const data = await open(this.env.TOPDESK_STORAGE_PASSWORD, key, stored.sealed);
    return data && data.tenantUrl === record.url ? data : null;
  }

  /** IDs of the delegated methods where this user has a TOPdesk session. */
  connectedEnvironments(userId) {
    return this.#environmentsWithToken(userTokenPrefix, userId);
  }

  /** IDs of the delegated methods where this user saved a personal API token. */
  apiTokenEnvironments(userId) {
    return this.#environmentsWithToken(apiTokenPrefix, userId);
  }

  async #environmentsWithToken(prefix, userId) {
    const [records, tokens] = await Promise.all([
      this.ctx.storage.list({ prefix: "env:" }),
      this.ctx.storage.list({ prefix })
    ]);
    return [...records.values()]
      .filter(record => tokens.get(prefix + record.envId + ":" + userId)?.tenantUrl === record.url)
      .map(record => record.envId);
  }

  /**
   * Saves a member's personal API token, `{ loginName, token, tenantUrl }`, if the environment still has
   * the `version` and client `id` it had when the token was checked, the member wasn't removed since `checkedAt`, and a
   * token they were `replacing` wasn't removed in the meantime. Returns "added", "replaced" or null.
   */
  async saveApiToken(envId, userId, { version, id, checkedAt, replacing }, apiToken) {
    const key = apiTokenKey(envId, userId);
    const sealed = await seal(this.env.TOPDESK_STORAGE_PASSWORD, key, apiToken);
    return this.ctx.storage.transaction(async storage => {
      const [record, revokedAt, existing] = await Promise.all([
        storage.get(envKey(envId)), storage.get("revoked:" + userId), storage.get(key)
      ]);
      if (record?.mode !== "delegated" || record.version !== version || record.id !== id || record.url !== apiToken.tenantUrl ||
        checkedAt <= (revokedAt ?? 0) || (replacing && !existing)) return null;
      await storage.put(key, { tenantUrl: apiToken.tenantUrl, sealed });
      return existing ? "replaced" : "added";
    });
  }

  getApiToken(envId, userId) {
    return this.#openToken(envId, apiTokenKey(envId, userId));
  }

  /** Returns whether there was one. */
  deleteApiToken(envId, userId) {
    return this.ctx.storage.delete(apiTokenKey(envId, userId));
  }

  deleteUserToken(envId, userId, expectedSessionId = null) {
    const key = userTokenKey(envId, userId);
    if (expectedSessionId === null) return this.ctx.storage.delete(key);
    return this.ctx.storage.transaction(async storage => {
      const existing = await storage.get(key);
      if (!existing || existing.sessionId !== expectedSessionId) return false;
      return storage.delete(key);
    });
  }

  /**
   * Credentials for an MCP grant authorized at `issuedAt`, or null once the user has been removed
   * from the organisation since then or has no access to the environment. With a `grantId`, the
   * client's grant must also not be revoked, `client` is the client's name, and `others` are the credentials
   * of the shared methods it may act as too. `twoStepRequired` is for the caller to check.
   */
  async grantCredentials(envId, userId, issuedAt, grantId = null) {
    const grant = grantId === null ? null : await this.#useGrant(userId, grantId);
    if (grantId !== null && !grant) return null;
    const revokedAt = await this.ctx.storage.get("revoked:" + userId);
    if (!Number.isFinite(issuedAt) || (revokedAt && issuedAt <= revokedAt)) return null;
    const credentials = await this.credentials(envId, userId);
    if (!credentials) return null;
    const others = await Promise.all((grant?.also ?? []).map(async ({ envId, version }) => {
      const other = await this.credentials(envId, userId);
      return other?.version === version && isShared(other.mode) ? other : null;
    }));
    return {
      ...credentials, client: grant?.clientName ?? null, others: others.filter(Boolean),
      twoStepRequired: await this.twoStepRequired()
    };
  }

  /**
   * Records an MCP client a member connected, as `{ grantId, clientId, clientName, envId, version,
   * also, issuedAt, expiresAt }`. `expiresAt` is when its newest token expires, and `also` lists the
   * `{ envId, version }` of the shared methods it may act as too. Returns null when the method changed or is
   * gone, so the client has to start over, and otherwise the names of the methods in `also`.
   */
  saveGrant(userId, grant) {
    const now = Date.now();
    return this.ctx.storage.transaction(async storage => {
      const [record, closed] = await Promise.all([storage.get(envKey(grant.envId)), storage.get(closedKey)]);
      if (closed || record?.version !== grant.version) return null;
      await storage.put(grantKey(userId, grant.grantId), { ...grant, connectedAt: now, usedAt: now });
      const records = [...(await storage.list({ prefix: "env:" })).values()];
      const others = records.filter(({ envId }) => grant.also.some(other => other.envId === envId));
      return { also: others.map(other => uniqueName(other, records)) };
    });
  }

  renewGrant(userId, grantId, expiresAt) {
    return this.#updateGrant(userId, grantId, grant => ({ ...grant, expiresAt }));
  }

  /** Returns the revoked client's name and where it worked, or null when there was none. */
  async revokeGrant(userId, grantId) {
    const grant = await this.ctx.storage.get(grantKey(userId, grantId));
    if (!grant) return null;
    await this.ctx.storage.delete(grantKey(userId, grantId));
    const method = (await this.listMethods()).find(({ envId }) => envId === grant.envId);
    return { clientName: grant.clientName, environment: method ? connectionLabel(method, method.label) : grant.envId };
  }

  /**
   * A member's connected MCP clients, with where they work, the scopes the member has there and the names of
   * the shared methods they may act as too, in `also`.
   * Forgets the ones that expired or whose environment or credentials are gone.
   */
  async listGrants(userId) {
    const [methods, grants, revokedAt] = await Promise.all([
      this.listMethods(userId),
      this.ctx.storage.list({ prefix: grantKey(userId, "") }),
      this.ctx.storage.get("revoked:" + userId)
    ]);
    const live = [];
    for (const [key, grant] of grants) {
      const method = methods.find(({ envId }) => envId === grant.envId);
      if (grant.expiresAt <= Date.now() || grant.issuedAt <= (revokedAt ?? 0) || method?.version !== grant.version) {
        await this.ctx.storage.delete(key);
        continue;
      }
      const { grantId, clientId, clientName, connectedAt, usedAt } = grant;
      const also = (grant.also ?? []).map(({ envId, version }) =>
        methods.find(other => other.envId === envId && other.version === version && other.scopes.length)?.label).filter(Boolean);
      live.push({ grantId, clientId, clientName, connectedAt, usedAt, label: connectionLabel(method, method.label), scopes: method.scopes, also });
    }
    return live;
  }

  #useGrant(userId, grantId) {
    const now = Date.now();
    return this.#updateGrant(userId, grantId, grant => now - grant.usedAt > usedAtPrecisionMs ? { ...grant, usedAt: now } : grant);
  }

  /** Changes a grant and returns it, or null when it no longer exists. Never brings back a revoked one. */
  #updateGrant(userId, grantId, change) {
    return this.ctx.storage.transaction(async storage => {
      const grant = await storage.get(grantKey(userId, grantId));
      if (!grant) return null;
      const changed = change(grant);
      if (changed !== grant) await storage.put(grantKey(userId, grantId), changed);
      return changed;
    });
  }

  /**
   * Disconnects a removed member everywhere and revokes every MCP grant they hold. They get no access
   * to any environment until WorkOS has removed them. Pass `left` then, so they start with the default if
   * they ever come back.
   */
  removeMember(userId, left = false) {
    return this.ctx.storage.transaction(async storage => {
      await storage.put("revoked:" + userId, Date.now());
      await this.#deleteUserTokens(storage, owner => owner.endsWith(":" + userId));
      await this.#deleteKeys(storage, [...(await storage.list({ prefix: grantKey(userId, "") })).keys()]);
      for (const [key, record] of await storage.list({ prefix: "env:" })) {
        const { [userId]: _, ...members } = record.members ?? {};
        await storage.put(key, { ...record, members: left ? members : { ...members, [userId]: [] } });
      }
    });
  }

  saveOAuthClient(record) {
    return this.ctx.storage.put("oauthClient", record);
  }

  async getOAuthClient() {
    return (await this.ctx.storage.get("oauthClient")) ?? null;
  }

  /** Keeps a one-time code for an MCP client, under its hash, and deletes the ones that expired unused. */
  saveOAuthCode(codeHash, sealed, expiresAt) {
    return this.ctx.storage.transaction(async storage => {
      if (await storage.get(closedKey)) return;
      const codes = await storage.list({ prefix: codePrefix });
      await this.#deleteKeys(storage, [...codes].filter(([, code]) => code.expiresAt <= Date.now()).map(([key]) => key));
      await storage.put(codePrefix + codeHash, { sealed, expiresAt });
    });
  }

  consumeOAuthCode(codeHash) {
    return this.ctx.storage.transaction(async storage => {
      const record = await storage.get(codePrefix + codeHash);
      if (!record) return null;
      await storage.delete(codePrefix + codeHash);
      return record.expiresAt > Date.now() ? record.sealed : null;
    });
  }

  /** Deletes the TOPdesk sessions and API tokens whose `<envId>:<userId>` matches. */
  async #deleteUserTokens(storage, matches) {
    for (const prefix of [userTokenPrefix, apiTokenPrefix]) {
      const keys = [...(await storage.list({ prefix })).keys()];
      await this.#deleteKeys(storage, keys.filter(key => matches(key.slice(prefix.length))));
    }
  }

  async #deleteKeys(storage, keys) {
    for (let start = 0; start < keys.length; start += maxDeleteBatch) {
      await storage.delete(keys.slice(start, start + maxDeleteBatch));
    }
  }
}
