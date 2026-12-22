import assert from "node:assert/strict";
import test from "node:test";
import { copiedAccount, forget, WorkosCopy } from "../src/workos-copy.js";
import { organisation } from "./organisation-fixture.js";
import { origin } from "./worker-fixture.js";

test("pages open without asking WorkOS, and changes made here show at once", async t => {
  const { ada, bo, org, membership, workos, post, page, request, approval, exchange, addEnvironment } = await organisation(t);
  const environment = await addEnvironment({ everyone: "on" });
  const paths = ["", "/clients", "/members", "/log", "/settings", environment.path.slice(org.length)];
  for (const path of paths) await page(org + path, ada);
  workos.asked = 0;
  for (const path of paths) assert.equal((await page(org + path, ada)).status, 200, path);
  assert.match((await page(org + "/members", ada)).html, /bo@example\.com/);
  assert.equal(workos.asked, 0);
  // Also while WorkOS is down. Changes always ask WorkOS, so they fail.
  workos.failing = true;
  assert.equal((await page(org + "/members", ada)).status, 200);
  assert.equal((await post(org + "/settings?/auditDays", ada, { days: 30 })).status, 500);
  // The same goes for connecting an MCP client: approving is quick, and only getting tokens asks WorkOS.
  const screen = await approval(bo);
  const approved = await request("/oauth/authorize", {
    method: "POST", headers: { Accept: "text/html", Origin: origin, Cookie: screen.cookies },
    body: new URLSearchParams({ nonce: screen.nonce, environment: screen.choices[0] })
  });
  assert.equal(approved.status, 302);
  assert.equal((await exchange(approved, screen)).error, "server_error");
  workos.failing = false;
  // Its code was used up by that.
  assert.equal((await exchange(approved, screen)).error, "invalid_grant");

  assert.equal((await page(org + "/settings", bo)).status, 403);
  await post(org + "/members?/role", ada, { membershipId: membership.id, role: "admin" });
  assert.equal((await page(org + "/settings", bo)).status, 200);
  await post(org + "/settings?/rename", ada, { name: "Renamed" });
  for (const session of [ada, bo]) assert.match((await page(org, session)).html, /Renamed/);
  await post(org + "/members?/remove", ada, { membershipId: membership.id });
  assert.equal((await page(org, bo)).status, 404);
  assert.doesNotMatch((await page(org + "/members", ada)).html, /bo@example\.com/);
  assert.match((await page(org + "/log", ada)).html, /Removed a member/);
  // Whoever joins gets in at once, whatever the copy says.
  await post(org + "/members?/invite", ada, { email: "bo@example.com", role: "member" });
  workos.accept("bo@example.com");
  assert.equal((await page(org, bo)).status, 200);
});

test("an old copy is used once more while a new one is made, unless something changed meanwhile", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 5) });
  const logged = t.mock.method(console, "error", () => {});
  const stored = new Map();
  const copy = new WorkosCopy({ storage: {
    get: async key => stored.get(key), put: async (key, value) => { stored.set(key, value); },
    delete: async key => stored.delete(key), setAlarm: async () => {}, deleteAlarm: async () => {}
  } });
  const env = { WORKOS_API_KEY: "key", TOPDESK_CONNECTIONS: { getByName: () => copy } };
  let role = "admin";
  let asked = 0;
  let answer = () => {};
  t.mock.method(globalThis, "fetch", async url => {
    asked++;
    // What WorkOS says when it's asked, even if the answer arrives later.
    const member = { user_id: "user_A", status: "active", role: { slug: role } };
    await answer();
    return Response.json(String(url).includes("memberships") ? { data: [member] } : { email: "a@example.com" });
  });
  const background = [];
  const roleShown = async () => (await copiedAccount(env, promise => background.push(promise), "user_A")).memberships[0].role;
  assert.equal(await roleShown(), "admin");
  role = "member";
  t.mock.timers.tick(29_000);
  assert.equal(await roleShown(), "admin");
  assert.equal(asked, 2);

  t.mock.timers.tick(2000);
  assert.equal(await roleShown(), "admin");
  await Promise.all(background);
  assert.equal(await roleShown(), "member");

  // A change while WorkOS is still answering: that answer may be from before it.
  t.mock.timers.tick(31_000);
  let release;
  answer = () => new Promise(resolve => { const earlier = release; release = () => { earlier?.(); resolve(); }; });
  await roleShown();
  role = "admin";
  await forget(env, "user_A");
  release();
  await Promise.all(background);
  assert.equal(stored.size, 0);

  answer = () => {};
  assert.equal(await roleShown(), "admin");
  t.mock.timers.tick(31_000);
  answer = () => Promise.reject(new Error("Down"));
  assert.equal(await roleShown(), "admin");
  await Promise.all(background);
  assert.equal(logged.mock.callCount(), 1);
  // Without an answer the old copy doesn't count anymore.
  await assert.rejects(roleShown(), /Down/);
  answer = () => {};
  await roleShown();
  assert.equal(await copy.expireWorkos(), true);
  assert.equal(await copy.expireWorkos(), false);
});
