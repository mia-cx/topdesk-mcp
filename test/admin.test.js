import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { Miniflare, Response } from "miniflare";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { base64url, digest, randomToken, seal } from "../src/sealed.js";
import { storedConnection, TopdeskConnectionStore } from "../src/worker-connections.js";

test("existing personal MCP tokens still resolve", async () => {
  const user = "user_ADMIN";
  const key = "a".repeat(32);
  const storage = new Map();
  const config = { url: "https://fixture.topdesk.net", id: "client", secret: "secret" };
  const env = {
    WORKOS_ADMIN_USER_IDS: user,
    TOPDESK_STORAGE_PASSWORD: "fixture-password-for-stored-credentials",
    TOPDESK_CONNECTIONS: { getByName: name => {
      assert.equal(name, user);
      return new TopdeskConnectionStore({ storage }, env);
    } }
  };
  for (const [storageKey, purpose] of [["connection", user], ["connection:" + key, user + "." + key]]) {
    const token = randomToken();
    storage.set(storageKey, {
      secret: await seal(env.TOPDESK_STORAGE_PASSWORD, purpose, config),
      tokenHash: base64url(await digest(token))
    });
    assert.deepEqual(await storedConnection(env, purpose + "." + token), {
      TOPDESK_URL: config.url, TOPDESK_CLIENT_ID: config.id, TOPDESK_CLIENT_SECRET: config.secret
    });
    assert.equal(await storedConnection(env, purpose + "." + randomToken()), null);
  }
});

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
  const users = {
    approved: { id: "user_ADMIN", email: "admin@example.com" },
    "other-admin": { id: "user_OTHERADMIN", email: "other@example.com" },
    invited: { id: "user_MEMBER", email: "member@example.com" },
    denied: { id: "user_STRANGER", email: "stranger@example.com" }
  };
  const organizations = new Map();
  const memberships = new Map();
  const invitations = new Map();
  let nextId = 0;
  const membership = (organization_id, user_id, status = "active") => {
    const record = { id: "om_" + ++nextId, organization_id, user_id, status };
    memberships.set(record.id, record);
    return record;
  };
  async function workosRequest(request, url) {
    const { pathname, searchParams } = url;
    const { method } = request;
    if (pathname === "/user_management/authenticate") {
      const data = await request.json();
      sent.push(data);
      return Response.json({ user: users[data.code] });
    }
    assert.equal(request.headers.get("authorization"), "Bearer " + env.WORKOS_API_KEY);
    const [area, resource, id, action] = pathname.slice(1).split("/");
    if (area === "organizations") {
      if (method === "POST") {
        const { name } = await request.json();
        const org = { id: "org_" + ++nextId, name };
        organizations.set(org.id, org);
        return Response.json(org);
      }
      if (method === "DELETE") {
        if (!organizations.delete(resource)) return new Response(null, { status: 404 });
        for (const member of memberships.values()) {
          if (member.organization_id === resource) memberships.delete(member.id);
        }
        return new Response(null, { status: 204 });
      }
    }
    if (resource === "organization_memberships") {
      if (method === "POST") {
        const { organization_id, user_id } = await request.json();
        assert.ok(organizations.has(organization_id));
        if (organizations.get(organization_id).name === "unavailable.topdesk.net")
          return new Response(null, { status: 502 });
        return Response.json(membership(organization_id, user_id));
      }
      if (method === "DELETE") {
        assert.ok(memberships.delete(id));
        return new Response(null, { status: 204 });
      }
      assert.equal(method, "GET");
      assert.equal(searchParams.get("statuses"), "active");
      const data = [...memberships.values()].filter(member =>
        ["user_id", "organization_id"].every(key => !searchParams.has(key) || searchParams.get(key) === member[key]));
      return Response.json({ data });
    }
    if (resource === "users" && method === "GET") {
      return Response.json(Object.values(users).find(user => user.id === id));
    }
    if (resource === "invitations") {
      if (method === "POST" && action === "revoke") {
        const invitation = invitations.get(id);
        assert.equal(invitation.state, "pending");
        invitation.state = "revoked";
        return Response.json(invitation);
      }
      if (method === "POST") {
        const body = await request.json();
        assert.ok(organizations.has(body.organization_id));
        const invitation = {
          ...body, id: "invitation_" + ++nextId, state: "pending",
          accept_invitation_url: "https://authkit.example/invite"
        };
        invitations.set(invitation.id, invitation);
        return Response.json(invitation);
      }
      assert.equal(method, "GET");
      return Response.json({ data: [...invitations.values()]
        .filter(invite => invite.organization_id === searchParams.get("organization_id")) });
    }
    assert.fail("Unexpected WorkOS request: " + method + " " + url.href);
  }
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
            if (url.origin === "https://api.workos.com") return workosRequest(request, url);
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
  const unauth = await request("/mcp", { method: "POST" });
  assert.equal(unauth.status, 401);
  assert.match(unauth.headers.get("www-authenticate"), /Bearer resource_metadata="https:\/\/fixture\.invalid\/\.well-known\/oauth-protected-resource"/);

  async function login(code, expected = 303) {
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
    assert.equal(result.status, expected);
    const exchange = sent.pop();
    assert.deepEqual(exchange, {
      grant_type: "authorization_code", client_id: env.WORKOS_CLIENT_ID, client_secret: env.WORKOS_API_KEY,
      code, code_verifier: exchange.code_verifier
    });
    assert.equal(createHash("sha256").update(exchange.code_verifier).digest("base64url"),
      authorize.searchParams.get("code_challenge"));
    return result;
  }

  // Any signed-in WorkOS user can sign in and create multiple environments
  const strangerLogin = await login("denied");
  const strangerSession = cookie(strangerLogin, "admin");
  assert.ok(strangerSession);
  const strangerFirst = await save("/admin?add", new URLSearchParams({
    url: "https://stranger-a.topdesk.net", id: "stranger-a", secret: "stranger-secret-a"
  }), strangerSession);
  const strangerSecond = await save("/admin?add", new URLSearchParams({
    url: "https://stranger-b.topdesk.net", id: "stranger-b", secret: "stranger-secret-b"
  }), strangerSession);
  assert.notEqual(strangerFirst, strangerSecond);
  const strangerDash = await (await request("/admin", { headers: { Cookie: strangerSession } })).text();
  const strangerEnvs = Array.from(strangerDash.matchAll(/aria-label="Edit ([^"]+)"/g), ([, url]) => url);
  assert.deepEqual(strangerEnvs, ["https://stranger-a.topdesk.net", "https://stranger-b.topdesk.net"]);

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
  async function save(path = "/admin?add", fields = form, actingSession = session) {
    const response = await post(path, actingSession, fields);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const html = await response.text();
    assert.doesNotMatch(html, /fixture-secret/);
    const match = html.match(/org_[a-z0-9]{1,64}\.[\w-]{43}/i);
    assert.ok(match);
    return match[0];
  }
  const token = await save();
  const key = token.split(".")[0];
  assert.equal(organizations.get(key).name, "fixture.topdesk.net");
  const owner = [...memberships.values()].find(member => member.organization_id === key);
  assert.equal(owner.user_id, users.approved.id);
  const second = await save("/admin?add", new URLSearchParams({ url: "https://another.topdesk.net", id: "another-client", secret: "another-secret" }));
  const secondKey = second.split(".")[0];
  assert.equal((await post("/admin?add", session, form)).status, 409);
  const unavailable = new URLSearchParams({ ...Object.fromEntries(form), url: "https://unavailable.topdesk.net" });
  assert.equal((await post("/admin?add", session, unavailable)).status, 502);
  assert.deepEqual([...organizations.keys()], [strangerFirst.split(".")[0], strangerSecond.split(".")[0], key, secondKey]);
  const dashboard = await (await request("/admin", { headers: { Cookie: session } })).text();
  const environments = Array.from(dashboard.matchAll(/aria-label="Edit ([^"]+)"/g), ([, url]) => url);
  assert.deepEqual(environments, ["https://another.topdesk.net", form.get("url")]);
  const edit = await (await request("/admin?edit=" + key, { headers: { Cookie: session } })).text();
  assert.match(edit, /value="https:\/\/fixture\.topdesk\.net"/);
  assert.match(edit, /<form method="POST" autocomplete="off"/);
  assert.match(edit, /<input name="secret" type="password" autocomplete="new-password" data-1p-ignore(?:="[^"]*")? data-lpignore="true"/);
  assert.doesNotMatch(edit, /fixture-secret/);
  assert.doesNotMatch(dashboard, /fixture-secret|org_[a-z0-9]{1,64}\.[\w-]{43}/);
  const other = cookie(await login("other-admin"), "admin");
  assert.doesNotMatch(await (await request("/admin", { headers: { Cookie: other } })).text(), /fixture-client/);
  const removal = new URLSearchParams({ intent: "delete", key });
  const editForm = new URLSearchParams({ ...Object.fromEntries(form), key });
  const membersPath = "/admin?members=" + key;
  const managerPage = async actingSession => (await request(membersPath, { headers: { Cookie: actingSession } })).text();
  const manage = (actingSession, intent, data = {}) => post(membersPath, actingSession,
    new URLSearchParams({ key, intent, ...data }));
  assert.equal((await post("/admin", other, removal)).status, 404);
  assert.equal((await post("/admin?edit=" + key, other, editForm)).status, 404);
  assert.equal((await manage(other, "invite", { email: "other@example.com" })).status, 404);
  assert.doesNotMatch(await managerPage(other), /admin@example.com/);
  const ownerPage = await managerPage(session);
  assert.match(ownerPage, /admin@example.com/);
  assert.match(ownerPage, /Send invite/);
  assert.doesNotMatch(ownerPage, /Pending invites/);
  assert.equal((await manage(session, "invite", { email: "invalid" })).status, 400);
  assert.equal((await manage(session, "remove-member", { membershipId: owner.id })).status, 403);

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
  assert.equal((await attempt(token.replace(key, secondKey))).status, 401);

  const sharedUrlToken = await save("/admin?add", form, other);
  const sharedUrlKey = sharedUrlToken.split(".")[0];
  membership(sharedUrlKey, users.approved.id);
  const sharedUrlEdit = new URLSearchParams({ ...Object.fromEntries(form), key: sharedUrlKey });
  const sharedUrlRotated = await save("/admin?edit=" + sharedUrlKey, sharedUrlEdit);
  assert.notEqual(sharedUrlRotated, sharedUrlToken);
  assert.equal((await attempt(sharedUrlToken)).status, 401);
  const changedUrlEdit = new URLSearchParams({ ...Object.fromEntries(form), key: secondKey });
  assert.equal((await post("/admin?edit=" + secondKey, session, changedUrlEdit)).status, 409);

  const invited = await manage(session, "invite", { email: "Member@Example.com" });
  assert.equal(invited.status, 200);
  assert.match(await invited.text(), /Invite sent to member@example.com/);
  const invitation = [...invitations.values()].find(invite => invite.email === users.invited.email);
  assert.equal(invitation.organization_id, key);
  assert.equal(invitation.inviter_user_id, users.approved.id);
  assert.match(await managerPage(session), /Pending invites/);
  const member = membership(key, users.invited.id, "pending");
  const pendingMemberSession = cookie(await login("invited"), "admin");
  assert.doesNotMatch(await (await request("/admin", { headers: { Cookie: pendingMemberSession } })).text(), /fixture-client/);
  invitation.state = "accepted";
  member.status = "active";
  const memberSession = cookie(await login("invited"), "admin");
  const memberPage = await (await request("/admin", { headers: { Cookie: memberSession } })).text();
  assert.match(memberPage, /fixture-client/);
  assert.match(memberPage, />Member · TOPdesk not connected</);
  assert.match(memberPage, /Connect TOPdesk/);
  assert.match(memberPage, /Add environment/);
  assert.doesNotMatch(memberPage, /aria-label="Edit|aria-label="Delete|another-client/);
  assert.doesNotMatch(await managerPage(memberSession), /Send invite|Pending invites|>Remove</);
  assert.equal((await post("/admin", memberSession, removal)).status, 403);
  assert.equal((await manage(memberSession, "invite", { email: "stranger@example.com" })).status, 403);
  assert.equal((await manage(memberSession, "remove-member", { membershipId: owner.id })).status, 403);
  assert.equal((await post("/admin?edit=" + key, memberSession, editForm)).status, 403);

  const rotated = await save("/admin?edit=" + key, editForm, session);
  assert.notEqual(rotated, token);
  assert.equal((await attempt(token)).status, 401);
  assert.notEqual((await attempt(rotated)).status, 401);
  assert.match(await managerPage(session), /member@example.com/);

  assert.equal((await manage(session, "invite", { email: "stranger@example.com" })).status, 200);
  const pending = [...invitations.values()].find(invite => invite.state === "pending");
  assert.equal((await manage(session, "revoke-invite", { key: secondKey, inviteId: pending.id })).status, 404);
  assert.equal((await manage(session, "revoke-invite", { inviteId: pending.id })).status, 303);
  assert.equal(pending.state, "revoked");
  assert.doesNotMatch(await managerPage(session), /stranger@example.com/);
  assert.equal((await manage(session, "remove-member", { key: secondKey, membershipId: member.id })).status, 404);
  assert.equal((await manage(session, "remove-member", { membershipId: member.id })).status, 303);
  assert.doesNotMatch(await managerPage(session), /member@example.com/);
  assert.doesNotMatch(await (await request("/admin", { headers: { Cookie: memberSession } })).text(), /fixture-client/);
  assert.equal((await post("/admin?edit=" + key, memberSession, editForm)).status, 404);
  const confirmation = await (await request("/admin?delete=" + key, { headers: { Cookie: session } })).text();
  assert.match(confirmation, /Delete https:\/\/fixture\.topdesk\.net\?/);
  assert.equal((await post("/admin?delete=" + key, session, removal)).status, 303);
  assert.equal(organizations.has(key), false);
  assert.equal((await attempt(rotated)).status, 401);
  assert.notEqual((await attempt(second)).status, 401);
  assert.match((await post("/auth/logout", session)).headers.get("Set-Cookie"), /Max-Age=0/);
});
