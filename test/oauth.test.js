import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Miniflare, Response } from "miniflare";
import { isValidRedirectUri, parseCimdUrl } from "../src/oauth.js";

function pkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

test("OAuth URL validators reject unsafe values", () => {
  assert.equal(isValidRedirectUri("https://claude.ai/api/mcp/auth_callback"), true);
  assert.equal(isValidRedirectUri("http://127.0.0.1:8787/callback"), true);
  assert.equal(isValidRedirectUri("http://localhost:3000/cb"), true);
  assert.equal(isValidRedirectUri("cursor://anysphere.cursor-mcp/oauth/callback"), true);
  assert.equal(isValidRedirectUri("http://example.com/cb"), false);
  assert.equal(isValidRedirectUri("https://claude.ai/cb#frag"), false);
  assert.equal(isValidRedirectUri("javascript:alert(1)"), false);
  assert.equal(isValidRedirectUri("data:text/html,hi"), false);

  assert.ok(parseCimdUrl("https://claude.ai/oauth/client-metadata.json", "https://topdesk.mcp.mia.cx"));
  assert.equal(parseCimdUrl("http://claude.ai/oauth/client.json", "https://topdesk.mcp.mia.cx"), null);
  assert.equal(parseCimdUrl("https://claude.ai/", "https://topdesk.mcp.mia.cx"), null);
  assert.equal(parseCimdUrl("https://topdesk.mcp.mia.cx/client.json", "https://topdesk.mcp.mia.cx"), null);
  assert.equal(parseCimdUrl("https://localhost/client.json", "https://topdesk.mcp.mia.cx"), null);
  assert.equal(parseCimdUrl("https://127.0.0.1/client.json", "https://topdesk.mcp.mia.cx"), null);
  assert.equal(parseCimdUrl("https://[::1]/client.json", "https://topdesk.mcp.mia.cx"), null);
  assert.equal(parseCimdUrl("https://user:pass@claude.ai/client.json", "https://topdesk.mcp.mia.cx"), null);
});

test("WorkOS MCP OAuth (CIMD + DCR) and dashboard TOPdesk sign-in work end to end", async t => {
  const origin = "https://fixture.invalid";
  const env = {
    WORKOS_API_KEY: "sk_test_fixture",
    WORKOS_CLIENT_ID: "client_fixture",
    WORKOS_REDIRECT_URI: origin + "/auth/callback",
    WORKOS_COOKIE_PASSWORD: "0123456789abcdef0123456789abcdef",
    WORKOS_ADMIN_USER_IDS: "user_admin",
    TOPDESK_STORAGE_PASSWORD: "fedcba9876543210fedcba9876543210"
  };

  const users = {
    admin: { id: "user_admin", email: "admin@example.com" },
    member: { id: "user_member", email: "member@example.com" }
  };
  const organizations = new Map();
  const memberships = new Map();
  const topdeskCalls = [];
  let nextId = 1;
  let nextTopdeskTokenExpiresIn = 3600;
  let refreshCount = 0;

  const cimdClientId = "https://client.example.com/oauth/client-metadata.json";
  const cimdRedirect = "https://client.example.com/oauth/callback";
  const cimdDoc = {
    client_id: cimdClientId,
    client_name: "Claude Desktop",
    redirect_uris: [cimdRedirect],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none"
  };

  const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
  const modules = { "worker.js": { type: "esm", contents: readFileSync(".scratch/dist/worker.js", "utf8") } };
  for (const file of readdirSync(".scratch/dist")) {
    if (file.endsWith(".gz")) modules[file] = { type: "data", contents: readFileSync(".scratch/dist/" + file) };
  }
  const values = Object.fromEntries(Object.entries(env).map(([key, value]) => [key, { type: "text", value }]));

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
      const url = new URL(request.url);
      if (url.href === cimdClientId) {
        return new Response(JSON.stringify(cimdDoc), {
          headers: { "Content-Type": "application/json" }
        });
      }
      if (url.origin === "https://api.workos.com") {
        if (url.pathname === "/user_management/authenticate") {
          const { code } = await request.json();
          const user = users[code];
          if (!user) return new Response("bad code", { status: 400 });
          return new Response(JSON.stringify({ user }), { headers: { "Content-Type": "application/json" } });
        }
        if (url.pathname === "/organizations" && request.method === "POST") {
          const { name } = await request.json();
          const org = { id: "org_" + nextId++, name };
          organizations.set(org.id, org);
          return new Response(JSON.stringify(org), { headers: { "Content-Type": "application/json" } });
        }
        if (url.pathname.startsWith("/organizations/") && request.method === "DELETE") {
          const id = url.pathname.split("/")[2];
          organizations.delete(id);
          for (const [mid, m] of memberships) {
            if (m.organization_id === id) memberships.delete(mid);
          }
          return new Response(null, { status: 204 });
        }
        if (url.pathname === "/user_management/organization_memberships" && request.method === "POST") {
          const { organization_id, user_id } = await request.json();
          const m = { id: "om_" + nextId++, organization_id, user_id, status: "active" };
          memberships.set(m.id, m);
          return new Response(JSON.stringify(m), { headers: { "Content-Type": "application/json" } });
        }
        if (url.pathname === "/user_management/organization_memberships" && request.method === "GET") {
          const uid = url.searchParams.get("user_id");
          const oid = url.searchParams.get("organization_id");
          const data = [...memberships.values()].filter(m =>
            (!uid || m.user_id === uid) && (!oid || m.organization_id === oid)
          );
          return new Response(JSON.stringify({ data, list_metadata: { after: null } }), {
            headers: { "Content-Type": "application/json" }
          });
        }
        if (url.pathname.startsWith("/user_management/organization_memberships/") && request.method === "DELETE") {
          const id = url.pathname.split("/")[3];
          memberships.delete(id);
          return new Response(null, { status: 204 });
        }
        if (url.pathname.startsWith("/user_management/users/")) {
          const id = url.pathname.split("/")[3];
          const user = Object.values(users).find(u => u.id === id);
          return new Response(JSON.stringify(user ?? {}), { headers: { "Content-Type": "application/json" } });
        }
        if (url.pathname === "/user_management/invitations" && request.method === "GET") {
          return new Response(JSON.stringify({ data: [], list_metadata: { after: null } }), {
            headers: { "Content-Type": "application/json" }
          });
        }
        return new Response("unhandled workos " + url.pathname, { status: 404 });
      }
      if (url.origin === "https://acme.topdesk.net") {
        const body = await request.text();
        topdeskCalls.push([request.method, url.pathname, request.headers.get("Authorization"), body]);
        if (url.pathname === "/oauth/token") {
          const params = new URLSearchParams(body);
          assert.equal(params.get("client_id"), "acme-client-id");
          assert.equal(params.get("client_secret"), "acme-client-secret");
          if (params.get("grant_type") === "authorization_code") {
            assert.equal(params.get("code"), "td-auth-code-1");
            assert.equal(params.get("redirect_uri"), origin + "/oauth/callback");
            return new Response(JSON.stringify({
              access_token: "td-access-1",
              refresh_token: "td-refresh-1",
              token_type: "Bearer",
              expires_in: nextTopdeskTokenExpiresIn
            }), { headers: { "Content-Type": "application/json" } });
          }
          if (params.get("grant_type") === "refresh_token") {
            assert.equal(params.get("refresh_token"), "td-refresh-1");
            refreshCount++;
            return new Response(JSON.stringify({
              access_token: "td-access-refreshed-" + refreshCount,
              refresh_token: "td-refresh-2",
              token_type: "Bearer",
              expires_in: 3600
            }), { headers: { "Content-Type": "application/json" } });
          }
        }
        if (url.pathname === "/tas/api/incidents" && request.method === "GET") {
          const auth = request.headers.get("Authorization");
          if (auth !== "Bearer td-access-1" && auth !== "Bearer td-access-refreshed-1") {
            return new Response("unauthorized", { status: 401 });
          }
          return new Response(JSON.stringify([{ number: "I2612-0001", briefDescription: "Printer jam" }]), {
            headers: { "Content-Type": "application/json" }
          });
        }
      }
      return new Response("unexpected fetch: " + request.url, { status: 500 });
          }
        }
      }
    }]
  });
  t.after(() => runtime.dispose());

  const req = (path, options = {}) => runtime.dispatchFetch(origin + path, { redirect: "manual", ...options });
  const getCookie = (res, name) => res.headers.getSetCookie()
    .find(value => value.startsWith(name + "="))?.split(";")[0];

  // 1. Discovery metadata & 401 challenge
  const prm = await req("/.well-known/oauth-protected-resource");
  assert.equal(prm.status, 200);
  const prmJson = await prm.json();
  assert.equal(prmJson.resource, origin + "/mcp");
  assert.deepEqual(prmJson.authorization_servers, [origin]);

  const asm = await req("/.well-known/oauth-authorization-server");
  assert.equal(asm.status, 200);
  const asmJson = await asm.json();
  assert.equal(asmJson.client_id_metadata_document_supported, true);
  assert.equal(asmJson.registration_endpoint, origin + "/oauth/register");
  assert.deepEqual(asmJson.code_challenge_methods_supported, ["S256"]);

  const unauth = await req("/mcp", { method: "POST" });
  assert.equal(unauth.status, 401);
  assert.match(unauth.headers.get("www-authenticate"),
    /Bearer resource_metadata="https:\/\/fixture\.invalid\/\.well-known\/oauth-protected-resource"/);

  async function workosLogin(code, nextPath) {
    const loginRes = await req("/auth/login" + (nextPath ? "?next=" + encodeURIComponent(nextPath) : ""));
    assert.equal(loginRes.status, 303);
    const flow = getCookie(loginRes, "__Host-topdesk-flow");
    const state = new URL(loginRes.headers.get("location")).searchParams.get("state");
    const cbRes = await req("/auth/callback?code=" + code + "&state=" + state, {
      headers: { Cookie: flow }
    });
    assert.equal(cbRes.status, 303);
    return { session: getCookie(cbRes, "__Host-topdesk-admin"), location: cbRes.headers.get("location") };
  }

  // 2. Admin creates TOPdesk environment and adds a member
  const { session: adminSession } = await workosLogin("admin");
  const saveRes = await req("/admin?add", {
    method: "POST",
    headers: { Accept: "text/html", Origin: origin, Cookie: adminSession },
    body: new URLSearchParams({
      url: "https://acme.topdesk.net",
      id: "acme-client-id",
      secret: "acme-client-secret"
    })
  });
  assert.equal(saveRes.status, 200);
  const orgKey = [...organizations.keys()][0];
  const memberMembership = { id: "om_member", organization_id: orgKey, user_id: users.member.id, status: "active" };
  memberships.set(memberMembership.id, memberMembership);

  // 3. Regular member connects their TOPdesk account on the dashboard
  const { session: memberSession } = await workosLogin("member");
  const connectStart = await req("/admin", {
    method: "POST",
    headers: { Accept: "text/html", Origin: origin, Cookie: memberSession },
    body: new URLSearchParams({ intent: "connect-topdesk", key: orgKey })
  });
  assert.equal(connectStart.status, 303);
  const tdAuthorizeUrl = new URL(connectStart.headers.get("location"));
  assert.equal(tdAuthorizeUrl.origin + tdAuthorizeUrl.pathname, "https://acme.topdesk.net/services/oauth/authorize");
  assert.equal(tdAuthorizeUrl.searchParams.get("client_id"), "acme-client-id");
  assert.equal(tdAuthorizeUrl.searchParams.get("redirect_uri"), origin + "/oauth/callback");
  const connectCookie = getCookie(connectStart, "__Host-topdesk-connect");
  assert.ok(connectCookie);

  const connectCb = await req("/oauth/callback?code=td-auth-code-1&state=" + tdAuthorizeUrl.searchParams.get("state"), {
    headers: { Cookie: [memberSession, connectCookie].join("; ") }
  });
  assert.equal(connectCb.status, 303);
  assert.equal(connectCb.headers.get("location"), "/admin?connected=" + orgKey);

  const memberDash = await (await req("/admin", { headers: { Cookie: memberSession } })).text();
  assert.match(memberDash, /TOPdesk connected/);
  assert.match(memberDash, /Reconnect TOPdesk/);
  assert.match(memberDash, /Disconnect/);

  // 4. CIMD flow: unauthenticated browser -> WorkOS login -> back to /oauth/authorize -> authorize -> token -> /mcp
  const cimdPkce = pkcePair();
  const cimdAuthParams = new URLSearchParams({
    response_type: "code",
    client_id: cimdClientId,
    redirect_uri: cimdRedirect,
    code_challenge: cimdPkce.challenge,
    code_challenge_method: "S256",
    state: "cimd-state-1",
    resource: origin + "/mcp"
  });
  const unauthAuthorize = await req("/oauth/authorize?" + cimdAuthParams);
  assert.equal(unauthAuthorize.status, 303);
  assert.equal(unauthAuthorize.headers.get("location"), "/auth/login?next=/oauth/authorize");
  const oauthFlowCookie = getCookie(unauthAuthorize, "__Host-topdesk-oauth");
  assert.ok(oauthFlowCookie);

  // After WorkOS login with next=/oauth/authorize, callback redirects back to /oauth/authorize
  const { session: freshMemberSession, location: afterLogin } = await workosLogin("member", "/oauth/authorize");
  assert.equal(afterLogin, "/oauth/authorize");

  const authPage = await req("/oauth/authorize", {
    headers: { Cookie: [freshMemberSession, oauthFlowCookie].join("; ") }
  });
  assert.equal(authPage.status, 200);
  const authHtml = await authPage.text();
  assert.match(authHtml, /Connect Claude Desktop/);
  assert.equal(authHtml.match(/<span class="font-medium break-all">([^<]+)<\/span>/)?.[1], "https://acme.topdesk.net");
  const nonce = authHtml.match(/name="nonce" value="([^"]+)"/)?.[1];
  assert.ok(nonce);

  // Submit authorization
  const approveRes = await req("/oauth/authorize", {
    method: "POST",
    headers: {
      Accept: "text/html",
      Origin: origin,
      Cookie: [freshMemberSession, oauthFlowCookie].join("; ")
    },
    body: new URLSearchParams({ nonce, orgId: orgKey })
  });
  assert.equal(approveRes.status, 302);
  const clientCb = new URL(approveRes.headers.get("location"));
  assert.equal(clientCb.origin + clientCb.pathname, cimdRedirect);
  assert.equal(clientCb.searchParams.get("state"), "cimd-state-1");
  const mcpCode = clientCb.searchParams.get("code");
  assert.ok(mcpCode);

  // Wrong PKCE verifier rejected (and code consumed)
  const badPkceRes = await req("/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: mcpCode,
      redirect_uri: cimdRedirect,
      client_id: cimdClientId,
      code_verifier: pkcePair().verifier
    })
  });
  assert.equal(badPkceRes.status, 400);

  // Issue a fresh code and exchange with correct PKCE verifier
  const approveRes2 = await req("/oauth/authorize", {
    method: "POST",
    headers: {
      Accept: "text/html",
      Origin: origin,
      Cookie: [freshMemberSession, oauthFlowCookie].join("; ")
    },
    body: new URLSearchParams({ nonce, orgId: orgKey })
  });
  const mcpCode2 = new URL(approveRes2.headers.get("location")).searchParams.get("code");
  const tokenRes = await req("/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: mcpCode2,
      redirect_uri: cimdRedirect,
      client_id: cimdClientId,
      code_verifier: cimdPkce.verifier,
      resource: origin + "/mcp"
    })
  });
  assert.equal(tokenRes.status, 200);
  const tokens = await tokenRes.json();
  assert.equal(tokens.token_type, "Bearer");
  assert.match(tokens.access_token, /^tdm_/);
  assert.match(tokens.refresh_token, /^tdr_/);

  // Code replay rejected
  const replayRes = await req("/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: mcpCode2,
      redirect_uri: cimdRedirect,
      client_id: cimdClientId,
      code_verifier: cimdPkce.verifier
    })
  });
  assert.equal(replayRes.status, 400);

  // Call /mcp with Bearer token via MCP SDK
  const mcpUrl = new URL("/mcp", await runtime.ready);
  const mcpClient = new Client({ name: "oauth-test", version: "1" });
  t.after(() => mcpClient.close());
  await mcpClient.connect(new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: { headers: { Authorization: "Bearer " + tokens.access_token } }
  }));
  const readResult = await mcpClient.callTool({ name: "call", arguments: { operation: "GET /tas/api/incidents" } });
  assert.equal(readResult.isError, false, readResult.content[0].text);
  assert.match(readResult.content[0].text, /I2612-0001/);

  // Writes stay blocked on OAuth-authenticated calls
  const writeResult = await mcpClient.callTool({ name: "call", arguments: { operation: "POST /tas/api/incidents", body: {} } });
  assert.equal(writeResult.isError, true);

  // 5. DCR defaults to client_secret_basic when token_endpoint_auth_method is omitted
  const defaultDcrRes = await req("/oauth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Default Confidential Client",
      redirect_uris: ["http://127.0.0.1:43210/callback"]
    })
  });
  assert.equal(defaultDcrRes.status, 201);
  const defaultDcr = await defaultDcrRes.json();
  assert.equal(defaultDcr.token_endpoint_auth_method, "client_secret_basic");
  assert.ok(defaultDcr.client_secret);

  // 6. Code-only DCR client does not receive refresh_token and cannot use refresh_token grant
  const codeOnlyDcrRes = await req("/oauth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Code Only Client",
      redirect_uris: ["http://127.0.0.1:43211/callback"],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code"]
    })
  });
  assert.equal(codeOnlyDcrRes.status, 201);
  const codeOnlyDcr = await codeOnlyDcrRes.json();
  const codeOnlyPkce = pkcePair();
  const codeOnlyAuth = await req("/oauth/authorize?" + new URLSearchParams({
    response_type: "code",
    client_id: codeOnlyDcr.client_id,
    redirect_uri: "http://127.0.0.1:43211/callback",
    code_challenge: codeOnlyPkce.challenge,
    code_challenge_method: "S256",
    state: "code-only"
  }), { headers: { Cookie: freshMemberSession } });
  assert.equal(codeOnlyAuth.status, 200);
  const codeOnlyCookie = getCookie(codeOnlyAuth, "__Host-topdesk-oauth");
  const codeOnlyNonce = (await codeOnlyAuth.text()).match(/name="nonce" value="([^"]+)"/)?.[1];
  const codeOnlyApprove = await req("/oauth/authorize", {
    method: "POST",
    headers: { Accept: "text/html", Origin: origin, Cookie: [freshMemberSession, codeOnlyCookie].join("; ") },
    body: new URLSearchParams({ nonce: codeOnlyNonce, orgId: orgKey })
  });
  const codeOnlyCode = new URL(codeOnlyApprove.headers.get("location")).searchParams.get("code");
  const codeOnlyTokens = await (await req("/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: codeOnlyCode,
      redirect_uri: "http://127.0.0.1:43211/callback",
      client_id: codeOnlyDcr.client_id,
      code_verifier: codeOnlyPkce.verifier
    })
  })).json();
  assert.ok(codeOnlyTokens.access_token);
  assert.equal(codeOnlyTokens.refresh_token, undefined);

  const deniedRefresh = await req("/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: codeOnlyDcr.client_id
    })
  });
  assert.equal(deniedRefresh.status, 400);
  assert.equal((await deniedRefresh.json()).error, "unauthorized_client");

  // 7. Cancel redirects back with access_denied
  const cancelRes = await req("/oauth/authorize", {
    method: "POST",
    headers: { Accept: "text/html", Origin: origin, Cookie: [freshMemberSession, codeOnlyCookie].join("; ") },
    body: new URLSearchParams({ nonce: codeOnlyNonce, intent: "cancel" })
  });
  assert.equal(cancelRes.status, 302);
  const cancelLoc = new URL(cancelRes.headers.get("location"));
  assert.equal(cancelLoc.searchParams.get("error"), "access_denied");
  assert.equal(cancelLoc.searchParams.get("state"), "code-only");

  // 8. Refresh MCP token + automatic TOPdesk token refresh on /mcp when near expiry
  const refreshedMcp = await req("/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: cimdClientId
    })
  });
  assert.equal(refreshedMcp.status, 200);
  const refreshedTokens = await refreshedMcp.json();
  assert.match(refreshedTokens.access_token, /^tdm_/);

  // Reconnect TOPdesk with a 1-second token: old MCP tokens bound to the previous session are invalidated
  nextTopdeskTokenExpiresIn = 1;
  const reconnectStart = await req("/admin", {
    method: "POST",
    headers: { Accept: "text/html", Origin: origin, Cookie: freshMemberSession },
    body: new URLSearchParams({ intent: "connect-topdesk", key: orgKey })
  });
  const reconnectState = new URL(reconnectStart.headers.get("location")).searchParams.get("state");
  const reconnectCookie = getCookie(reconnectStart, "__Host-topdesk-connect");
  const reconnectCb = await req("/oauth/callback?code=td-auth-code-1&state=" + reconnectState, {
    headers: { Cookie: [freshMemberSession, reconnectCookie].join("; ") }
  });
  assert.equal(reconnectCb.status, 303);

  const staleAfterReconnect = await req("/mcp", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + refreshedTokens.access_token,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })
  });
  assert.equal(staleAfterReconnect.status, 401);

  // Re-authorize with confidential DCR client using lowercase "basic " header; near-expiry TOPdesk token refreshes
  const basicPkce = pkcePair();
  const basicAuthPage = await req("/oauth/authorize?" + new URLSearchParams({
    response_type: "code",
    client_id: defaultDcr.client_id,
    redirect_uri: "http://127.0.0.1:43210/callback",
    code_challenge: basicPkce.challenge,
    code_challenge_method: "S256",
    state: "basic-state"
  }), { headers: { Cookie: freshMemberSession } });
  const basicCookie = getCookie(basicAuthPage, "__Host-topdesk-oauth");
  const basicNonce = (await basicAuthPage.text()).match(/name="nonce" value="([^"]+)"/)?.[1];
  const basicApprove = await req("/oauth/authorize", {
    method: "POST",
    headers: { Accept: "text/html", Origin: origin, Cookie: [freshMemberSession, basicCookie].join("; ") },
    body: new URLSearchParams({ nonce: basicNonce, orgId: orgKey })
  });
  const basicCode = new URL(basicApprove.headers.get("location")).searchParams.get("code");
  const basicAuthHeader = "basic " + Buffer.from(
    encodeURIComponent(defaultDcr.client_id) + ":" + encodeURIComponent(defaultDcr.client_secret)
  ).toString("base64");
  const basicTokenRes = await req("/oauth/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: basicAuthHeader
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: basicCode,
      redirect_uri: "http://127.0.0.1:43210/callback",
      code_verifier: basicPkce.verifier
    })
  });
  assert.equal(basicTokenRes.status, 200);
  const freshTokens = await basicTokenRes.json();
  assert.equal(refreshCount, 1);

  const refreshedMcpClient = new Client({ name: "oauth-refresh-test", version: "1" });
  t.after(() => refreshedMcpClient.close());
  await refreshedMcpClient.connect(new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: { headers: { Authorization: "Bearer " + freshTokens.access_token } }
  }));
  const refreshedRead = await refreshedMcpClient.callTool({ name: "call", arguments: { operation: "GET /tas/api/incidents" } });
  assert.equal(refreshedRead.isError, false, refreshedRead.content[0].text);

  // 9. Removing member immediately revokes MCP access and refresh tokens
  const removeRes = await req("/admin?members=" + orgKey, {
    method: "POST",
    headers: { Accept: "text/html", Origin: origin, Cookie: adminSession },
    body: new URLSearchParams({ intent: "remove-member", key: orgKey, membershipId: memberMembership.id })
  });
  assert.equal(removeRes.status, 303);

  const revokedMcp = await req("/mcp", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + freshTokens.access_token,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })
  });
  assert.equal(revokedMcp.status, 401);

  const revokedRefresh = await req("/oauth/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: basicAuthHeader
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: freshTokens.refresh_token
    })
  });
  assert.equal(revokedRefresh.status, 400);
});
