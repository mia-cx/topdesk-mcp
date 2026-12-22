import assert from "node:assert/strict";
import test from "node:test";
import { Response } from "miniflare";
import { organisation } from "./organisation-fixture.js";
import { origin } from "./worker-fixture.js";

const text = html => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

/** One environment where members work as themselves, next to a shared integration that nobody has yet. */
async function fixture(t) {
  const authorization = [];
  const setup = await organisation(t, async (request, url) => {
    if (url.pathname === "/oauth/token") {
      const code = new URLSearchParams(await request.text()).get("code");
      return Response.json({ access_token: code ? "member" : "app-token", token_type: "Bearer", expires_in: 3600, scope: code ? "incidents.read" : "" });
    }
    authorization.push(request.headers.get("authorization"));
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
  const approve = ({ nonce, cookies }, environment) => setup.request("/oauth/authorize", {
    method: "POST", headers: { Accept: "text/html", Origin: origin, Cookie: cookies }, body: new URLSearchParams({ nonce, environment })
  });
  return { ...setup, authorization, own, addOwn, robot, envId, approve };
}

test("sign-in methods for the same TOPdesk are one environment", async t => {
  const { ada, bo, org, page, post, robot, envId, own, addOwn, approval } = await fixture(t);
  const overview = async session => text((await page(org, session)).html);
  assert.equal((await page(org, ada)).html.split("<tr").length - 1, 2, await overview(ada));
  const { html } = await page(robot.tenantPath, ada);
  assert.match(text(html), /User-delegated integration Everyone .*Robot Application integration Nobody/);
  assert.doesNotMatch(await overview(bo), /Robot/);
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
  assert.deepEqual(authorization, ["Bearer member"]);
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
