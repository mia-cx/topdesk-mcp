import { timingSafeEqual } from "node:crypto";
import { base64url, digest, open, randomToken, seal } from "./sealed.js";
import { readScopes, scopeSetting } from "./scopes.js";
import { orgId } from "./workos.js";

/**
 * How an environment signs in to TOPdesk: as each member through a user-delegated integration
 * (`delegated`), or as one identity every member shares, either an application integration
 * (`application`) or an API account with an application password (`account`).
 */
export const modes = ["delegated", "application", "account"];
/** Shared environments act as one TOPdesk identity and get a header token for clients without OAuth. */
export const isShared = mode => mode !== "delegated";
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

/** Resolves a shared environment's `<org>.<env>.<secret>` header token to its TOPdesk credentials. */
export async function storedConnection(env, token) {
  if (!storageReady(env)) return null;
  const [organizationId, envId, secret, extra] = token.split(".");
  if (extra !== undefined || !orgId.test(organizationId) || !environmentId.test(envId ?? "") ||
    !/^[\w-]{43}$/.test(secret ?? "")) return null;
  return orgStore(env, organizationId).resolveToken(envId, secret);
}

/**
 * Maps stored environment credentials to the TOPdesk client config. An API account signs in with
 * Basic auth. The other modes store an OAuth client: an application integration gets its own token
 * by client credentials, and a user-delegated integration works with a member's TOPdesk session,
 * passed as `userToken`.
 */
export function clientConfig({ mode, url, id, secret, scopes }, userToken = null) {
  const config = { TOPDESK_URL: url, TOPDESK_SCOPES: scopeSetting(mode, scopes, userToken?.scope) };
  if (userToken) return { ...config, TOPDESK_BEARER_TOKEN: userToken.accessToken };
  return mode === "account"
    ? { ...config, TOPDESK_USERNAME: id, TOPDESK_API_KEY: secret }
    : { ...config, TOPDESK_CLIENT_ID: id, TOPDESK_CLIENT_SECRET: secret };
}

/** What members see for an environment: its name, or the tenant's host when it has none. */
const environmentLabel = ({ name, url }) => name || new URL(url).host;

// Durable Object storage deletes at most 128 keys per call.
const maxDeleteBatch = 128;
const closedKey = "closed";
const envKey = envId => "env:" + envId;
const userTokenKey = (envId, userId) => "userToken:" + envId + ":" + userId;

/**
 * Storage for one organisation. Each environment record keeps its scopes, its sealed secret, a `version` that
 * changes with every new secret (revoking MCP tokens issued against it) and, in a shared mode, the hash
 * of its header token. Delegated environments also keep one TOPdesk session per member.
 */
export class TopdeskConnectionStore {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  /** Every environment, with `label`: its name, or the tenant's host when it has none. */
  async listEnvironments() {
    const records = await this.ctx.storage.list({ prefix: "env:" });
    return [...records.values()].map(({ envId, name = "", url, mode, id, version, scopes = readScopes(mode) }) => ({
      envId, name, label: environmentLabel({ name, url }), url, mode, id, version, scopes
    }));
  }

  /**
   * Creates or changes an environment. Without `config.secret` it keeps the saved secret, version and
   * header token, so nobody is signed out. A saved secret only works for the URL, mode and ID it was
   * entered with, which also keeps it from being sent to another tenant.
   */
  async saveEnvironment(envId, config) {
    const id = envId ?? "env_" + Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString("hex");
    const token = config.secret && isShared(config.mode) ? randomToken() : null;
    const secret = config.secret && await seal(this.env.TOPDESK_STORAGE_PASSWORD, envKey(id), config.secret);
    const tokenHash = token && base64url(await digest(token));
    return this.ctx.storage.transaction(async storage => {
      if (await storage.get(closedKey)) return { error: "missing" };
      const previous = await storage.get(envKey(id));
      if (envId && !previous) return { error: "missing" };
      // Members pick environments by label, so two can't share one.
      const label = environmentLabel(config).toLowerCase();
      const others = await storage.list({ prefix: "env:" });
      if ([...others.values()].some(record => record.envId !== id && environmentLabel(record).toLowerCase() === label)) {
        return { error: "duplicate" };
      }
      const sameAccount = previous && ["url", "id", "mode"].every(key => previous[key] === config[key]);
      if (!secret) {
        if (!sameAccount) return { error: "secret" };
        await storage.put(envKey(id), { ...previous, name: config.name, scopes: config.scopes });
        return { envId: id, token };
      }
      if (previous && !sameAccount) {
        await this.#deleteUserTokens(storage, key => key.startsWith(userTokenKey(id, "")));
      }
      await storage.put(envKey(id), {
        envId: id, name: config.name, url: config.url, mode: config.mode, id: config.id, scopes: config.scopes,
        secret, tokenHash, version: randomToken()
      });
      return { envId: id, token };
    });
  }

  removeEnvironment(envId) {
    return this.ctx.storage.transaction(async storage => {
      await storage.delete(envKey(envId));
      await this.#deleteUserTokens(storage, key => key.startsWith(userTokenKey(envId, "")));
    });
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
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.put(closedKey, true);
  }

  /** Full credentials for server-side use: `{ envId, url, mode, id, secret, version, scopes }`. */
  async credentials(envId) {
    const [record, closed] = await Promise.all([
      this.ctx.storage.get(envKey(envId)),
      this.ctx.storage.get(closedKey)
    ]);
    if (!record || closed) return null;
    const secret = await open(this.env.TOPDESK_STORAGE_PASSWORD, envKey(envId), record.secret);
    if (typeof secret !== "string") return null;
    const { url, mode, id, version, scopes = readScopes(mode) } = record;
    return { envId, url, mode, id, secret, version, scopes };
  }

  async resolveToken(envId, token) {
    const record = await this.ctx.storage.get(envKey(envId));
    if (!record || !isShared(record.mode) || !record.tokenHash) return null;
    const expected = Buffer.from(record.tokenHash, "base64url");
    const actual = await digest(token);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const credentials = await this.credentials(envId);
    return credentials && clientConfig(credentials);
  }

  /** Saves a member's TOPdesk session if the environment still has the credentials it was obtained with. */
  async saveUserToken(envId, userId, expectedVersion, tokenData) {
    const record = await this.ctx.storage.get(envKey(envId));
    if (record?.mode !== "delegated" || record.version !== expectedVersion || record.url !== tokenData.tenantUrl ||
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

  async getUserToken(envId, userId) {
    const key = userTokenKey(envId, userId);
    const [record, stored] = await Promise.all([this.ctx.storage.get(envKey(envId)), this.ctx.storage.get(key)]);
    if (!record || !stored || stored.tenantUrl !== record.url) return null;
    const data = await open(this.env.TOPDESK_STORAGE_PASSWORD, key, stored.sealed);
    return data && data.tenantUrl === record.url ? data : null;
  }

  /** IDs of the delegated environments where this user has a TOPdesk session. */
  async connectedEnvironments(userId) {
    const [records, tokens] = await Promise.all([
      this.ctx.storage.list({ prefix: "env:" }),
      this.ctx.storage.list({ prefix: "userToken:" })
    ]);
    return [...records.values()]
      .filter(record => tokens.get(userTokenKey(record.envId, userId))?.tenantUrl === record.url)
      .map(record => record.envId);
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
   * Credentials for an MCP grant authorized at `issuedAt`, or null once the user has been
   * removed from the organisation since then.
   */
  async grantCredentials(envId, userId, issuedAt) {
    const revokedAt = await this.ctx.storage.get("revoked:" + userId);
    if (!Number.isFinite(issuedAt) || (revokedAt && issuedAt <= revokedAt)) return null;
    return this.credentials(envId);
  }

  /** Disconnects a removed member everywhere and revokes every MCP grant they hold. */
  removeMember(userId) {
    return this.ctx.storage.transaction(async storage => {
      await storage.put("revoked:" + userId, Date.now());
      await this.#deleteUserTokens(storage, key => key.endsWith(":" + userId));
    });
  }

  saveOAuthClient(record) {
    return this.ctx.storage.put("oauthClient", record);
  }

  async getOAuthClient() {
    return (await this.ctx.storage.get("oauthClient")) ?? null;
  }

  saveOAuthCode(sealedPayload, expiresAt) {
    return this.ctx.storage.put("oauthCode", { sealed: sealedPayload, expiresAt });
  }

  async consumeOAuthCode() {
    return this.ctx.storage.transaction(async storage => {
      const record = await storage.get("oauthCode");
      if (!record) return null;
      await storage.delete("oauthCode");
      return record.expiresAt > Date.now() ? record.sealed : null;
    });
  }

  async #deleteUserTokens(storage, matches) {
    const keys = [...(await storage.list({ prefix: "userToken:" })).keys()].filter(matches);
    for (let start = 0; start < keys.length; start += maxDeleteBatch) {
      await storage.delete(keys.slice(start, start + maxDeleteBatch));
    }
  }
}
