import assert from "node:assert/strict";
import test from "node:test";
import { organisation, users } from "./organisation-fixture.js";

test("admins decide which members may use an environment, and with which scopes", async t => {
  const { ada, bo, org, membership, workos, post, page, addEnvironment, approval, connect, refresh, tools, bearer } =
    await organisation(t);
  const environment = await addEnvironment({ name: "Triage bot", everyone: "on" });
  const setAccess = async (fields, session = ada) => (await post(environment.path + "?/access", session, fields)).status;
  const everything = ["list_incidents", "create_incident"];

  // By default every member gets all of the environment's scopes.
  const client = await connect(bo, environment);
  assert.deepEqual(await bearer(client), everything);
  assert.match((await page(environment.path, ada)).html, /bo@example\.com/);

  // Choosing scopes for a member applies to their connected client at once, and to nobody else.
  const own = await connect(ada, environment);
  assert.equal(await setAccess([["userId", "user_BO"], ["access", "custom"], ["scopes", "tasks.read"]]), 303);
  assert.deepEqual(await bearer(client), ["list_incidents"]);
  assert.match((await approval(bo)).html, /Read only/);
  assert.deepEqual(await bearer(own), everything);

  // Without access the environment is gone for them everywhere, and their client is refused.
  assert.equal(await setAccess({ userId: "user_BO", access: "none" }), 303);
  assert.equal(await bearer(client), 401);
  assert.equal((await refresh(client.refresh_token)).status, 400);
  assert.deepEqual((await approval(bo)).choices, []);
  assert.doesNotMatch((await page(org, bo)).html, /Triage bot/);
  // The header token belongs to the environment rather than to a member.
  assert.deepEqual(await tools({ "X-Topdesk-Connection-Token": environment.token }), everything);

  // The default can be no access, with exceptions.
  assert.equal(await setAccess({ access: "none" }), 303);
  assert.equal(await setAccess({ userId: "user_BO", access: "default" }), 303);
  assert.equal(await bearer(own), 401);
  assert.equal(await bearer(client), 401);
  assert.match((await page(org, ada)).html, /No access/);
  assert.equal(await setAccess([["userId", "user_BO"], ["access", "custom"], ["scopes", "tasks.write"]]), 303);
  assert.deepEqual(await bearer(client), ["create_incident"]);

  // Saving the environment keeps everyone's access, and its scopes stay the limit.
  assert.equal((await post(environment.path + "?/save", ada, {
    name: "Triage bot", url: "https://acme.topdesk.net", mode: "application", id: "app", secret: "", scopes: "tasks.read"
  })).status, 303);
  assert.equal(await bearer(client), 401);

  // Only admins change access, only for members, and only to scopes the environment has.
  assert.equal(await setAccess({ userId: "user_BO", access: "default" }, bo), 403);
  assert.equal(await setAccess({ userId: "user_STRANGER", access: "none" }), 404);
  assert.equal(await setAccess([["userId", "user_BO"], ["access", "custom"], ["scopes", "tasks.write"]]), 400);

  // A removal that fails at WorkOS, or that WorkOS doesn't confirm, leaves them without access.
  await setAccess({ access: "all" });
  await setAccess({ userId: "user_BO", access: "default" });
  assert.equal((await approval(bo)).choices.length, 1);
  workos.failRemovals = true;
  assert.equal((await post(org + "/members?/remove", ada, { membershipId: membership.id })).status, 500);
  workos.failRemovals = false;
  assert.deepEqual((await approval(bo)).choices, []);
  assert.doesNotMatch((await page(org + "?connected=" + environment.envId, bo)).html, /Triage bot/);
  await setAccess({ access: "none" });

  // A member who leaves and comes back starts with the default.
  await setAccess([["userId", "user_BO"], ["access", "custom"], ["scopes", "tasks.read"]]);
  await post(org + "/members?/remove", ada, { membershipId: membership.id });
  await post(org + "/members?/invite", ada, { email: users.bo.email, role: "member" });
  workos.accept(users.bo.email);
  assert.deepEqual((await approval(bo)).choices, []);

  // A new environment can start closed.
  await addEnvironment({ name: "Private" });
  assert.deepEqual((await approval(bo)).choices, []);
});

test("members see their own MCP clients and revoke them one by one", async t => {
  const { ada, bo, org, post, page, addEnvironment, connect, refresh, bearer } = await organisation(t);
  const environment = await addEnvironment({ name: "Triage bot", everyone: "on" });
  const laptop = await connect(bo, environment);
  const phone = await connect(bo, environment);
  const grants = async session => Array.from((await page(org + "/clients", session)).html
    .matchAll(/name="grantId" value="([\w-]+)"/g), match => match[1]);
  const revoke = (session, grantId) => post(org + "/clients?/revoke", session, { grantId });
  const works = async client => typeof await bearer(client) !== "number";

  const shown = await grants(bo);
  assert.equal(shown.length, 2);
  assert.match((await page(org + "/clients", bo)).html, /Claude[^]*Triage bot[^]*Read and write/);
  // Other members, admins included, neither see nor revoke them.
  assert.deepEqual(await grants(ada), []);
  await revoke(ada, shown[0]);
  assert.deepEqual([await works(laptop), await works(phone)], [true, true]);

  // Revoking stops that client's access and refresh tokens, and leaves the other alone.
  assert.equal((await revoke(bo, shown[0])).status, 303);
  assert.equal((await grants(bo)).length, 1);
  const [revoked, kept] = await works(laptop) ? [phone, laptop] : [laptop, phone];
  assert.equal(await works(revoked), false);
  assert.equal((await refresh(revoked.refresh_token)).status, 400);
  const renewed = await refresh(kept.refresh_token);
  assert.equal(await works(renewed), true);
  // Refreshed tokens belong to the same client.
  assert.equal((await grants(bo)).length, 1);
  await revoke(bo, (await grants(bo))[0]);
  assert.deepEqual([await works(kept), await works(renewed)], [false, false]);

  // A new secret signs clients out, so they drop off the list.
  await connect(bo, environment);
  assert.equal((await grants(bo)).length, 1);
  await post(environment.path + "?/save", ada, {
    name: "Triage bot", url: "https://acme.topdesk.net", mode: "application", id: "app", secret: "new", scopes: "tasks.read"
  });
  assert.deepEqual(await grants(bo), []);
});
