import { DurableObject } from "cloudflare:workers";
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
  const match = /^(user_[a-z0-9]{1,64})\.([\w-]{43})$/i.exec(token);
  if (!match || !storageReady(env) || !isAdmin(env, match[1])) return null;
  return connectionStore(env, match[1]).resolve(match[1], match[2]);
}

export class TopdeskConnection extends DurableObject {
  async details() {
    const record = await this.ctx.storage.get("connection");
    return record ? { url: record.url, id: record.id } : null;
  }

  async save(user, config) {
    const token = randomToken();
    const secret = await seal(this.env.TOPDESK_STORAGE_PASSWORD, user, config);
    await this.ctx.storage.put("connection", {
      url: config.url, id: config.id, secret, tokenHash: base64url(await digest(token))
    });
    return user + "." + token;
  }

  async remove() {
    await this.ctx.storage.delete("connection");
  }

  async resolve(user, token) {
    const record = await this.ctx.storage.get("connection");
    if (!record || !timingSafeEqual(await digest(token), Buffer.from(record.tokenHash, "base64url"))) return null;
    const config = await open(this.env.TOPDESK_STORAGE_PASSWORD, user, record.secret);
    if (!config) return null;
    return {
      TOPDESK_URL: config.url, TOPDESK_CLIENT_ID: config.id, TOPDESK_CLIENT_SECRET: config.secret
    };
  }
}
