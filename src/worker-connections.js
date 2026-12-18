import { timingSafeEqual } from "node:crypto";
import { base64url, digest, open, randomToken, seal } from "./sealed.js";
import { isAdmin, orgId } from "./workos.js";

export function tenantName(name) {
  return typeof name === "string" && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(name) ? name : null;
}

export function storageReady(env) {
  return Boolean(env.TOPDESK_CONNECTIONS && env.TOPDESK_STORAGE_PASSWORD?.length >= 32);
}

export function orgStore(env, organizationId) {
  return env.TOPDESK_CONNECTIONS.getByName(organizationId);
}

export async function storedConnection(env, token) {
  if (!storageReady(env)) return null;
  const [organizationId, orgToken, extra] = token.split(".");
  if (extra === undefined && orgId.test(organizationId) && /^[\w-]{43}$/.test(orgToken ?? "")) {
    return orgStore(env, organizationId).resolveOrg(organizationId, orgToken);
  }
  const match = /^(user_[a-z0-9]{1,64})(?:\.([a-f0-9]{32}))?\.([\w-]{43})$/i.exec(token);
  if (!match || !isAdmin(env, match[1])) return null;
  return env.TOPDESK_CONNECTIONS.getByName(match[1]).resolve(match[1], match[3], match[2]);
}

export class TopdeskConnectionStore {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }
  async getOrg() {
    const record = await this.ctx.storage.get("org");
    if (!record) return null;
    const { orgId, url, id, ownerUserId } = record;
    return { orgId, url, id, ownerUserId };
  }

  async saveOrg(orgId, ownerUserId, config, editing = false) {
    const token = randomToken();
    const secret = await seal(this.env.TOPDESK_STORAGE_PASSWORD, orgId, config);
    const tokenHash = base64url(await digest(token));
    return this.ctx.storage.transaction(async storage => {
      const previous = await storage.get("org");
      if (editing && !previous) return { error: "missing" };
      if (previous && (previous.url !== config.url || previous.id !== config.id)) {
        const userKeys = await storage.list({ prefix: "userToken:" });
        if (userKeys.size) await storage.delete([...userKeys.keys()]);
      }
      await storage.put("org", {
        orgId, url: config.url, id: config.id, ownerUserId: previous?.ownerUserId ?? ownerUserId, secret, tokenHash
      });
      return { token: orgId + "." + token };
    });
  }

  removeOrg() {
    return this.ctx.storage.deleteAll();
  }

  resolveOrg(orgId, token) {
    return this.#resolve("org", orgId, token);
  }

  resolve(user, token, key) {
    return this.#resolve(key ? "connection:" + key : "connection", key ? user + "." + key : user, token);
  }

  async getOrgCredentials(orgId) {
    const record = await this.ctx.storage.get("org");
    if (!record) return null;
    const config = await open(this.env.TOPDESK_STORAGE_PASSWORD, orgId, record.secret);
    if (!config) return null;
    return {
      orgId,
      TOPDESK_URL: config.url,
      TOPDESK_CLIENT_ID: config.id,
      TOPDESK_CLIENT_SECRET: config.secret
    };
  }

  async saveUserToken(orgId, userId, tokenData) {
    const org = await this.ctx.storage.get("org");
    if (!org || org.url !== tokenData.tenantUrl || typeof tokenData.sessionId !== "string") return false;
    const sealed = await seal(this.env.TOPDESK_STORAGE_PASSWORD, orgId + ":user:" + userId, tokenData);
    await this.ctx.storage.put("userToken:" + userId, {
      tenantUrl: tokenData.tenantUrl, sessionId: tokenData.sessionId, sealed
    });
    return true;
  }

  async updateUserToken(orgId, userId, expectedSessionId, tokenData) {
    if (typeof expectedSessionId !== "string" || tokenData.sessionId !== expectedSessionId) return false;
    const sealed = await seal(this.env.TOPDESK_STORAGE_PASSWORD, orgId + ":user:" + userId, tokenData);
    return this.ctx.storage.transaction(async storage => {
      const [org, existing] = await Promise.all([
        storage.get("org"),
        storage.get("userToken:" + userId)
      ]);
      if (!org || !existing || org.url !== tokenData.tenantUrl || existing.sessionId !== expectedSessionId) {
        return false;
      }
      await storage.put("userToken:" + userId, {
        tenantUrl: tokenData.tenantUrl, sessionId: tokenData.sessionId, sealed
      });
      return true;
    });
  }

  async getUserToken(orgId, userId) {
    const [org, record] = await Promise.all([
      this.ctx.storage.get("org"),
      this.ctx.storage.get("userToken:" + userId)
    ]);
    if (!org || !record || record.tenantUrl !== org.url) return null;
    const data = await open(this.env.TOPDESK_STORAGE_PASSWORD, orgId + ":user:" + userId, record.sealed);
    return data && data.tenantUrl === org.url ? data : null;
  }

  async hasUserToken(userId) {
    const [org, record] = await Promise.all([
      this.ctx.storage.get("org"),
      this.ctx.storage.get("userToken:" + userId)
    ]);
    return Boolean(org && record && record.tenantUrl === org.url);
  }

  deleteUserToken(userId, expectedSessionId = null) {
    if (expectedSessionId === null) return this.ctx.storage.delete("userToken:" + userId);
    return this.ctx.storage.transaction(async storage => {
      const existing = await storage.get("userToken:" + userId);
      if (!existing || existing.sessionId !== expectedSessionId) return false;
      return storage.delete("userToken:" + userId);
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

  async #resolve(key, purpose, token) {
    const record = await this.ctx.storage.get(key);
    if (!record || !timingSafeEqual(await digest(token), Buffer.from(record.tokenHash, "base64url"))) return null;
    const config = await open(this.env.TOPDESK_STORAGE_PASSWORD, purpose, record.secret);
    if (!config) return null;
    return {
      TOPDESK_URL: config.url, TOPDESK_CLIENT_ID: config.id, TOPDESK_CLIENT_SECRET: config.secret
    };
  }
}
