import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { Miniflare, Response } from "miniflare";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { parseCimdUrl, isValidRedirectUri } from "../src/oauth.js";
import { parseTenantInput } from "../src/worker-connections.js";

test("OAuth URL and tenant input validators reject unsafe values", () => {
  assert.equal(parseTenantInput("acme"), "acme");
  assert.equal(parseTenantInput("acme.topdesk.net"), "acme");
  assert.equal(parseTenantInput("https://acme.topdesk.net/"), "acme");
  assert.equal(parseTenantInput("https://acme.topdesk.net/tas"), null);
  assert.equal(parseTenantInput("https://acme.evil.invalid"), null);

  assert.equal(isValidRedirectUri("https://claude.ai/api/mcp/auth_callback"), true);
  assert.equal(isValidRedirectUri("http://127.0.0.1:4321/callback"), true);
  assert.equal(isValidRedirectUri("http://localhost:8080/cb"), true);
  assert.equal(isValidRedirectUri("cursor://anysphere.cursor-mcp/oauth/callback"), true);
  assert.equal(isValidRedirectUri("http://example.com/callback"), false);
  assert.equal(isValidRedirectUri("javascript:alert(1)"), false);
  assert.equal(isValidRedirectUri("https://claude.ai/cb#frag"), false);

  assert.ok(parseCimdUrl("https://claude.example/oauth/client-metadata.json", "https://fixture.invalid"));
  assert.equal(parseCimdUrl("https://claude.example/", "https://fixture.invalid"), null);
  assert.equal(parseCimdUrl("https://127.0.0.1/client.json", "https://fixture.invalid"), null);
  assert.equal(parseCimdUrl("https://localhost/client.json", "https://fixture.invalid"), null);
  assert.equal(parseCimdUrl("https://fixture.invalid/client.json", "https://fixture.invalid"), null);
  assert.equal(parseCimdUrl("https://claude.example/a/../b.json", "https://fixture.invalid"), null);
});

test("MCP OAuth supports discovery, CIMD, DCR, PKCE, TOPdesk token exchange, refresh, and Bearer MCP calls", async t => {
  const config = JSON.parse(readFileSync("wrangler.jsonc"));
  const modules = { "worker.js": { type: "esm", contents: readFileSync(".scratch/dist/worker.js", "utf8") } };
  for (const file of readdirSync(".scratch/dist")) {
    if (file.endsWith(".gz")) modules[file] = { type: "data", contents: readFileSync(".scratch/dist/" + file) };
  }
  const env = {
    WORKOS_API_KEY: "workos-test-key",
    WORKOS_CLIENT_ID: "client_fixture",
    WORKOS_REDIRECT_URI: "https://fixture.invalid/auth/callback",
    WORKOS_ADMIN_USER_IDS: "user_ADMIN",
    WORKOS_COOKIE_PASSWORD: "fixture-password-for-session-cookies",
    TOPDESK_STORAGE_PASSWORD: "fixture-password-for-stored-credentials"
  };
  const values = Object.fromEntries(Object.entries(env).map(([key, value]) => [key, { type: "text", value }]));
  const organizations = new Map();
  const memberships = new Map();
  const topdeskRequests = [];
  let nextId = 0;
  let tokenSeq = 0;

  const cimdUrl = "https://claude.example/oauth/client-metadata.json";
  const cimdRedirect = "https://claude.example/api/mcp/auth_callback";

  const runtime = new Miniflare({
    workers: [{
      config: {
        name: config.name,
        compatibilityDate: config.compatibility_date,
        compatibilityFlags: config.compatibility_flags,
        manifest: { mainModule: "worker.js", modules },
        exports: { TopdeskConnection: { type: "durable-object", storage: "sqlite" } },
        env: {
          LOADER: { type: "worker-loader" },
          TOPDESK_CONNECTIONS: { type: "durable-object", worker: config.name, exportName: "TopdeskConnection" },
          ...values
        }
      },
      dev: {
        outboundService: {
          type: "fetcher",
          async handler(request) {
            const url = new URL(request.url);
            if (url.href === cimdUrl) {
              return Response.json({
                client_id: cimdUrl,
                client_name: "Claude",
                redirect_uris: [cimdRedirect],
                grant_types: ["authorization_code", "refresh_token"],
                response_types: ["code"],
                token_endpoint_auth_method: "none"
              });
            }
            if (url.href === "https://bad-cimd.example/client.json") {
              return Response.json({
                client_id: "https://other.example/client.json",
                redirect_uris: ["https://bad-cimd.example/cb"]
              });
            }
            if (url.origin === "https://api.workos.com") {
              const { pathname } = url;
              if (pathname === "/user_management/authenticate") {
                return Response.json({ user: { id: "user_ADMIN", email: "admin@example.com" } });
              }
              if (pathname === "/organizations" && request.method === "POST") {
                const { name } = await request.json();
                const org = { id: "org_" + ++nextId, name };
                organizations.set(org.id, org);
                return Response.json(org);
              }
              if (pathname === "/organizations" && request.method === "GET") {
                return Response.json({ data: [...organizations.values()] });
              }
              if (pathname === "/user_management/organization_memberships" && request.method === "POST") {
                const { organization_id, user_id } = await request.json();
                const record = { id: "om_" + ++nextId, organization_id, user_id, status: "active" };
                memberships.set(record.id, record);
                return Response.json(record);
              }
              if (pathname === "/user_management/organization_memberships" && request.method === "GET") {
                return Response.json({ data: [...memberships.values()] });
              }
            }
            if (url.origin === "https://acme.topdesk.net") {
              if (url.pathname === "/oauth/token") {
                const form = new URLSearchParams(await request.text());
                topdeskRequests.push(["TOKEN", Object.fromEntries(form)]);
                assert.equal(form.get("client_id"), "td-client-id");
                assert.equal(form.get("client_secret"), "td-client-secret");
                const n = ++tokenSeq;
                return Response.json({
                  access_token: "topdesk-access-" + n,
                  refresh_token: "topdesk-refresh-" + n,
                  token_type: "Bearer",
                  expires_in: 900
                });
              }
              if (url.pathname === "/tas/api/incidents") {
                topdeskRequests.push(["API", request.method, request.headers.get("authorization")]);
                return Response.json([{ number: "I-101" }]);
              }
            }
            return new Response("Not found: " + url.href, { status: 404 });
          }
        }
      }
    }]
  });
  t.after(() => runtime.dispose());

  const origin = "https://fixture.invalid";
  const req = (path, init = {}) => runtime.dispatchFetch(origin + path, { redirect: "manual", ...init });
  const getCookie = (res, name) => res.headers.getSetCookie()
    .find(v => v.startsWith("__Host-topdesk-" + name + "="))?.split(";")[0];

  // 1. Discovery metadata & 401 challenge
  const unauthPost = await req("/mcp", { method: "POST" });
  assert.equal(unauthPost.status, 401);
  assert.match(unauthPost.headers.get("www-authenticate"), /resource_metadata="https:\/\/fixture\.invalid\/\.well-known\/oauth-protected-resource"/);

  const unauthGet = await req("/mcp", { method: "GET" });
  assert.equal(unauthGet.status, 401);

  const badBearer = await req("/mcp", { method: "POST", headers: { Authorization: "Bearer tdm_invalid" } });
  assert.equal(badBearer.status, 401);
  assert.match(badBearer.headers.get("www-authenticate"), /error="invalid_token"/);

  for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
    const res = await req(path);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    const meta = await res.json();
    assert.equal(meta.resource, origin + "/mcp");
    assert.deepEqual(meta.authorization_servers, [origin]);
  }

  const asMeta = await (await req("/.well-known/oauth-authorization-server")).json();
  assert.equal(asMeta.issuer, origin);
  assert.equal(asMeta.authorization_endpoint, origin + "/oauth/authorize");
  assert.equal(asMeta.token_endpoint, origin + "/oauth/token");
  assert.equal(asMeta.registration_endpoint, origin + "/oauth/register");
  assert.equal(asMeta.client_id_metadata_document_supported, true);
  assert.deepEqual(asMeta.code_challenge_methods_supported, ["S256"]);

  assert.equal((await req("/oauth/register", { method: "OPTIONS" })).status, 204);

  // 2. Admin adds acme.topdesk.net via /admin
  const loginRes = await req("/auth/login");
  const flowCookie = getCookie(loginRes, "flow");
  const workosState = new URL(loginRes.headers.get("location")).searchParams.get("state");
  const cbRes = await req("/auth/callback?code=ok&state=" + workosState, { headers: { Cookie: flowCookie } });
  const adminCookie = getCookie(cbRes, "admin");
  const saveRes = await req("/admin?add", {
    method: "POST",
    headers: { Accept: "text/html", Origin: origin, Cookie: adminCookie },
    body: new URLSearchParams({ url: "https://acme.topdesk.net", id: "td-client-id", secret: "td-client-secret" })
  });
  assert.equal(saveRes.status, 200);

  // Helper to run the full browser authorize -> TOPdesk -> callback flow
  async function runAuthorizeFlow({ clientId, redirectUri, state, tenant, cancel = false }) {
    const verifier = "v".repeat(48) + Math.random().toString(36).slice(2, 10);
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const authUrl = "/oauth/authorize?" + new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state,
      resource: origin + "/mcp"
    });
    const pageRes = await req(authUrl);
    assert.equal(pageRes.status, 200);
    assert.equal(pageRes.headers.get("cache-control"), "no-store");
    assert.equal(pageRes.headers.get("referrer-policy"), "same-origin");
    const html = await pageRes.text();
    const oauthCookie = getCookie(pageRes, "oauth");
    assert.ok(oauthCookie);
    const nonce = /name="nonce"\s+value="([^"]+)"/.exec(html)?.[1];
    assert.ok(nonce);

    if (cancel) {
      const cancelRes = await req("/oauth/authorize", {
        method: "POST",
        headers: { Accept: "text/html", Origin: origin, Cookie: oauthCookie },
        body: new URLSearchParams({ nonce, intent: "cancel" })
      });
      assert.equal(cancelRes.status, 302);
      return { cancelLocation: new URL(cancelRes.headers.get("location")) };
    }

    const submitRes = await req("/oauth/authorize", {
      method: "POST",
      headers: { Accept: "text/html", Origin: origin, Cookie: oauthCookie },
      body: new URLSearchParams({ nonce, tenant })
    });
    assert.equal(submitRes.status, 303);
    const updatedCookie = getCookie(submitRes, "oauth");
    assert.ok(updatedCookie);
    const topdeskAuth = new URL(submitRes.headers.get("location"));
    assert.equal(topdeskAuth.origin + topdeskAuth.pathname, "https://acme.topdesk.net/services/oauth/authorize");
    assert.equal(topdeskAuth.searchParams.get("client_id"), "td-client-id");
    assert.equal(topdeskAuth.searchParams.get("redirect_uri"), origin + "/oauth/callback");
    const upstreamState = topdeskAuth.searchParams.get("state");
    assert.ok(upstreamState);

    const callbackRes = await req("/oauth/callback?" + new URLSearchParams({
      code: "td-code-" + state,
      state: upstreamState
    }), { headers: { Cookie: updatedCookie } });
    assert.equal(callbackRes.status, 302);
    const clientCallback = new URL(callbackRes.headers.get("location"));
    assert.equal(clientCallback.origin + clientCallback.pathname, redirectUri);
    assert.equal(clientCallback.searchParams.get("state"), state);
    const code = clientCallback.searchParams.get("code");
    assert.ok(code);
    return { code, verifier, html };
  }

  // 3. CIMD full flow
  const cimd = await runAuthorizeFlow({
    clientId: cimdUrl,
    redirectUri: cimdRedirect,
    state: "claude-state",
    tenant: "acme.topdesk.net"
  });
  assert.match(cimd.html, /Claude/);

  // Wrong verifier fails PKCE and consumes code? Wait: verify wrong verifier fails, then run fresh flow for valid exchange
  const badPkce = await runAuthorizeFlow({
    clientId: cimdUrl,
    redirectUri: cimdRedirect,
    state: "bad-pkce",
    tenant: "acme"
  });
  const badPkceRes = await req("/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: badPkce.code,
      redirect_uri: cimdRedirect,
      client_id: cimdUrl,
      code_verifier: "x".repeat(48)
    })
  });
  assert.equal(badPkceRes.status, 400);
  assert.equal((await badPkceRes.json()).error, "invalid_grant");

  // Valid CIMD token exchange
  const tokenRes = await req("/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: cimd.code,
      redirect_uri: cimdRedirect,
      client_id: cimdUrl,
      code_verifier: cimd.verifier,
      resource: origin + "/mcp"
    })
  });
  assert.equal(tokenRes.status, 200);
  const cimdTokens = await tokenRes.json();
  assert.match(cimdTokens.access_token, /^tdm_/);
  assert.match(cimdTokens.refresh_token, /^tdr_/);
  assert.equal(cimdTokens.token_type, "Bearer");
  assert.equal(cimdTokens.expires_in, 900);

  // Single-use code replay rejected
  const replayRes = await req("/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: cimd.code,
      redirect_uri: cimdRedirect,
      client_id: cimdUrl,
      code_verifier: cimd.verifier
    })
  });
  assert.equal(replayRes.status, 400);
  assert.equal((await replayRes.json()).error, "invalid_grant");

  // Use CIMD Bearer token with real MCP SDK client
  const mcpUrl = new URL("/mcp", await runtime.ready);
  const mcpClient = new Client({ name: "claude", version: "1" });
  await mcpClient.connect(new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: { headers: { Authorization: "Bearer " + cimdTokens.access_token } }
  }));
  t.after(() => mcpClient.close());
  const { tools } = await mcpClient.listTools();
  assert.deepEqual(tools.map(tool => tool.name), ["search", "call", "execute"]);
  const callRes = await mcpClient.callTool({ name: "call", arguments: { operation: "GET /tas/api/incidents" } });
  assert.equal(callRes.isError, false, callRes.content[0].text);
  assert.equal(JSON.parse(callRes.content[0].text).data[0].number, "I-101");
  const writeBlocked = await mcpClient.callTool({ name: "call", arguments: { operation: "POST /tas/api/incidents", body: {} } });
  assert.equal(writeBlocked.isError, true);
  assert.match(writeBlocked.content[0].text, /Read-only mode/);

  // Refresh token flow
  const refreshRes = await req("/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: cimdTokens.refresh_token,
      client_id: cimdUrl
    })
  });
  assert.equal(refreshRes.status, 200);
  const refreshed = await refreshRes.json();
  assert.match(refreshed.access_token, /^tdm_/);
  assert.notEqual(refreshed.access_token, cimdTokens.access_token);

  // 4. DCR public + confidential flows
  const badDcr = await req("/oauth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ redirect_uris: ["javascript:alert(1)"] })
  });
  assert.equal(badDcr.status, 400);

  const dcrRes = await req("/oauth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Confidential MCP",
      redirect_uris: ["http://127.0.0.1:4321/callback"],
      token_endpoint_auth_method: "client_secret_basic"
    })
  });
  assert.equal(dcrRes.status, 201);
  const dcrClient = await dcrRes.json();
  assert.match(dcrClient.client_id, /^dcr_/);
  assert.ok(dcrClient.client_secret);

  const dcrFlow = await runAuthorizeFlow({
    clientId: dcrClient.client_id,
    redirectUri: "http://127.0.0.1:4321/callback",
    state: "dcr-state",
    tenant: "https://acme.topdesk.net"
  });

  // Wrong basic auth secret fails
  const wrongSecret = await req("/oauth/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: "Basic " + Buffer.from(dcrClient.client_id + ":wrong").toString("base64")
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: dcrFlow.code,
      redirect_uri: "http://127.0.0.1:4321/callback",
      code_verifier: dcrFlow.verifier
    })
  });
  assert.equal(wrongSecret.status, 401);

  // Fresh DCR flow with valid Basic auth succeeds
  const dcrFlow2 = await runAuthorizeFlow({
    clientId: dcrClient.client_id,
    redirectUri: "http://127.0.0.1:4321/callback",
    state: "dcr-state-2",
    tenant: "acme"
  });
  const dcrTokenRes = await req("/oauth/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: "Basic " + Buffer.from(dcrClient.client_id + ":" + dcrClient.client_secret).toString("base64")
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: dcrFlow2.code,
      redirect_uri: "http://127.0.0.1:4321/callback",
      code_verifier: dcrFlow2.verifier
    })
  });
  assert.equal(dcrTokenRes.status, 200);
  const dcrTokens = await dcrTokenRes.json();
  assert.match(dcrTokens.access_token, /^tdm_/);

  // 5. Authorize error & cancel paths
  const badCimdAuth = await req("/oauth/authorize?" + new URLSearchParams({
    response_type: "code",
    client_id: "https://bad-cimd.example/client.json",
    redirect_uri: "https://bad-cimd.example/cb",
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256"
  }));
  assert.equal(badCimdAuth.status, 400);

  const badRedirect = await req("/oauth/authorize?" + new URLSearchParams({
    response_type: "code",
    client_id: cimdUrl,
    redirect_uri: "https://evil.example/cb",
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256"
  }));
  assert.equal(badRedirect.status, 400);

  const noPkce = await req("/oauth/authorize?" + new URLSearchParams({
    response_type: "code",
    client_id: cimdUrl,
    redirect_uri: cimdRedirect,
    state: "s1"
  }));
  assert.equal(noPkce.status, 302);
  const noPkceLoc = new URL(noPkce.headers.get("location"));
  assert.equal(noPkceLoc.searchParams.get("error"), "invalid_request");
  assert.equal(noPkceLoc.searchParams.get("state"), "s1");

  const cancelled = await runAuthorizeFlow({
    clientId: cimdUrl,
    redirectUri: cimdRedirect,
    state: "cancel-state",
    tenant: "acme",
    cancel: true
  });
  assert.equal(cancelled.cancelLocation.searchParams.get("error"), "access_denied");
  assert.equal(cancelled.cancelLocation.searchParams.get("state"), "cancel-state");

  assert.ok(topdeskRequests.some(([kind, method, auth]) => kind === "API" && method === "GET" && auth === "Bearer topdesk-access-1"));
});
