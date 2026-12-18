import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createServer } from "./mcp.js";
import { executeWorker } from "./worker-execute.js";
import { handleSite } from "./site.js";
import { storedConnection, tenantName } from "./worker-connections.js";

export { TopdeskConnection } from "./worker-connections.js";

// Only the caller's TOPdesk credentials are in scope for this request.
function connection(headers) {
  const name = tenantName(headers.get("X-Topdesk-Environment"));
  if (!name) return null;
  const config = { TOPDESK_URL: "https://" + name + ".topdesk.net" };
  for (const key of ["Username", "Api-Key", "Bearer-Token", "Client-Id", "Client-Secret", "Allow-Writes"]) {
    const value = headers.get("X-Topdesk-" + key);
    if (value) config["TOPDESK_" + key.toUpperCase().replaceAll("-", "_")] = value;
  }
  return config;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/mcp") return handleSite(request, url, env);
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return new Response("Forbidden origin", { status: 403 });
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { Allow: "POST" } });
    }
    const token = request.headers.get("X-Topdesk-Connection-Token");
    const config = token === null ? connection(request.headers) : await storedConnection(env, token);
    if (token !== null && !config) {
      return new Response("Invalid TOPdesk connection token", { status: 401, headers: { "Cache-Control": "no-store" } });
    }
    if (!config) return new Response("Expected X-Topdesk-Environment (tenant name only)", { status: 400 });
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
