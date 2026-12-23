import assert from "node:assert/strict";
import test from "node:test";
import { Response } from "miniflare";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { fakeWorkos, startWorker } from "./worker-fixture.js";

const users = {
  ada: { id: "user_ADA", email: "ada@example.com" },
  bo: { id: "user_BO", email: "bo@example.com" },
  stranger: { id: "user_STRANGER", email: "stranger@example.com" }
};

test("anyone can run organisations with members, roles and shared environments", async t => {
  const workos = fakeWorkos(users);
  const topdesk = [];
  const worker = startWorker(t, workos, async (request, url) => {
    if (url.pathname === "/oauth/token") {
      const params = new URLSearchParams(await request.text());
      topdesk.push(["POST", url.href, params.get("grant_type") + " " + params.get("client_id") + ":" + params.get("client_secret")]);
      return Response.json({ access_token: "app-token", token_type: "Bearer", expires_in: 3600 });
    }
    topdesk.push([request.method, request.url, request.headers.get("authorization")]);
    return Response.json([{ number: "I-42" }]);
  });
  const { post, page, signIn } = worker;
  const status = async response => (await response).status;

  // Every dashboard page sends signed-out visitors straight to sign in.
  for (const path of ["/orgs", "/orgs/org_0001/members"]) {
    assert.equal((await worker.request(path)).headers.get("location"), "/auth/login", path);
  }
  // Search engines index the public pages but not the dashboard.
  assert.equal((await worker.request("/")).headers.get("X-Robots-Tag"), null);
  assert.equal((await worker.request("/orgs")).headers.get("X-Robots-Tag"), "noindex");
  assert.match(await (await worker.request("/sitemap.xml")).text(), /<loc>https:\/\/fixture\.invalid\/privacy<\/loc>/);
  const { session: ada, location } = await signIn("ada");
  assert.equal(location, "/orgs");
  const { session: bo } = await signIn("bo");
  const { session: stranger } = await signIn("stranger");

  // Any signed-in user can create organisations and becomes their admin.
  const created = await post("/orgs", ada, { name: "Acme" });
  assert.equal(created.status, 303);
  const acme = created.headers.get("location");
  const orgId = acme.slice("/orgs/".length);
  await post("/orgs", ada, { name: "Side project" });
  assert.deepEqual([...workos.memberships.values()].map(member => [member.user_id, member.role.slug]),
    [["user_ADA", "admin"], ["user_ADA", "admin"]]);
  // The dashboard opens the first organisation by name.
  assert.equal((await worker.request("/orgs", { headers: { Cookie: ada } })).headers.get("location"), acme);
  assert.equal(await status(post("/orgs", ada, { name: " " })), 400);
  assert.equal(await status(post("/orgs", ada, { name: "Acme" }, "https://evil.invalid")), 403);

  // Admins add shared environments and get a header token once.
  const environment = {
    url: "https://acme.topdesk.net", mode: "application", id: "app-client", secret: "app-secret", scopes: "tasks.read", everyone: "on"
  };
  const saved = await post(acme + "/environments/new?/save", ada, environment);
  assert.equal(saved.status, 200);
  const savedHtml = await saved.text();
  assert.doesNotMatch(savedHtml, /app-secret/);
  const token = savedHtml.match(/org_\w+\.env_[a-f0-9]{24}\.[\w-]{43}/)?.[0];
  assert.ok(token);
  const envPath = acme + "/environments/" + token.split(".")[1];
  // An environment can have several sign-in methods, told apart by name.
  const tenantPath = acme + "/environments/acme.topdesk.net";
  const add = acme + "/environments/new?/save&environment=acme.topdesk.net";
  assert.equal(await status(post(add, ada, environment)), 409);
  assert.match(await (await post(add, ada, { ...environment, name: "Triage bot" })).text(),
    /MCP token for Triage bot/);
  assert.match((await page(tenantPath, ada)).html, />\s*Triage bot\s*</);
  assert.equal(await status(post(acme + "/environments/new?/save", ada, { ...environment, name: "x".repeat(101) })), 400);
  assert.equal(await status(post(acme + "/environments/new?/save", ada, { ...environment, url: "https://evil.invalid" })), 400);
  assert.doesNotMatch((await page(acme, ada)).html, /app-secret|env_[a-f0-9]{24}\.[\w-]{43}/);

  const connect = async connectionToken => {
    const client = new Client({ name: "header-token", version: "1" });
    t.after(() => client.close());
    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", await worker.runtime.ready), {
      requestInit: { headers: { "X-Topdesk-Connection-Token": connectionToken } }
    }));
    return client;
  };
  const mcp = async connectionToken =>
    (await connect(connectionToken)).callTool({ name: "call", arguments: { operation: "GET /tas/api/incidents" } });
  const read = await mcp(token);
  assert.equal(read.isError, false, read.content[0].text);
  // An application integration gets a token by client credentials and sends it as a bearer.
  assert.deepEqual(topdesk, [
    ["POST", "https://acme.topdesk.net/oauth/token", "client_credentials app-client:app-secret"],
    ["GET", "https://acme.topdesk.net/tas/api/incidents", "Bearer app-token"]
  ]);

  // An API account signs in with its login name and application password.
  const account = { url: "https://acme-test.topdesk.net", mode: "account", id: "api-user", secret: "app-password", scopes: "incidents.read" };
  assert.equal(await status(post(acme + "/environments/new?/save", ada, { ...account, id: "api:user" })), 400);
  const accountToken = (await (await post(acme + "/environments/new?/save", ada, account)).text())
    .match(/org_\w+\.env_[a-f0-9]{24}\.[\w-]{43}/)?.[0];
  assert.equal((await mcp(accountToken)).isError, false);
  assert.deepEqual(topdesk.at(-1), ["GET", "https://acme-test.topdesk.net/tas/api/incidents",
    "Basic " + Buffer.from("api-user:app-password").toString("base64")]);
  const attempt = connectionToken => worker.request("/mcp", {
    method: "POST", headers: { "X-Topdesk-Connection-Token": connectionToken }
  });

  // Outsiders can't see or change the organisation.
  assert.equal((await page(acme, stranger)).status, 404);
  assert.equal(await status(post(acme + "/members?/invite", stranger, { email: "x@example.com", role: "admin" })), 404);

  // Invited members join with the invited role and can't manage.
  assert.equal(await status(post(acme + "/members?/invite", ada, { email: "not-an-email", role: "member" })), 400);
  assert.equal(await status(post(acme + "/members?/invite", ada, { email: "Bo@Example.com", role: "owner" })), 400);
  assert.match(await (await post(acme + "/members?/invite", ada, { email: "Bo@Example.com", role: "member" })).text(),
    /Invite sent to bo@example.com/);
  const boMembership = workos.accept("bo@example.com");
  const memberView = (await page(acme, bo)).html;
  assert.match(memberView, /Application integration/);
  assert.match(memberView, />\s*Shared, no sign-in needed\s*</);
  assert.doesNotMatch(memberView, /Add environment|\/environments\/|\/settings"/);
  assert.doesNotMatch((await page(acme + "/members", bo)).html, /Invite/);
  assert.equal((await page(acme + "/settings", bo)).status, 403);
  for (const path of [envPath, tenantPath]) assert.equal((await page(path, bo)).status, 403);
  assert.equal(await status(post(envPath + "?/save", bo, environment)), 403);
  assert.equal(await status(post(acme + "/members?/invite", bo, { email: "x@example.com", role: "member" })), 403);

  // Admins change roles, but an organisation always keeps an admin.
  const adaMembership = [...workos.memberships.values()].find(m => m.user_id === "user_ADA" && m.organization_id === orgId);
  assert.equal(await status(post(acme + "/members?/role", ada, { membershipId: adaMembership.id, role: "member" })), 409);
  assert.equal(await status(post(acme + "/members?/role", ada, { membershipId: boMembership.id, role: "admin" })), 303);
  assert.equal((await page(acme + "/settings", bo)).status, 200);
  assert.equal(await status(post(acme + "/members?/role", bo, { membershipId: adaMembership.id, role: "member" })), 303);
  assert.equal((await page(envPath, ada)).status, 403);
  assert.equal(await status(post(acme + "/members?/role", bo, { membershipId: adaMembership.id, role: "admin" })), 303);

  // Saving without a secret keeps the saved one and its token, unless it's for another tenant or kind of method.
  const renamed = { ...environment, name: "Service desk", secret: "" };
  assert.equal(await status(post(envPath + "?/save", ada, renamed)), 303);
  assert.match((await page(tenantPath, ada)).html, />\s*Service desk\s*</);
  assert.equal((await mcp(token)).isError, false);
  for (const change of [{ url: "https://other.topdesk.net" }, { mode: "account" }]) {
    assert.equal(await status(post(envPath + "?/save", ada, { ...renamed, ...change })), 400);
  }
  assert.match((await page(envPath, ada)).html, /name="shownId" value="app-client"/);
  assert.equal(await status(post(envPath + "?/save", ada, { ...renamed, id: "other-client", shownId: "app-client" })), 303);
  // A form from before that doesn't undo it.
  assert.equal(await status(post(envPath + "?/save", ada, { ...renamed, shownId: "app-client" })), 409);
  assert.equal((await mcp(token)).isError, false);
  assert.ok(topdesk.some(([, , credentials]) => credentials === "client_credentials other-client:app-secret"));
  assert.equal(await status(post(envPath + "?/save", ada, { ...renamed, shownId: "other-client" })), 303);
  assert.equal(await status(post(acme + "/environments/new?/save", ada, { ...renamed, name: "No secret" })), 400);

  // An admin turns scopes on and off for connected clients, using the names of the environment's mode.
  const attempts = async () => {
    const client = await connect(token);
    const names = (await client.listTools()).tools.map(tool => tool.name);
    const call = async args => !(await client.callTool({ name: "call", arguments: args })).isError;
    return {
      tools: ["list_incidents", "create_incident", "list_assets"].filter(name => names.includes(name)),
      create: await call({ operation: "POST /tas/api/incidents", body: { briefDescription: "Printer offline" } }),
      archive: await call({ operation: "PUT /tas/api/incidents/id/{id}/archive", path: { id: "42" }, body: {} })
    };
  };
  assert.deepEqual(await attempts(), { tools: ["list_incidents"], create: false, archive: false });
  const setScopes = (...scopes) => post(envPath + "?/save", ada,
    [...Object.entries(renamed).filter(([name]) => name !== "scopes"), ...scopes.map(scope => ["scopes", scope])]);
  assert.equal(await status(setScopes("tasks.write", "assets.read")), 303);
  assert.deepEqual(await attempts(), { tools: ["create_incident", "list_assets"], create: true, archive: false });
  assert.equal(topdesk.at(-1)[0], "POST");
  for (const scopes of [[], ["incidents.read"]]) assert.equal(await status(setScopes(...scopes)), 400);
  assert.equal(await status(setScopes("tasks.read")), 303);

  // Entering an environment's secret again rotates its token; deleting it revokes the token.
  const rotated = (await (await post(envPath + "?/save", ada, environment)).text())
    .match(/org_\w+\.env_[a-f0-9]{24}\.[\w-]{43}/)?.[0];
  assert.notEqual(rotated, token);
  assert.equal((await attempt(token)).status, 401);
  assert.notEqual((await attempt(rotated)).status, 401);
  assert.equal(await status(post(envPath + "?/delete", ada, {})), 303);
  assert.equal((await attempt(rotated)).status, 401);

  // Removing a member takes away access; deleting the organisation removes it in WorkOS.
  assert.equal(await status(post(acme + "/members?/remove", ada, { membershipId: boMembership.id })), 303);
  assert.equal((await page(acme, bo)).status, 404);
  assert.equal(await status(post(acme + "/settings?/rename", ada, { name: "Acme Corp" })), 303);
  assert.equal(workos.organizations.get(orgId).name, "Acme Corp");
  assert.equal(await status(post(acme + "/settings?/delete", ada, {})), 303);
  assert.equal(workos.organizations.has(orgId), false);
  assert.match((await post("/auth/logout", ada, {})).headers.get("Set-Cookie"), /Max-Age=0/);
});

test("a NOINDEX deployment keeps every response out of search results", async t => {
  const { request } = startWorker(t, fakeWorkos(users), () => new Response(null, { status: 500 }), { NOINDEX: "true" });
  for (const path of ["/", "/privacy", "/.well-known/oauth-authorization-server"]) {
    const response = await request(path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get("X-Robots-Tag"), "noindex", path);
  }
});
