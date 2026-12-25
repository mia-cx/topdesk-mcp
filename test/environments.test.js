import assert from "node:assert/strict";
import test from "node:test";
import { Response } from "miniflare";
import { seal } from "../src/sealed.js";
import { TopdeskConnectionStore } from "../src/worker-connections.js";
import { organisation } from "./organisation-fixture.js";
import { origin } from "./worker-fixture.js";

const text = html => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, " ").replace(/<wbr\/?>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

/** One environment where members work as themselves, next to a shared integration that nobody has yet. */
async function fixture(t) {
  const authorization = [];
  const setup = await organisation(t, async (request, url) => {
    if (url.pathname === "/oauth/token") {
      const code = new URLSearchParams(await request.text()).get("code");
      return Response.json({ access_token: code ? "member" : "app-token", token_type: "Bearer", expires_in: 3600, scope: code ? "incidents.read" : "" });
    }
    authorization.push(request.method + " " + request.headers.get("authorization"));
    return Response.json([{ number: "I-42" }]);
  });
  const { post, page, org, ada, addEnvironment } = setup;
  const own = { url: "https://acme.topdesk.net", mode: "delegated", id: "app", secret: "secret", scopes: "incidents.read", everyone: "on" };
  const addOwn = fields => post(org + "/environments/new?/save", ada, { ...own, ...fields });
  assert.equal((await addOwn()).status, 303);
  const robot = await addEnvironment({ name: "Robot" });
  const envId = (await page(robot.tenantPath, ada)).html.match(/environments\/(env_[a-f0-9]{24})/g)
    .map(path => path.slice("environments/".length)).find(id => id !== robot.envId);
  /** Submits the approval page with this choice, as its form does. */
  const approve = ({ nonce, cookies }, environment, also = []) => setup.request("/oauth/authorize", {
    method: "POST", headers: { Accept: "text/html", Origin: origin, Cookie: cookies },
    body: new URLSearchParams([["nonce", nonce], ["environment", environment], ...also.map(key => ["also", key])])
  });
  return { ...setup, authorization, own, addOwn, robot, envId, approve };
}

test("sign-in methods for the same TOPdesk are one environment", async t => {
  const { ada, bo, org, page, post, robot, envId, own, addOwn, approval } = await fixture(t);
  const overview = async session => text((await page(org, session)).html);
  assert.equal((await page(org, ada)).html.split("<tr").length - 1, 2, await overview(ada));
  const { html } = await page(robot.tenantPath, ada);
  assert.match(text(html), /User-delegated integration Everyone .*Robot Application integration Nobody/);
  // Bo can only work with their own account, so other ways to sign in are left out until they may use one.
  assert.match(await overview(ada), /Sign-in methods/);
  assert.doesNotMatch(await overview(bo), /Robot|Sign-in methods|User-delegated/);
  await post(robot.path + "?/access", ada, { userId: "user_BO", access: "custom", scopes: "tasks.read" });
  assert.match(await overview(bo), /Sign-in methods .*Application integration/);
  await post(robot.path + "?/access", ada, { userId: "user_BO", access: "none" });
  assert.equal((await approval(bo)).choices.length, 1);

  // Everyone works as themselves in one way, so there's no second user-delegated integration. Another TOPdesk can have its own.
  assert.equal((await addOwn({ name: "Again" })).status, 409);
  assert.equal((await addOwn({ url: "https://acme-test.topdesk.net" })).status, 303);
  assert.equal((await post(robot.path + "?/save", ada, { ...own, name: "Robot" })).status, 409);

  // Whoever adds an environment that's there already is told so, before everyone gets access to a shared method.
  const robot2 = { ...own, mode: "application", name: "Second robot", scopes: "tasks.read" };
  const told = await post(org + "/environments/new?/save", ada, robot2);
  assert.equal(told.status, 409);
  const form = await told.text();
  assert.match(form, /action="\?\/save&amp;environment=acme\.topdesk\.net"/);
  assert.doesNotMatch(form, /name="everyone"[^>]*checked/);
  const { everyone, ...forNobody } = robot2;
  assert.equal((await post(org + "/environments/new?/save&environment=acme.topdesk.net", ada, forNobody)).status, 200);
  assert.doesNotMatch(await overview(bo), /Application integration/);

  // Deleting a method leaves the others. Deleting the environment removes them all.
  await post(robot.path + "?/delete", ada, {});
  assert.doesNotMatch((await page(robot.tenantPath, ada)).html, />\s*Robot\s*</);
  assert.equal((await page(org + "/environments/" + envId, ada)).status, 200);
  assert.equal((await post(robot.tenantPath + "?/delete", bo, {})).status, 403);
  await post(robot.tenantPath + "?/delete", ada, {});
  assert.equal((await page(robot.tenantPath, ada)).status, 404);
  assert.equal((await page(org + "/environments/acme-test.topdesk.net", ada)).status, 200);
});

test("a member connects their TOPdesk account while connecting an MCP client", async t => {
  const { bo, envId, approval, approve, request, cookie, authorization, use, exchange } = await fixture(t);
  const screen = await approval(bo);
  assert.match(text(screen.html), /Not connected yet/);
  const [choice] = screen.choices;
  assert.ok(choice.includes(envId));

  /** Goes to TOPdesk and back with this answer, and returns where that ends. */
  const signInToTopdesk = async answer => {
    const start = await approve(screen, choice);
    assert.equal(start.status, 303);
    const topdesk = new URL(start.headers.get("location"));
    assert.equal(topdesk.origin, "https://acme.topdesk.net");
    const back = await request("/oauth/callback?" + new URLSearchParams({ ...answer, state: topdesk.searchParams.get("state") }), {
      headers: { Cookie: [screen.cookies, cookie(start, "__Host-topdesk-connect")].join("; ") }
    });
    return back.headers.get("location");
  };
  const reopen = async path => text(await (await request(path, { headers: { Cookie: screen.cookies } })).text());

  const denied = await signInToTopdesk({ error: "access_denied" });
  assert.match(denied, /^\/oauth\/authorize\?/);
  assert.match(await reopen(denied), /TOPdesk sign-in was cancelled/);
  const connected = await signInToTopdesk({ code: "code" });
  assert.equal(connected, "/oauth/authorize?connected=" + envId);
  assert.doesNotMatch(await reopen(connected), /Not connected yet/);

  const approved = await approve(screen, choice);
  assert.equal(approved.status, 302);
  const { access_token } = await exchange(approved, screen);
  await use({ Authorization: "Bearer " + access_token }, "list_incidents", {});
  assert.deepEqual(authorization, ["GET Bearer member"]);
});

test("people without a way to work as themselves choose the shared method they may use", async t => {
  const { ada, bo, org, post, page, addEnvironment, connect, approval } = await organisation(t);
  const environment = await addEnvironment({ everyone: "on" });
  await addEnvironment({ name: "Bulk changes", everyone: "on" });
  await addEnvironment({ name: "Admins only" });
  const screen = await approval(bo);
  assert.equal(screen.choices.length, 2);
  assert.match(text(screen.html), /acme\.topdesk\.net Acme · as Application integration .*Acme · as Bulk changes/);
  assert.ok((await connect(bo, environment)).access_token);
  assert.match(text((await page(org + "/clients", bo)).html), /acme\.topdesk\.net as Application integration/);
  await post(environment.path + "?/access", ada, { userId: "user_BO", access: "none" });
  assert.equal((await approval(bo)).choices.length, 1);
});

test("a client acts as a shared integration only where the member allowed it and the call asks for it", async t => {
  const { ada, bo, org, page, post, robot, envId, own, approval, approve, connectTopdesk, exchange, rpc, use, authorization, workos } = await fixture(t);
  await connectTopdesk(bo, { envId }, "code");
  assert.doesNotMatch((await approval(bo)).html, /name="also"/);
  await post(robot.path + "?/access", ada, { userId: "user_BO", access: "custom", scopes: "tasks.write" });
  const screen = await approval(bo);
  assert.match(text(screen.html), /Also let Claude act as Robot/);
  assert.doesNotMatch(screen.html, /type="checkbox"[^>]*checked/);
  const key = screen.html.match(/name="also" value="([^"]+)"/)[1];
  assert.equal((await approve(screen, screen.choices[0], [key + "x"])).status, 409);

  /** A client that Bo connects with these ticks, as `call(name, args)`, which returns the answer's text, and what it's told. */
  const client = async also => {
    const again = await approval(bo);
    const { access_token } = await exchange(await approve(again, again.choices[0], also), again);
    const headers = { Authorization: "Bearer " + access_token };
    const ask = async (method, params) => (await (await rpc(headers, method, params)).json()).result;
    const { tools } = await ask("tools/list");
    const { instructions } = await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Test", version: "1" } });
    return {
      instructions, tools: Object.fromEntries(tools.map(({ name, inputSchema }) => [name, inputSchema])),
      call: async (name, args) => {
        authorization.length = 0;
        const answer = await use(headers, name, args);
        return (answer.isError ? "Error: " : "") + answer.content[0].text;
      }
    };
  };

  const alone = await client([]);
  assert.doesNotMatch(JSON.stringify([alone.instructions, alone.tools]), /Robot/);
  assert.equal(alone.tools.create_incident, undefined);
  assert.match(await alone.call("call", { operation: "POST /tas/api/incidents", as: "Robot", body: {} }), /^Error/);
  assert.deepEqual(authorization, []);

  const both = await client([key]);
  assert.match(both.instructions, /"Robot" can use incidents\.write, changes\.write\. Only do that when the member asks/);
  // A tool that only the integration can use always says so. One that only the member can use has no choice.
  assert.ok(both.tools.create_incident.required.includes("as"));
  assert.equal(both.tools.list_incidents.properties.as, undefined);
  assert.deepEqual(both.tools.call.properties.as.enum, ["Robot"]);

  await both.call("list_incidents", {});
  assert.deepEqual(authorization, ["GET Bearer member"]);
  const refused = await both.call("call", { operation: "POST /tas/api/incidents", body: {} });
  assert.match(refused, /^Error: Can't use .* possible with as "Robot", but only use that if the member asks/);
  assert.deepEqual(authorization, []);
  await both.call("create_incident", { as: "Robot", body: { briefDescription: "Bulk" } });
  assert.deepEqual(authorization, ["POST Bearer app-token"]);
  // The integration doesn't get what the member can do.
  assert.match(await both.call("call", { operation: "GET /tas/api/incidents", as: "Robot" }), /^Error: Can't use/);
  assert.match(await both.call("search", { query: "create incident", as: "Robot" }), /POST \/tas\/api\/incidents"/);
  const script = await both.call("execute", { code: `
    const mine = await call({ operation: "GET /tas/api/incidents" });
    const made = await call({ operation: "POST /tas/api/incidents", body: {}, as: "Robot" });
    const other = await call({ operation: "GET /tas/api/incidents", as: "Nobody" }).catch(error => error.message);
    return [mine.status, made.status, other];` });
  assert.equal(script, JSON.stringify([200, 200, 'Can\'t act as "Nobody". Choose "Robot".']));
  assert.deepEqual(authorization, ["GET Bearer member", "POST Bearer app-token"]);
  assert.match(await both.call("execute", { dryRun: true, code: `await call({ operation: "POST /tas/api/incidents", body: {}, as: "Robot" });` }), /"as":"Robot"/);

  const log = text((await page(org + "/log?show=all", ada)).html);
  assert.match(log, /bo@example\.com Claude [^@]*Create an Incident [^@]*acme\.topdesk\.net as Robot Done/);
  assert.match(log, /Connected an MCP client Claude also as Robot acme\.topdesk\.net/);
  assert.match(text((await page(org + "/clients", bo)).html), /acme\.topdesk\.net Read only Also as Robot/);

  // While the member lacks the two-step sign-in their organisation requires, the integration is no way around it.
  workos.accounts.user_ADA.twoStep = true;
  await post(org + "/settings?/twoStep", ada, { required: "yes" });
  assert.match(await both.call("create_incident", { as: "Robot", body: { briefDescription: "Bulk" } }), /^Error: .*requires two-step sign-in/);
  assert.deepEqual(authorization, []);
  await post(org + "/settings?/twoStep", ada, {});

  // It ends as soon as the member loses access to the integration, or its secret is replaced, and the rest goes on.
  await post(robot.path + "?/access", ada, { userId: "user_BO", access: "none" });
  assert.match(await both.call("call", { operation: "POST /tas/api/incidents", as: "Robot", body: {} }), /^Error/);
  assert.match(await both.call("list_incidents", {}), /I-42/);
  await post(robot.path + "?/access", ada, { userId: "user_BO", access: "custom", scopes: "tasks.write" });
  assert.match(await both.call("create_incident", { as: "Robot", body: { briefDescription: "Again" } }), /I-42/);
  await post(robot.path + "?/save", ada, { ...own, mode: "application", name: "Robot", secret: "new", scopes: "tasks.write" });
  assert.match(await both.call("call", { operation: "POST /tas/api/incidents", as: "Robot", body: {} }), /^Error/);
  assert.doesNotMatch(text((await page(org + "/clients", bo)).html), /Also as Robot/);
  assert.deepEqual(authorization, []);
});

test("methods that had the same name before environments were combined can be told apart", async () => {
  const password = "storage-password-of-at-least-32-characters";
  const record = async (envId, fields) => ["env:" + envId, {
    envId, url: "https://acme.topdesk.net", mode: "application", id: "app", version: "1",
    secret: await seal(password, "env:" + envId, "secret"), ...fields
  }];
  const records = new Map(await Promise.all([
    record("env_00000000000000000000aaaa", {}),
    record("env_00000000000000000000bbbb", { name: "application integration" }),
    record("env_00000000000000000000cccc", { url: "https://other.topdesk.net" })
  ]));
  const store = new TopdeskConnectionStore({ storage: { list: async () => records, get: async key => records.get(key) } },
    { TOPDESK_STORAGE_PASSWORD: password }, { on: false });
  const names = ["Application integration (aaaa)", "application integration (bbbb)", "Application integration"];
  assert.deepEqual((await store.listMethods()).map(({ label }) => label), names);
  const credentials = await Promise.all([...records.values()].map(({ envId }) => store.credentials(envId)));
  assert.deepEqual(credentials.map(({ name }) => name), names);
});
