import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { Miniflare, Response } from "miniflare";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

test("WorkOS admins can save a private, read-only TOPdesk connection for MCP", async t => {
  const config = JSON.parse(readFileSync("wrangler.jsonc"));
  const modules = { "worker.js": { type: "esm", contents: readFileSync(".scratch/dist/worker.js", "utf8") } };
  for (const file of readdirSync(".scratch/dist")) {
    if (file.endsWith(".gz")) modules[file] = { type: "data", contents: readFileSync(".scratch/dist/" + file) };
  }
  const env = {
    WORKOS_API_KEY: "workos-test-key",
    WORKOS_CLIENT_ID: "client_fixture",
    WORKOS_REDIRECT_URI: "https://fixture.invalid/auth/callback",
    WORKOS_ADMIN_USER_IDS: "user_ADMIN, user_OTHERADMIN",
    WORKOS_COOKIE_PASSWORD: "fixture-password-for-session-cookies",
    TOPDESK_STORAGE_PASSWORD: "fixture-password-for-stored-credentials"
  };
  const values = Object.fromEntries(Object.entries(env).map(([key, value]) => [key, { type: "text", value }]));
  const sent = [];
  const runtime = new Miniflare({
    workers: [{
      config: {
        name: config.name,
        compatibilityDate: config.compatibility_date,
        compatibilityFlags: config.compatibility_flags,
        manifest: { mainModule: "worker.js", modules },
        exports: { TopdeskConnection: { type: "durable-object", storage: "sqlite" } },
        env: {
          ...values,
          TOPDESK_CONNECTIONS: { type: "durable-object", worker: config.name, exportName: "TopdeskConnection" }
        }
      },
      dev: {
        outboundService: {
          type: "fetcher",
          async handler(request) {
            if (request.url === "https://api.workos.com/user_management/authenticate") {
              const data = await request.json();
              sent.push(data);
              const suffix = data.code === "approved" ? "ADMIN" : data.code === "other-admin" ? "OTHERADMIN" : "MEMBER";
              return Response.json({ user: { id: "user_" + suffix } });
            }
            sent.push([request.method, request.url, request.headers.get("authorization"), await request.text()]);
            if (request.url === "https://fixture.topdesk.net/oauth/token") {
              return Response.json({ access_token: "topdesk-access-token", expires_in: 1800 });
            }
            return Response.json([{ number: "I-42" }]);
          }
        }
      }
    }]
  });
  t.after(() => runtime.dispose());
  const origin = "https://fixture.invalid";
  const request = (path, options) => runtime.dispatchFetch(origin + path, { ...options, redirect: "manual" });
  const cookie = (response, name) => response.headers.getSetCookie()
    .find(value => value.startsWith("__Host-topdesk-" + name + "="))?.split(";")[0];
  const post = (path, session, body, from = origin) =>
    request(path, { method: "POST", headers: { Accept: "text/html", Origin: from, Cookie: session ?? "" }, body });
  const form = new URLSearchParams({ url: "https://fixture.topdesk.net", id: "fixture-client", secret: "fixture-secret" });
  const home = await (await request("/")).text();
  assert.match(home, /Open admin setup/);
  assert.match(home, /X-Topdesk-Connection-Token/);
  assert.doesNotMatch(home, /X-Topdesk-Client-Secret/);
  assert.match(await (await request("/admin")).text(), /Sign in with WorkOS/);
  assert.equal((await post("/admin", null, form)).status, 401);
  assert.equal((await request("/mcp", { method: "POST" })).status, 400);

  async function login(code) {
    const loginResponse = await request("/auth/login");
    assert.equal(loginResponse.status, 303);
    const authorize = new URL(loginResponse.headers.get("location"));
    assert.equal(authorize.origin + authorize.pathname, "https://api.workos.com/user_management/authorize");
    assert.equal(authorize.searchParams.get("provider"), "authkit");
    assert.equal(authorize.searchParams.get("redirect_uri"), env.WORKOS_REDIRECT_URI);
    assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
    assert.match(loginResponse.headers.get("Set-Cookie"), /Secure; HttpOnly; SameSite=Lax/);
    const headers = { Cookie: cookie(loginResponse, "flow") };
    const state = authorize.searchParams.get("state");
    const callback = "/auth/callback?code=" + code + "&state=";
    const before = sent.length;
    assert.equal((await request(callback + "bad", { headers })).status, 400);
    assert.equal(sent.length, before);
    const result = await request(callback + state, { headers });
    assert.equal(result.status, code === "denied" ? 403 : 303);
    const exchange = sent.pop();
    assert.deepEqual(exchange, {
      grant_type: "authorization_code", client_id: env.WORKOS_CLIENT_ID, client_secret: env.WORKOS_API_KEY,
      code, code_verifier: exchange.code_verifier
    });
    assert.equal(createHash("sha256").update(exchange.code_verifier).digest("base64url"),
      authorize.searchParams.get("code_challenge"));
    return result;
  }

  const denied = await login("denied");
  assert.equal(cookie(denied, "admin"), undefined);
  const approved = await login("approved");
  assert.equal(approved.headers.get("Location"), "/admin");
  const session = cookie(approved, "admin");
  assert.ok(session);
  const adminPage = await request("/admin", { headers: { Cookie: session } });
  assert.equal(adminPage.headers.get("Referrer-Policy"), "same-origin");
  assert.equal((await post("/admin", session, form, "https://other.invalid")).status, 403);
  for (const url of ["https://other.invalid", "https://fixture.topdesk.net.evil.invalid", "https://fixture.topdesk.net/path"]) {
    assert.equal((await post("/admin", session, new URLSearchParams({ ...Object.fromEntries(form), url }))).status, 400);
  }
  async function save(path = "/admin?add", fields = form) {
    const response = await post(path, session, fields);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const html = await response.text();
    assert.doesNotMatch(html, /fixture-secret/);
    const match = html.match(/user_ADMIN\.[a-f0-9]{32}\.[\w-]{43}/);
    assert.ok(match);
    return match[0];
  }
  const token = await save();
  const key = token.split(".")[1];
  const second = await save("/admin?add", new URLSearchParams({ url: "https://another.topdesk.net", id: "another-client", secret: "another-secret" }));
  assert.equal((await post("/admin?add", session, form)).status, 409);
  const dashboard = await (await request("/admin", { headers: { Cookie: session } })).text();
  const environments = Array.from(dashboard.matchAll(/aria-label="Edit ([^"]+)"/g), ([, url]) => url);
  assert.deepEqual(environments, ["https://another.topdesk.net", form.get("url")]);
  const edit = await (await request("/admin?edit=" + key, { headers: { Cookie: session } })).text();
  assert.match(edit, /value="https:\/\/fixture\.topdesk\.net"/);
  assert.match(edit, /<form method="POST" autocomplete="off"/);
  assert.match(edit, /<input name="secret" type="password" autocomplete="new-password" data-1p-ignore(?:="[^"]*")? data-lpignore="true"/);
  assert.doesNotMatch(edit, /fixture-secret/);
  assert.doesNotMatch(dashboard, /fixture-secret|user_ADMIN\./);
  const other = cookie(await login("other-admin"), "admin");
  assert.doesNotMatch(await (await request("/admin", { headers: { Cookie: other } })).text(), /fixture-client/);
  const removal = new URLSearchParams({ intent: "delete", key });
  assert.equal((await post("/admin", other, removal)).status, 404);

  const mcpURL = new URL("/mcp", await runtime.ready);
  const client = new Client({ name: "admin-connection-test", version: "1" });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(mcpURL, { requestInit: { headers: {
    "X-Topdesk-Connection-Token": token, "X-Topdesk-Environment": "other", "X-Topdesk-Allow-Writes": "true"
  } } }));
  const response = await client.callTool({ name: "call", arguments: { operation: "GET /tas/api/incidents" } });
  assert.equal(response.isError, false, response.content[0].text);
  assert.match(response.content[0].text, /I-42/);
  const write = await client.callTool({ name: "call", arguments: { operation: "POST /tas/api/incidents", body: {} } });
  assert.equal(write.isError, true);
  assert.deepEqual(sent, [
    ["POST", "https://fixture.topdesk.net/oauth/token", null,
      "grant_type=client_credentials&client_id=fixture-client&client_secret=fixture-secret"],
    ["GET", "https://fixture.topdesk.net/tas/api/incidents", "Bearer topdesk-access-token", ""]
  ]);
  const attempt = token => request("/mcp", {
    method: "POST", headers: { "X-Topdesk-Connection-Token": token, "X-Topdesk-Environment": "other" }
  });
  assert.equal((await attempt(token.replace("user_ADMIN", "user_OTHERADMIN"))).status, 401);
  const rotated = await save("/admin?edit=" + key, new URLSearchParams({ ...Object.fromEntries(form), key }));
  assert.notEqual(rotated, token);
  assert.equal((await attempt(token)).status, 401);
  const confirmation = await (await request("/admin?delete=" + key, { headers: { Cookie: session } })).text();
  assert.match(confirmation, /Delete https:\/\/fixture\.topdesk\.net\?/);
  assert.equal((await post("/admin?delete=" + key, session, removal)).status, 303);
  assert.equal((await attempt(rotated)).status, 401);
  assert.notEqual((await attempt(second)).status, 401);
  assert.match((await post("/auth/logout", session)).headers.get("Set-Cookie"), /Max-Age=0/);
});
