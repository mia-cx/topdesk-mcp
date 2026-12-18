import { timingSafeEqual } from "node:crypto";
import { base64url, digest, open, randomToken, seal } from "./sealed.js";
import { isAdmin, listOrganizations, orgId } from "./workos.js";

export function tenantName(name) {
  return typeof name === "string" && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(name) ? name : null;
}

export function tenantNameFromUrl(origin) {
  const url = URL.parse(origin);
  if (!url || !url.hostname.endsWith(".topdesk.net")) return null;
  const name = tenantName(url.hostname.slice(0, -".topdesk.net".length));
  return name && url.href === "https://" + name.toLowerCase() + ".topdesk.net/" ? name.toLowerCase() : null;
}

export function parseTenantInput(input) {
  if (typeof input !== "string") return null;
  const trimmed = input.trim().toLowerCase().replace(/\/+$/, "");
  if (!trimmed) return null;
  if (trimmed.includes("://")) return tenantNameFromUrl(trimmed);
  if (trimmed.endsWith(".topdesk.net")) {
    return tenantName(trimmed.slice(0, -".topdesk.net".length));
  }
  return tenantName(trimmed);
}

export function storageReady(env) {
  return Boolean(env.TOPDESK_CONNECTIONS && env.TOPDESK_STORAGE_PASSWORD?.length >= 32);
}

export function orgStore(env, organizationId) {
  return env.TOPDESK_CONNECTIONS.getByName(organizationId);
}

export function tenantStore(env, name) {
  return env.TOPDESK_CONNECTIONS.getByName("tenant:" + name.toLowerCase());
}

export function linkTenant(env, name, organizationId) {
  return tenantStore(env, name).linkTenantOrg(organizationId);
}

export function unlinkTenant(env, name, organizationId) {
  return tenantStore(env, name).unlinkTenantOrg(organizationId);
}

export async function lookupTenantCredentials(env, name) {
  const normalized = tenantName(name)?.toLowerCase();
  if (!normalized || !storageReady(env)) return null;
  const expectedUrl = "https://" + normalized + ".topdesk.net";
  const orgIds = await tenantStore(env, normalized).getTenantOrgs();
  for (let i = orgIds.length - 1; i >= 0; i--) {
    const id = orgIds[i];
    if (!orgId.test(id)) continue;
    const creds = await orgStore(env, id).getOrgCredentials(id);
    if (creds && creds.TOPDESK_URL === expectedUrl) return creds;
  }
  if (!env.WORKOS_API_KEY) return null;
  try {
    const organizations = await listOrganizations(env);
    const ordered = [
      ...organizations.filter(org => org.name?.toLowerCase() === normalized + ".topdesk.net"),
      ...organizations.filter(org => org.name?.toLowerCase() !== normalized + ".topdesk.net")
    ];
    for (const org of ordered) {
      if (typeof org?.id !== "string" || !orgId.test(org.id)) continue;
      const creds = await orgStore(env, org.id).getOrgCredentials(org.id);
      if (creds && creds.TOPDESK_URL === expectedUrl) {
        await linkTenant(env, normalized, org.id);
        return creds;
      }
    }
  } catch {
    return null;
  }
  return null;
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

  async getTenantOrgs() {
    const orgs = await this.ctx.storage.get("tenantOrgs");
    return Array.isArray(orgs) ? orgs : [];
  }

  async linkTenantOrg(orgId) {
    return this.ctx.storage.transaction(async storage => {
      const current = await storage.get("tenantOrgs");
      const next = (Array.isArray(current) ? current : []).filter(id => id !== orgId);
      next.push(orgId);
      await storage.put("tenantOrgs", next);
    });
  }

  async unlinkTenantOrg(orgId) {
    return this.ctx.storage.transaction(async storage => {
      const current = await storage.get("tenantOrgs");
      if (!Array.isArray(current)) return;
      const next = current.filter(id => id !== orgId);
      if (next.length) await storage.put("tenantOrgs", next);
      else await storage.delete("tenantOrgs");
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
