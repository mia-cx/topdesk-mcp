import assert from "node:assert/strict";
import test from "node:test";
import { Response } from "miniflare";
import { organisation, users } from "./organisation-fixture.js";

const basic = (loginName, token) => "Basic " + Buffer.from(loginName + ":" + token).toString("base64");

/**
 * An organisation with a user-delegated environment that also offers changes. TOPdesk grants everyone
 * `incidents.read` only, and accepts the API tokens in `valid`. `sent` lists its API requests, and
 * `during.check` runs while TOPdesk checks a token and `during.signIn` while it signs someone in.
 */
async function delegated(t) {
  const sent = [];
  const during = { check: null, signIn: null };
  const valid = new Map([
    [basic("bo", "bo-token"), { id: "1" }],
    [basic("bo", "new-token"), { id: "1", apiAccount: false }],
    [basic("robot", "robot-token"), { id: "2", apiAccount: true }]
  ]);
  const fixture = await organisation(t, async (request, url) => {
    if (url.pathname === "/oauth/token") {
      const code = new URLSearchParams(await request.text()).get("code");
      await during.signIn?.();
      return Response.json({ access_token: "oauth-" + code, token_type: "Bearer", expires_in: 3600, scope: "incidents.read" });
    }
    const auth = request.headers.get("authorization");
    sent.push([url.href, auth]);
    if (url.pathname === "/tas/api/operators/current") await during.check?.();
    if (auth === basic("moved", "moved-token")) return Response.redirect("https://other.example.com/", 302);
    if (auth.startsWith("Basic ") && !valid.has(auth)) return new Response(null, { status: 401 });
    return Response.json(url.pathname === "/tas/api/operators/current" ? valid.get(auth) : []);
  });
  const { ada, bo, org, post, page, connectTopdesk, connect, use } = fixture;
  const save = (path, fields = {}) => post(org + "/environments/" + path + "?/save", ada, [
    ...Object.entries({ url: "https://acme.topdesk.net", mode: "delegated", id: "app", secret: "secret", everyone: "on", ...fields }),
    ...["incidents.read", "incidents.write", "changes.read"].map(scope => ["scopes", scope])
  ]);
  await save("new");
  const [envId] = (await page(org, ada)).html.match(/env_[a-f0-9]{24}/);
  /** Signs in to TOPdesk and connects an MCP client, returned as `call(tool, args)`. */
  const client = async (session, code) => {
    await connectTopdesk(session, { envId }, code);
    const headers = { Authorization: "Bearer " + (await connect(session, { envId })).access_token };
    return async (name, args = {}) => {
      const { isError, content: [{ text }] } = await use(headers, name, args);
      return isError ? text : JSON.parse(text);
    };
  };
  const saveToken = (loginName, token, url = "https://acme.topdesk.net") =>
    post(org + "?/saveToken", bo, { envId, url, loginName, token });
  /** Whether the dashboard shows Bo an API token, or offers to add one. */
  const hasToken = async () => {
    const { html } = await page(org, bo);
    const has = html.includes("API token added");
    assert.equal(html.includes("Add API token for"), !has);
    return has;
  };
  return { ...fixture, sent, during, valid, envId, client, saveToken, hasToken, saveEnvironment: fields => save(envId, fields) };
}

test("a personal API token covers only what TOPdesk sign-in can't, and only for its owner", async t => {
  const { ada, bo, org, post, page, envId, sent, valid, client, saveToken, hasToken } = await delegated(t);
  const boCalls = await client(bo, "bo");
  const adaCalls = await client(ada, "ada");
  const withoutToken = ["list_incidents", "get_incident"];
  const changes = { operation: "GET /tas/api/operatorChanges" };

  // Without a token, changes aren't offered, and a direct call says what to do.
  assert.equal(await hasToken(), false);
  assert.deepEqual((await boCalls("search")).workflowTools, withoutToken);
  assert.equal((await boCalls("search", { query: "operatorChanges" })).total, 0);
  assert.match(await boCalls("list_changes"), /not found/);
  assert.match(await boCalls("call", changes), /add one to this environment in the TOPdesk MCP dashboard/);
  assert.deepEqual(sent, []);

  // A token that TOPdesk refuses, that redirects or that belongs to an API account isn't saved.
  for (const [loginName, token, message] of [
    ["bo", "wrong-token", /TOPdesk refused this login name and token/],
    ["moved", "moved-token", /didn't answer as expected/],
    ["robot", "robot-token", /belongs to an API account/]
  ]) {
    const refused = await saveToken(loginName, token);
    const html = await refused.text();
    assert.equal(refused.status, 400);
    assert.match(html, message);
    assert.ok(!html.includes(token));
  }
  assert.equal(await hasToken(), false);
  assert.ok(sent.every(([url]) => url === "https://acme.topdesk.net/tas/api/operators/current"));

  // Once saved, changes use the token and incidents still use the TOPdesk sign-in.
  assert.equal((await saveToken("bo", "bo-token")).status, 303);
  assert.equal(await hasToken(), true);
  assert.deepEqual((await boCalls("search")).workflowTools, [...withoutToken, "list_changes", "get_change"]);
  sent.length = 0;
  await boCalls("list_changes");
  await boCalls("list_incidents");
  assert.deepEqual(sent.map(([url, auth]) => [new URL(url).pathname, auth]), [
    ["/tas/api/operatorChanges", basic("bo", "bo-token")],
    ["/tas/api/incidents", "Bearer oauth-bo"]
  ]);
  // The admin allows writing incidents, but Bo didn't in TOPdesk. The API token doesn't make up for that.
  assert.match(await boCalls("call", { operation: "POST /tas/api/incidents", body: {} }), /scopes don't include it/);

  // Another member has nothing of it.
  assert.deepEqual((await adaCalls("search")).workflowTools, withoutToken);
  assert.match(await adaCalls("call", changes), /personal API token/);
  assert.match((await page(org, ada)).html, /Add API token for/);
  assert.equal(sent.length, 2);

  // When TOPdesk stops accepting the token, the client hears that the member must replace it.
  valid.delete(basic("bo", "bo-token"));
  assert.match(await boCalls("get_change", { identifier: "C 2612 001" }), /"status":401.*have to replace the token/);
  assert.equal((await saveToken("bo", "new-token")).status, 303);
  assert.equal((await boCalls("get_change", { identifier: "C 2612 001" })).status, 200);
  assert.equal(sent.at(-1)[1], basic("bo", "new-token"));

  await post(org + "?/removeToken", bo, { envId });
  assert.equal(await hasToken(), false);
  assert.match(await boCalls("call", changes), /personal API token/);
  assert.equal((await boCalls("list_incidents")).status, 200);

  const log = (await page(org + "/log", ada)).html;
  assert.match(log, /Removed their personal API token[^]*Replaced their personal API token[^]*Added their personal API token/);
  assert.doesNotMatch(log, /(bo|new|wrong|moved|robot)-token/);
});

test("a member keeps control of their API token while the environment changes around them", async t => {
  const { ada, bo, org, envId, sent, during, post, page, saveToken, hasToken } = await delegated(t);
  const removeToken = () => post(org + "?/removeToken", bo, { envId });

  // The token only goes to the tenant the form named.
  assert.equal((await saveToken("bo", "bo-token", "https://previous.topdesk.net")).status, 409);
  assert.deepEqual(sent, []);

  // Removing a token while TOPdesk checks its replacement wins.
  await saveToken("bo", "bo-token");
  during.check = removeToken;
  assert.equal((await saveToken("bo", "new-token")).status, 409);
  during.check = null;
  assert.equal(await hasToken(), false);

  // Without access they can still remove what's stored, and then the environment is gone for them.
  await saveToken("bo", "bo-token");
  await post(org + "/environments/" + envId + "?/access", ada, { userId: "user_BO", access: "none" });
  const { html } = await page(org, bo);
  assert.match(html, /No access[^]*API token added/);
  assert.doesNotMatch(html, /Add API token for/);
  await removeToken();
  assert.doesNotMatch((await page(org, bo)).html, /User-delegated/);
});

test("an empty token in the form is the saved one, and only for the member it belongs to", async t => {
  const { ada, bo, org, post, page, envId, valid, client, saveToken } = await delegated(t);
  const calls = await client(bo, "bo");
  assert.equal((await saveToken("bo", "")).status, 400);
  await saveToken("bo", "bo-token");
  assert.match((await page(org, bo)).html, /loginName:"bo"/);
  // The login name was wrong or changed in TOPdesk.
  valid.set(basic("bo.new", "bo-token"), { id: "1" });
  assert.equal((await saveToken("bo.new", "")).status, 303);
  valid.delete(basic("bo", "bo-token"));
  assert.equal((await calls("list_changes")).status, 200);
  assert.equal((await saveToken("someone", "")).status, 400);
  assert.equal((await post(org + "?/saveToken", ada, { envId, url: "https://acme.topdesk.net", loginName: "bo.new", token: "" })).status, 400);
  assert.doesNotMatch((await page(org, ada)).html + (await page(org, bo)).html, /bo-token/);
});

test("what a member starts for one client ID isn't saved for the next", async t => {
  const { bo, org, page, envId, during, saveToken, hasToken, saveEnvironment, connectTopdesk } = await delegated(t);
  const replace = (shownId, id) => () => saveEnvironment({ id, shownId, secret: "" });
  during.check = replace("app", "app-2");
  assert.equal((await saveToken("bo", "bo-token")).status, 409);
  assert.equal(await hasToken(), false);
  during.check = null;
  during.signIn = replace("app-2", "app-3");
  await connectTopdesk(bo, { envId }, "bo");
  assert.match((await page(org, bo)).html, /Not connected/);
  during.signIn = null;
  await connectTopdesk(bo, { envId }, "bo");
  assert.doesNotMatch((await page(org, bo)).html, /Not connected/);
});

test("a personal API token goes with the member, and with the tenant and client ID it was added for", async t => {
  const { ada, bo, org, membership, workos, post, saveToken, hasToken, saveEnvironment } = await delegated(t);
  const original = { url: "https://acme.topdesk.net", id: "app", secret: "secret" };

  await saveToken("bo", "bo-token");
  await saveEnvironment({ ...original, secret: "new-secret" });
  assert.equal(await hasToken(), true);
  // Changing back doesn't bring it back, so it's deleted rather than hidden.
  for (const change of [{ url: "https://other.topdesk.net" }, { id: "other-app" }]) {
    await saveToken("bo", "bo-token");
    assert.equal(await hasToken(), true);
    await saveEnvironment({ ...original, ...change });
    await saveEnvironment(original);
    assert.equal(await hasToken(), false);
  }

  await saveToken("bo", "bo-token");
  await post(org + "/members?/remove", ada, { membershipId: membership.id });
  await post(org + "/members?/invite", ada, { email: users.bo.email, role: "member" });
  workos.accept(users.bo.email);
  assert.equal(await hasToken(), false);
});
