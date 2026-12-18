import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { DurableObject } from "cloudflare:workers";
import site from "../.svelte-kit/cloudflare/_worker.js";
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
import { executeWorker } from "./worker-execute.js";
import { storageReady, storedConnection, tenantName, TopdeskConnectionStore } from "./worker-connections.js";

export class TopdeskConnection extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.store = new TopdeskConnectionStore(ctx, env);
  }
  getOrg() { return this.store.getOrg(); }
  saveOrg(orgId, ownerUserId, config, editing) { return this.store.saveOrg(orgId, ownerUserId, config, editing); }
  removeOrg() { return this.store.removeOrg(); }
  resolveOrg(orgId, token) { return this.store.resolveOrg(orgId, token); }
  resolve(user, token, key) { return this.store.resolve(user, token, key); }
  getOrgCredentials(orgId) { return this.store.getOrgCredentials(orgId); }
  saveUserToken(orgId, userId, tokenData) { return this.store.saveUserToken(orgId, userId, tokenData); }
  updateUserToken(orgId, userId, expectedSessionId, tokenData) { return this.store.updateUserToken(orgId, userId, expectedSessionId, tokenData); }
  getUserToken(orgId, userId) { return this.store.getUserToken(orgId, userId); }
  hasUserToken(userId) { return this.store.hasUserToken(userId); }
  deleteUserToken(userId, expectedSessionId) { return this.store.deleteUserToken(userId, expectedSessionId); }
  saveOAuthClient(record) { return this.store.saveOAuthClient(record); }
  getOAuthClient() { return this.store.getOAuthClient(); }
  saveOAuthCode(sealedPayload, expiresAt) { return this.store.saveOAuthCode(sealedPayload, expiresAt); }
  consumeOAuthCode() { return this.store.consumeOAuthCode(); }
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

export default {
  async fetch(request, env, ctx) {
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
    if (authorization !== null) {
      config = await verifyAccessToken(env, authorization);
      if (!config) return unauthorizedResponse(url.origin, "invalid_token");
    } else if (token !== null) {
      config = await storedConnection(env, token);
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
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true
    });
    const server = createServer(config, (code, call, signal) => executeWorker(env.LOADER, code, call, signal));
    await server.connect(transport);
    try {
      const response = await transport.handleRequest(request);
      response.headers.set("Cache-Control", "no-store");
      return response;
    } finally {
      await server.close();
    }
  }
};
