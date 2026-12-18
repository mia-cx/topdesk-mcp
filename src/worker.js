import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { DurableObject } from "cloudflare:workers";
import site from "../.svelte-kit/cloudflare/_worker.js";
import { createServer } from "./mcp.js";
import { executeWorker } from "./worker-execute.js";
import { storedConnection, tenantName, TopdeskConnectionStore } from "./worker-connections.js";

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
    if (url.pathname !== "/mcp") return site.fetch(request, env, ctx);
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return new Response("Forbidden origin", { status: 403 });
    const noContent = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    if (request.method === "GET" || request.method === "HEAD") return noContent();
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { Allow: "POST" } });
    }
    const token = request.headers.get("X-Topdesk-Connection-Token");
    const config = token === null ? connection(request.headers) : await storedConnection(env, token);
    if (token !== null && !config) {
      return new Response("Invalid TOPdesk connection token", { status: 401, headers: { "Cache-Control": "no-store" } });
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
