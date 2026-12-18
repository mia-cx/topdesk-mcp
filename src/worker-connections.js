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
      await storage.put("org", {
        orgId, url: config.url, id: config.id, ownerUserId: previous?.ownerUserId ?? ownerUserId, secret, tokenHash
      });
      return { token: orgId + "." + token };
    });
  }

  removeOrg() {
    return this.ctx.storage.delete("org");
  }

  resolveOrg(orgId, token) {
    return this.#resolve("org", orgId, token);
  }

  resolve(user, token, key) {
    return this.#resolve(key ? "connection:" + key : "connection", key ? user + "." + key : user, token);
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
