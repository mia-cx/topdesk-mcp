import assert from "node:assert/strict";
import test from "node:test";
import { Response } from "miniflare";
import { organisation, users } from "./organisation-fixture.js";

const list = { name: "list_incidents", args: {} };

/** `organisation` with an environment that Bo already uses through MCP, before Ada requires two-step sign-in. */
async function requiring(t) {
  const sent = [];
  const fixture = await organisation(t, (request, url) => {
    sent.push(url.pathname);
    return Response.json([{ number: "I-42" }]);
  });
  const { ada, bo, org, post, workos, use, connect, addEnvironment } = fixture;
  const environment = await addEnvironment({ mode: "account", scopes: ["incidents.read", "incidents.write", "other.read"], everyone: "on" });
  const client = await connect(bo, environment);
  const mcp = async tokens => {
    const { isError, content } = await use({ Authorization: "Bearer " + tokens.access_token }, list.name, list.args);
    return { isError: Boolean(isError), text: content[0].text };
  };
  assert.equal((await mcp(client)).isError, false);
  const accounts = workos.accounts;
  accounts[users.ada.id].twoStep = true;
  const require = () => post(org + "/settings?/twoStep", ada, { required: "yes" });
  return { ...fixture, environment, client, mcp, accounts, require, sent };
}

/** Turns two-step sign-in on or off on the Account page. */
async function change({ request, workos, cookie }, session, name) {
  const cookies = new Map([["__Host-topdesk-session", session]]);
  const submit = async (path, fields) => {
    const response = await request(path, {
      method: "POST", headers: { Accept: "text/html", Origin: "https://fixture.invalid", Cookie: [...cookies.values()].join("; ") },
      body: new URLSearchParams(fields)
    });
    for (const key of ["__Host-topdesk-change", "__Host-topdesk-change-token"]) {
      const value = cookie(response, key);
      if (value) cookies.set(key, value);
    }
    return { status: response.status, location: response.headers.get("location"), html: await response.text() };
  };
  const step = async (action, code) => {
    const page = await (await request("/orgs/account/change", { headers: { Cookie: [...cookies.values()].join("; ") } })).text();
    return submit("/orgs/account/change?/" + action, { code, id: page.match(/name="id" value="([^"]+)"/)[1] });
  };
  const started = await submit("/orgs/account?/start", { change: name });
  if (started.status !== 303) return started;
  const { codes } = workos.accounts[users.bo.id];
  const confirmed = await step("code", codes[workos.users.bo.email]);
  return name === "two-step" ? step("twoStep", "123456") : confirmed;
}

test("requiring two-step sign-in keeps members without it out until they turn it on", async t => {
  const fixture = await requiring(t);
  const { ada, bo, org, request, post, page, approval, client, mcp, refresh, require, tools, environment, use, sent } = fixture;
  assert.equal((await require()).status, 303);
  assert.equal((await page(org + "/settings", ada)).status, 200);

  // Pages, their data and forms alike.
  for (const path of ["", "/members", "/clients", "/__data.json"]) {
    const response = await request(org + path, { headers: { Cookie: bo } });
    const text = (response.headers.get("location") ?? "") + await response.text();
    assert.match(text, /\/orgs\/account\?required=org_/, path);
    assert.doesNotMatch(text, /acme\.topdesk\.net|ada@example\.com/, path);
  }
  const posted = await post(org + "?/connect", bo, { envId: environment.envId });
  assert.match(posted.headers.get("location"), /\/orgs\/account\?required=org_/);
  assert.match((await page("/orgs/account?required=" + org.slice("/orgs/".length), bo)).html, /Acme requires two-step sign-in/);

  // A client that was connected already hears why, and stays connected. A new one can't be.
  const refused = await mcp(client);
  assert.equal(refused.isError, true);
  assert.match(refused.text, /requires two-step sign-in, so nothing was sent.*https:\/\/fixture\.invalid\/orgs\/account/);
  // Also for what TOPdesk tells anyone without credentials.
  sent.length = 0;
  const { content } = await use({ Authorization: "Bearer " + client.access_token }, "call", { operation: "GET /.well-known/oauth-authorization-server" });
  assert.match(content[0].text, /requires two-step sign-in/);
  assert.deepEqual(sent, []);
  const renewed = await refresh(client.refresh_token);
  assert.equal((await mcp(renewed)).isError, true);
  const screen = await approval(bo);
  assert.deepEqual(screen.choices, []);
  assert.match(screen.html, /Acme requires two-step sign-in/);
  // A header token belongs to nobody.
  assert.deepEqual(await tools({ "X-Topdesk-Connection-Token": environment.token }), ["list_incidents", "create_incident"]);

  assert.equal((await change(fixture, bo, "two-step")).location, "/orgs/account?done=two-step");
  assert.equal((await page(org, bo)).status, 200);
  assert.equal((await mcp(renewed)).isError, false);
  assert.equal((await approval(bo)).choices.length, 1);

  await change(fixture, bo, "no-two-step");
  assert.equal((await page(org, bo)).status, 303);
  assert.equal((await mcp(renewed)).isError, true);

  await post(org + "/settings?/twoStep", ada, {});
  assert.equal((await page(org, bo)).status, 200);
  assert.equal((await mcp(renewed)).isError, false);
  const { html } = await page(org + "/log", ada);
  assert.match(html, /Required two-step sign-in/);
  assert.match(html, /Stopped requiring two-step sign-in/);
});

test("only an admin who has two-step sign-in can require it", async t => {
  const { ada, bo, org, post, page, accounts, require } = await requiring(t);
  accounts[users.ada.id].twoStep = false;
  accounts[users.bo.id].twoStep = true;
  const refused = await require();
  assert.equal(refused.status, 409);
  assert.match(await refused.text(), /Turn on two-step sign-in for/);
  assert.equal((await post(org + "/settings?/twoStep", bo, { required: "yes" })).status, 403);
  assert.equal((await page(org, ada)).status, 200);
});

test("signing in through the organisation's own SSO counts, and through another one's doesn't", async t => {
  const fixture = await requiring(t);
  const { org, page, signIn, workos, connect, environment, mcp, stranger, post, require } = fixture;
  await require();
  const acme = org.slice("/orgs/".length);
  workos.users.bo.sso = true;
  workos.ssoOrganizations.add(acme);
  const { session: own } = await signIn("bo");
  assert.equal((await page(org, own)).status, 200);
  assert.equal((await mcp(await connect(own, environment))).isError, false);

  // Now he's in another organisation with SSO too, so it could have been that one.
  const other = (await post("/orgs", stranger, { name: "Other" })).headers.get("location").slice("/orgs/".length);
  await post("/orgs/" + other + "/members?/invite", stranger, { email: users.bo.email, role: "member" });
  workos.accept(users.bo.email);
  workos.ssoOrganizations.add(other);
  const { session: unsure } = await signIn("bo");
  assert.equal((await page(org, unsure)).status, 303);
  assert.equal((await page("/orgs/" + other, unsure)).status, 200);
  // His details are managed, but he can still turn this on.
  assert.equal((await change(fixture, unsure, "password")).status, 403);
  assert.equal((await change(fixture, unsure, "two-step")).location, "/orgs/account?done=two-step");
  assert.equal((await page(org, unsure)).status, 200);
});
