import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Response } from "miniflare";
import { isValidRedirectUri, parseCimdUrl } from "../src/oauth.js";
import { fakeWorkos, origin, startWorker } from "./worker-fixture.js";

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


test("MCP OAuth (CIMD + DCR) works for user-delegated and shared environments", async t => {
  const users = {
    admin: { id: "user_admin", email: "admin@example.com" },
    member: { id: "user_member", email: "member@example.com" }
  };
  const workos = fakeWorkos(users);
  const topdeskCalls = [];
  let nextTopdeskTokenExpiresIn = 3600;
  let refreshCount = 0;
  const topdeskVerifiers = [];

  const cimdClientId = "https://client.example.com/oauth/client-metadata.json";
  const cimdRedirect = "https://client.example.com/oauth/callback";
  const cimdDoc = {
    client_id: cimdClientId,
    client_name: "Claude Desktop",
    redirect_uris: [cimdRedirect],
    // Claude's real metadata also lists jwt-bearer, which this server ignores rather than rejecting the client.
    grant_types: ["authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:jwt-bearer"],
    response_types: ["code"],
    token_endpoint_auth_method: "none"
  };

  const worker = startWorker(t, workos, async (request, url) => {
    if (url.href === cimdClientId) return Response.json(cimdDoc);
    const body = await request.text();
    topdeskCalls.push([request.method, url.origin + url.pathname, request.headers.get("Authorization"), body]);
    if (url.origin === "https://acme.topdesk.net" && url.pathname === "/oauth/token") {
      const params = new URLSearchParams(body);
      assert.equal(params.get("client_id"), "acme-client-id");
      assert.equal(params.get("client_secret"), "acme-client-secret");
      if (params.get("grant_type") === "authorization_code") {
        assert.equal(params.get("code"), "td-auth-code-1");
        assert.equal(params.get("redirect_uri"), origin + "/oauth/callback");
        topdeskVerifiers.push(params.get("code_verifier"));
        return Response.json({
          access_token: "td-access-1", refresh_token: "td-refresh-1", token_type: "Bearer",
          expires_in: nextTopdeskTokenExpiresIn, scope: "incidents.read knowledge-items.read"
        });
      }
      assert.equal(params.get("grant_type"), "refresh_token");
      assert.equal(params.get("refresh_token"), "td-refresh-1");
      refreshCount++;
      return Response.json({
        access_token: "td-access-refreshed-" + refreshCount, refresh_token: "td-refresh-2",
        token_type: "Bearer", expires_in: 3600
      });
    }
    if (url.origin === "https://beta.topdesk.net" && url.pathname === "/oauth/token") {
      const params = new URLSearchParams(body);
      assert.deepEqual([params.get("grant_type"), params.get("client_id"), params.get("client_secret")],
        ["client_credentials", "beta-client-id", "beta-client-secret"]);
      return Response.json({ access_token: "beta-app-token", token_type: "Bearer", expires_in: 3600 });
    }
    if (url.pathname === "/tas/api/incidents" && request.method === "GET") {
      const allowed = url.origin === "https://acme.topdesk.net"
        ? ["Bearer td-access-1", "Bearer td-access-refreshed-1"]
        : ["Bearer beta-app-token"];
      if (!allowed.includes(request.headers.get("Authorization"))) return new Response("unauthorized", { status: 401 });
      return Response.json([{ number: "I2612-0001", briefDescription: "Printer jam" }]);
    }
    return new Response("unexpected fetch: " + request.url, { status: 500 });
  });
  const { request: req, cookie: getCookie, post, page } = worker;
  const workosLogin = worker.signIn;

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

  // 2. An admin creates an organisation with one environment per mode and invites a member
  const { session: adminSession } = await workosLogin("admin");
  const orgPath = (await post("/orgs", adminSession, { name: "Acme" })).headers.get("location");
  const orgId = orgPath.slice("/orgs/".length);
  assert.equal((await post(orgPath + "/environments/new?/save", adminSession, [
    ...Object.entries({ url: "https://acme.topdesk.net", mode: "delegated", id: "acme-client-id", secret: "acme-client-secret", everyone: "on" }),
    ["scopes", "incidents.read"], ["scopes", "incidents.write"], ["scopes", "services.read"]
  ])).status, 303);
  assert.equal((await post(orgPath + "/environments/new?/save", adminSession, {
    url: "https://beta.topdesk.net", mode: "application", id: "beta-client-id", secret: "beta-client-secret", scopes: "tasks.read", everyone: "on"
  })).status, 200);
  // Environments are listed by URL: acme, then beta.
  const [acmeId, betaId] = Array.from((await page(orgPath, adminSession)).html
    .matchAll(/environments\/(env_[a-f0-9]{24})/g), m => m[1]);
  const envIds = { acme: acmeId, beta: betaId };
  await post(orgPath + "/members?/invite", adminSession, { email: "member@example.com", role: "member" });
  const memberMembership = workos.accept("member@example.com");

  // 3. The member connects their TOPdesk account to the delegated environment
  const { session: memberSession } = await workosLogin("member");
  const connectStart = await post(orgPath + "?/connect", memberSession, { envId: envIds.acme });
  assert.equal(connectStart.status, 303);
  const tdAuthorizeUrl = new URL(connectStart.headers.get("location"));
  assert.equal(tdAuthorizeUrl.origin + tdAuthorizeUrl.pathname, "https://acme.topdesk.net/services/oauth/authorize");
  assert.equal(tdAuthorizeUrl.searchParams.get("client_id"), "acme-client-id");
  assert.equal(tdAuthorizeUrl.searchParams.get("redirect_uri"), origin + "/oauth/callback");
  assert.equal(tdAuthorizeUrl.searchParams.get("code_challenge_method"), "S256");
  const connectCookie = getCookie(connectStart, "__Host-topdesk-connect");
  assert.ok(connectCookie);
  assert.equal((await post(orgPath + "?/connect", memberSession, { envId: envIds.beta })).status, 404);

  const connectCb = await req("/oauth/callback?code=td-auth-code-1&state=" + tdAuthorizeUrl.searchParams.get("state"), {
    headers: { Cookie: [memberSession, connectCookie].join("; ") }
  });
  assert.equal(connectCb.status, 303);
  // The token exchange proves the PKCE verifier behind the challenge sent to TOPdesk.
  assert.equal(createHash("sha256").update(topdeskVerifiers.at(-1)).digest("base64url"),
    tdAuthorizeUrl.searchParams.get("code_challenge"));
  assert.equal(connectCb.headers.get("location"), orgPath + "?connected=" + envIds.acme);

  const memberDash = (await page(orgPath + "?connected=" + envIds.acme, memberSession)).html;
  // An unnamed environment is labelled by its tenant's host.
  assert.match(memberDash, /Connected your TOPdesk account to acme\.topdesk\.net\./);
  assert.match(memberDash, />\s*Yours\s*</);
  assert.match(memberDash, /action="\?\/disconnect"/);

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
  // Browsers apply form-action to the redirect after a form post: Connect goes to the TOPdesk tenant,
  // and Authorize goes to the client's redirect URI, so the authorize page sets no form-action.
  assert.match((await req(orgPath, { headers: { Cookie: memberSession } })).headers.get("Content-Security-Policy"),
    /form-action 'self' https:\/\/\*\.topdesk\.net/);
  assert.doesNotMatch(authPage.headers.get("Content-Security-Policy"), /form-action/);
  const authHtml = await authPage.text();
  assert.match(authHtml, /Connect Claude Desktop/);
  assert.deepEqual(authHtml.match(/Read and write|Read only/g), ["Read and write", "Read only"]);
  const [acmeKey, betaKey] = Array.from(authHtml.matchAll(/name="environment" value="([^"]+)"/g), m => m[1]);
  assert.ok(acmeKey.startsWith(orgId + "/" + envIds.acme + "/"));
  assert.ok(betaKey.startsWith(orgId + "/" + envIds.beta + "/"));
  assert.doesNotMatch(authHtml, / disabled=/);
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
    body: new URLSearchParams({ nonce, environment: acmeKey })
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
    body: new URLSearchParams({ nonce, environment: acmeKey })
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
  const mcpUrl = new URL("/mcp", await worker.runtime.ready);
  const mcpClient = new Client({ name: "oauth-test", version: "1" });
  t.after(() => mcpClient.close());
  await mcpClient.connect(new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: { headers: { Authorization: "Bearer " + tokens.access_token } }
  }));
  const readResult = await mcpClient.callTool({ name: "call", arguments: { operation: "GET /tas/api/incidents" } });
  assert.equal(readResult.isError, false, readResult.content[0].text);
  assert.match(readResult.content[0].text, /I2612-0001/);

  // MCP gets only what both the admin and TOPdesk allow: the admin turned on incidents.write and services.read
  // too, but TOPdesk granted this member just incidents.read and knowledge-items.read.
  assert.deepEqual((await mcpClient.listTools()).tools.map(tool => tool.name),
    ["search", "call", "execute", "list_incidents", "get_incident"]);
  const writeResult = await mcpClient.callTool({ name: "call", arguments: { operation: "POST /tas/api/incidents", body: {} } });
  assert.equal(writeResult.isError, true);

  // A shared environment needs no TOPdesk sign-in: MCP acts as its integration.
  const sharedApprove = await req("/oauth/authorize", {
    method: "POST",
    headers: { Accept: "text/html", Origin: origin, Cookie: [freshMemberSession, oauthFlowCookie].join("; ") },
    body: new URLSearchParams({ nonce, environment: betaKey })
  });
  const sharedTokens = await (await req("/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: new URL(sharedApprove.headers.get("location")).searchParams.get("code"),
      redirect_uri: cimdRedirect,
      client_id: cimdClientId,
      code_verifier: cimdPkce.verifier
    })
  })).json();
  const sharedClient = new Client({ name: "oauth-shared-test", version: "1" });
  t.after(() => sharedClient.close());
  await sharedClient.connect(new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: { headers: { Authorization: "Bearer " + sharedTokens.access_token } }
  }));
  const sharedRead = await sharedClient.callTool({ name: "call", arguments: { operation: "GET /tas/api/incidents" } });
  assert.equal(sharedRead.isError, false, sharedRead.content[0].text);
  assert.deepEqual(topdeskCalls.at(-1).slice(0, 3), ["GET", "https://beta.topdesk.net/tas/api/incidents",
    "Bearer beta-app-token"]);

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
    body: new URLSearchParams({ nonce: codeOnlyNonce, environment: acmeKey })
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

  // A code approved before a reconnect must not grant the new TOPdesk session.
  const approvedBeforeReconnect = new URL((await req("/oauth/authorize", {
    method: "POST",
    headers: { Accept: "text/html", Origin: origin, Cookie: [freshMemberSession, oauthFlowCookie].join("; ") },
    body: new URLSearchParams({ nonce, environment: acmeKey })
  })).headers.get("location")).searchParams.get("code");

  // Reconnect TOPdesk with a 1-second token: old MCP tokens bound to the previous session are invalidated
  nextTopdeskTokenExpiresIn = 1;
  const reconnectStart = await post(orgPath + "?/connect", freshMemberSession, { envId: envIds.acme });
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
  const staleCode = await req("/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: approvedBeforeReconnect,
      redirect_uri: cimdRedirect,
      client_id: cimdClientId,
      code_verifier: cimdPkce.verifier
    })
  });
  assert.equal(staleCode.status, 400);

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
    body: new URLSearchParams({ nonce: basicNonce, environment: acmeKey })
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
  const removeRes = await post(orgPath + "/members?/remove", adminSession, { membershipId: memberMembership.id });
  assert.equal(removeRes.status, 303);

  for (const accessToken of [freshTokens.access_token, sharedTokens.access_token]) {
    const revokedMcp = await req("/mcp", {
      method: "POST",
      headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })
    });
    assert.equal(revokedMcp.status, 401);
  }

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

  // 10. Approving an environment an admin changed after the picker loaded asks to choose again
  const adminPicker = await req("/oauth/authorize?" + cimdAuthParams, { headers: { Cookie: adminSession } });
  const adminFlow = getCookie(adminPicker, "__Host-topdesk-oauth");
  const adminHtml = await adminPicker.text();
  const adminNonce = adminHtml.match(/name="nonce" value="([^"]+)"/)?.[1];
  const shownBetaKey = Array.from(adminHtml.matchAll(/name="environment" value="([^"]+)"/g), m => m[1])[1];
  await post(orgPath + "/environments/" + envIds.beta + "?/save", adminSession, {
    url: "https://beta.topdesk.net", mode: "application", id: "other-api", secret: "other-password", scopes: "tasks.read"
  });
  const staleChoice = await req("/oauth/authorize", {
    method: "POST",
    headers: { Accept: "text/html", Origin: origin, Cookie: [adminSession, adminFlow].join("; ") },
    body: new URLSearchParams({ nonce: adminNonce, environment: shownBetaKey })
  });
  assert.equal(staleChoice.status, 409);
});
