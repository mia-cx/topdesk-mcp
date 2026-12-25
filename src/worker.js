import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { DurableObject } from "cloudflare:workers";
import { AuditLog } from "./audit-log.js";
import site from "../.svelte-kit/cloudflare/_worker.js";
import { Fault } from "./fault.js";
import { KnowledgeIndex } from "./knowledge-index.js";
import { createServer } from "./mcp.js";
import {
  authorizationServerMetadata,
  handleOAuthCallback,
  handleRegister,
  handleToken,
  oauthPreflight,
  protectedResourceMetadata,
  unauthorizedResponse,
  verifyAccessToken
} from "./oauth.js";
import { connectionMonitor, monitorObject, monitorWorker, reportFor, stopReports } from "./monitoring.js";
import { connectionLimits, limitSignIn } from "./rate-limits.js";
import { ReadCache } from "./read-cache.js";
import { RecordTurns } from "./record-turns.js";
import { SettingsStore } from "./settings-store.js";
import { FieldNames } from "./field-names.js";
import { ModuleFinder } from "./modules.js";
import { executeWorker } from "./worker-execute.js";
import { knowledgeIndex, orgStore, storageReady, storedConnection, tenantName, TopdeskConnectionStore } from "./worker-connections.js";
import { TopdeskSessions } from "./topdesk-sessions.js";
import { WorkosCopy } from "./workos-copy.js";
import { ZeroRetention } from "./zero-retention.js";

/**
 * One object per organisation holds its connections, custom settings and audit log. One per TOPdesk tenant,
 * from `tenantReads`, caches its reads and lets changes to one record take turns. One per organisation and tenant, from `knowledgeIndex`, holds its semantic search index.
 * One per user and one per organisation keep a copy of what WorkOS says about them, see `WorkosCopy`.
 */
class ConnectionObject extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.retention = new ZeroRetention(ctx);
    this.store = new TopdeskConnectionStore(ctx, env, this.retention);
    this.sessions = new TopdeskSessions(this.store);
    this.modules = new ModuleFinder(ctx, this.store, this.sessions);
    this.names = new FieldNames(ctx, this.store, this.sessions);
    this.reads = new ReadCache();
    this.turns = new RecordTurns();
    this.audit = new AuditLog(ctx, this.retention);
    this.knowledge = new KnowledgeIndex(ctx, env);
    this.workos = new WorkosCopy(ctx);
    this.settings = new SettingsStore(ctx);
    ctx.blockConcurrencyWhile(() => Promise.all([this.retention.loadZeroRetention(), this.knowledge.loadKnowledge()]));
  }

  /**
   * Turns zero data retention on or off for this organisation. Turning it on deletes the audit log. Storage
   * makes both changes or neither, because nothing is awaited in between. The counts of found items follow.
   */
  async changeZeroRetention(on) {
    const saved = this.retention.setZeroRetention(on);
    if (on) this.audit.clearAudit();
    await saved;
    if (on) await this.store.forgetFoundItems();
  }

  async alarm() {
    await prepareReports(this);
    if (await this.knowledge.continueKnowledge() || await this.workos.expireWorkos()) return;
    await this.audit.purgeAudit();
  }
}

/** Labels what this object reports with its organisation, or keeps it out of Sentry. Only an index knows its organisation. */
async function prepareReports({ knowledge, retention }) {
  const { orgId } = knowledge;
  if (orgId ? await knowledge.organisationKeepsNothing() : retention.on) stopReports();
  else if (orgId) reportFor(orgId);
}

// Expose every method of these parts over Durable Object RPC.
const parts = {
  store: TopdeskConnectionStore, reads: ReadCache, audit: AuditLog, knowledge: KnowledgeIndex, retention: ZeroRetention,
  workos: WorkosCopy, settings: SettingsStore, turns: RecordTurns,
  sessions: TopdeskSessions, modules: ModuleFinder, names: FieldNames
};
for (const [part, { prototype }] of Object.entries(parts)) {
  for (const name of Object.getOwnPropertyNames(prototype)) {
    if (name === "constructor") continue;
    ConnectionObject.prototype[name] = async function (...args) {
      await prepareReports(this);
      return this[part][name](...args);
    };
  }
}

export const TopdeskConnection = monitorObject(ConnectionObject);

/** The read cache every environment and user of a TOPdesk tenant shares, so a write by one refreshes all. */
function tenantReads(env, config) {
  return config && env.TOPDESK_CONNECTIONS?.getByName("reads:" + new URL(config.TOPDESK_URL).host);
}

/**
 * The organisation's audit log for one MCP request, see `audited`. `flush` stores the entries passed to `add`.
 * With `zeroRetention`, `add` drops them right away, so that they stay out of a log that an admin turns on
 * before the request ends. `start` still asks the organisation, which refuses changes while it's being deleted.
 */
function auditLog(env, { orgId, envId, ...who }, zeroRetention) {
  const store = orgStore(env, orgId);
  const added = [];
  const report = error => console.error(new Fault("Audit log failed", { cause: error }));
  return {
    add: entry => zeroRetention || added.push({ ...who, ...entry, at: Date.now() }),
    async start(entry) {
      const ids = await store.recordAudit([{ ...who, ...entry }]).catch(report);
      if (!ids) throw new Error("Couldn't write to the audit log, so nothing was changed. Try again later.");
      return ids[0];
    },
    finish: (id, outcome, target) => store.settleAudit(id, outcome, target).catch(report),
    flush: async () => added.length && store.recordAudit(added).catch(report)
  };
}

// Only the caller's TOPdesk credentials are in scope for this request.
function connection(headers) {
  const name = tenantName(headers.get("X-Topdesk-Environment"));
  if (!name) return null;
  const config = { TOPDESK_URL: "https://" + name + ".topdesk.net" };
  for (const key of ["Username", "Api-Key", "Bearer-Token", "Client-Id", "Client-Secret", "Allow-Writes"]) {
    const value = headers.get("X-Topdesk-" + key);
    if (value) config["TOPDESK_" + key.toUpperCase().replaceAll("-", "_")] = value;
  }
  const { TOPDESK_BEARER_TOKEN, TOPDESK_USERNAME, TOPDESK_API_KEY, TOPDESK_CLIENT_ID, TOPDESK_CLIENT_SECRET } = config;
  return TOPDESK_BEARER_TOKEN || (TOPDESK_USERNAME && TOPDESK_API_KEY) ||
    (TOPDESK_CLIENT_ID && TOPDESK_CLIENT_SECRET) ? config : null;
}

export default monitorWorker({
  async fetch(request, env, ctx) {
    const response = await route(request, env, ctx);
    // NOINDEX keeps a deployment such as staging out of search results, pages and endpoints alike.
    if (!env.NOINDEX) return response;
    const result = new Response(response.body, response);
    result.headers.set("X-Robots-Tag", "noindex");
    return result;
  }
});

const signInPaths = new Set(["/oauth/register", "/oauth/token", "/oauth/callback", "/auth/login", "/auth/callback"]);

/** Serves OAuth endpoints and `/mcp` directly and everything else through SvelteKit. */
async function route(request, env, ctx) {
  const url = new URL(request.url);
  if (url.pathname === "/.well-known/oauth-protected-resource" ||
      url.pathname === "/.well-known/oauth-protected-resource/mcp") {
    if (request.method === "OPTIONS") return oauthPreflight();
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET, OPTIONS" } });
    return protectedResourceMetadata(url.origin);
  }
  if (url.pathname === "/.well-known/oauth-authorization-server" ||
      url.pathname === "/.well-known/openid-configuration") {
    if (request.method === "OPTIONS") return oauthPreflight();
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET, OPTIONS" } });
    return authorizationServerMetadata(url.origin);
  }
  if (signInPaths.has(url.pathname) && request.method !== "OPTIONS") {
    const refusal = await limitSignIn(env, request, url);
    if (refusal) return refusal;
  }
  if (url.pathname === "/oauth/register") return handleRegister(request, env);
  if (url.pathname === "/oauth/token") return handleToken(request, env, url);
  if (url.pathname === "/oauth/callback") return handleOAuthCallback(request, env, url);
  if (url.pathname !== "/mcp") return site.fetch(request, env, ctx);
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) return new Response("Forbidden origin", { status: 403 });
  const noContent = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  const authorization = request.headers.get("Authorization");
  const token = request.headers.get("X-Topdesk-Connection-Token");
  const environment = request.headers.get("X-Topdesk-Environment");
  let config = null;
  // Direct credentials belong to no organisation, so there's no log for them.
  let actor = null;
  let knowledge = null;
  let settings = [];
  let redactions = {};
  let instructions = "";
  let zeroRetention = false;
  let others = [];
  if (authorization !== null) {
    ({ config, actor, knowledge, settings, redactions, instructions, zeroRetention, others } = await verifyAccessToken(
      env, authorization, url.origin, promise => ctx.waitUntil(promise)) ?? {});
    if (!config) return unauthorizedResponse(url.origin, "invalid_token");
  } else if (token !== null) {
    ({ config, actor, knowledge, settings, redactions, instructions, zeroRetention } = await storedConnection(env, token) ?? {});
    if (zeroRetention) stopReports();
    if (!config) {
      return new Response("Invalid TOPdesk connection token", { status: 401, headers: { "Cache-Control": "no-store" } });
    }
  } else if (environment !== null) {
    config = connection(request.headers);
  } else if (storageReady(env)) {
    return unauthorizedResponse(url.origin);
  }
  if (request.method === "GET" || request.method === "HEAD") return noContent();
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }
  if (!config && (!request.body || request.headers.get("Content-Length") === "0")) return noContent();
  const limits = connectionLimits(env, request, actor);
  const refusal = await limits.refusal();
  if (refusal) return refusal;
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, enableJsonResponse: true
  });
  const log = actor && auditLog(env, actor, zeroRetention);
  const monitor = connectionMonitor(actor, config, Boolean(knowledge));
  const shared = others.map(({ name, config, actor }) => ({
    name, env: config, log: auditLog(env, actor, zeroRetention), send: connectionLimits(env, request, actor).send,
    monitor: { ...monitor, report: (error, call) => monitor.report(error, { ...call, mode: actor.mode }) }
  }));
  const server = createServer(config, executeWorker.bind(null, env.LOADER), {
    cache: tenantReads(env, config), turns: tenantReads(env, config), log, send: limits.send, monitor, others: shared,
    settings, redactions, customInstructions: instructions, keepAlive: promise => ctx.waitUntil(promise),
    knowledgeSearch: knowledge && {
      search: query => knowledgeIndex(env, knowledge).searchKnowledge(query).catch(error => {
        // Titles can still be searched without the index.
        console.error(new Fault("Semantic search failed", { cause: error }));
        return null;
      }),
      count: items => zeroRetention || ctx.waitUntil(knowledgeIndex(env, knowledge).countFound(items)
        .catch(error => console.error(new Fault("Counting found knowledge items failed", { cause: error }))))
    }
  });
  await server.connect(transport);
  try {
    const response = await transport.handleRequest(request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } finally {
    await server.close();
    for (const { log: entries } of [{ log }, ...shared]) if (entries) ctx.waitUntil(entries.flush());
  }
}
