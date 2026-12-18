import { timingSafeEqual } from "node:crypto";
import { base64url, digest, open, randomToken, seal } from "./sealed.js";
import { isAdmin } from "./workos.js";

export function tenantName(name) {
  return typeof name === "string" && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(name) ? name : null;
}

export function storageReady(env) {
  return Boolean(env.TOPDESK_CONNECTIONS && env.TOPDESK_STORAGE_PASSWORD?.length >= 32);
}

export function connectionStore(env, user) {
  return env.TOPDESK_CONNECTIONS.getByName(user);
}

export async function storedConnection(env, token) {
  const match = /^(user_[a-z0-9]{1,64})(?:\.([a-f0-9]{32}))?\.([\w-]{43})$/i.exec(token);
  if (!match || !storageReady(env) || !isAdmin(env, match[1])) return null;
  return connectionStore(env, match[1]).resolve(match[1], match[3], match[2]);
}

export class TopdeskConnectionStore {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }
  async list() {
    const records = await this.ctx.storage.list({ prefix: "connection" });
    return Array.from(records, ([key, record]) => ({
      key: key === "connection" ? "legacy" : key.slice("connection:".length),
      url: record.url, id: record.id
    })).sort((a, b) => a.url.localeCompare(b.url));
  }

  async save(user, config, key) {
    if (key && key !== "legacy" && !/^[a-f0-9]{32}$/.test(key)) return { error: "missing" };
    const nextKey = key ?? crypto.randomUUID().replaceAll("-", "");
    const oldKey = nextKey === "legacy" ? "connection" : "connection:" + nextKey;
    const token = randomToken();
    const purpose = nextKey === "legacy" ? user : user + "." + nextKey;
    const secret = await seal(this.env.TOPDESK_STORAGE_PASSWORD, purpose, config);
    const tokenHash = base64url(await digest(token));
    return this.ctx.storage.transaction(async storage => {
      const records = await storage.list({ prefix: "connection" });
      if (key && !records.has(oldKey)) return { error: "missing" };
      if (Array.from(records).some(([storedKey, record]) => storedKey !== oldKey && record.url === config.url)) {
        return { error: "duplicate" };
      }
      await storage.put(oldKey, { url: config.url, id: config.id, secret, tokenHash });
      return { token: purpose + "." + token };
    });
  }

  async remove(key) {
    if (key === "legacy") return this.ctx.storage.delete("connection");
    if (/^[a-f0-9]{32}$/.test(key)) return this.ctx.storage.delete("connection:" + key);
    return false;
  }

  async resolve(user, token, key) {
    const record = await this.ctx.storage.get(key ? "connection:" + key : "connection");
    if (!record || !timingSafeEqual(await digest(token), Buffer.from(record.tokenHash, "base64url"))) return null;
    const config = await open(this.env.TOPDESK_STORAGE_PASSWORD, key ? user + "." + key : user, record.secret);
    if (!config) return null;
    return {
      TOPDESK_URL: config.url, TOPDESK_CLIENT_ID: config.id, TOPDESK_CLIENT_SECRET: config.secret
    };
  }
}
