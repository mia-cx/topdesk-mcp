import assert from "node:assert/strict";
import test from "node:test";
import { organisation, users } from "./organisation-fixture.js";

const page = "/orgs/account";
const change = page + "/change";

/** Someone's browser: keeps the cookies it gets, and starts with their `session`. */
function browser({ post, request }, session) {
  const cookies = new Map([session.split(/=(.*)/s).slice(0, 2)]);
  const header = () => [...cookies].map(([name, value]) => name + "=" + value).join("; ");
  return {
    cookies,
    /** Submits a form. Those of a change come from the page as it is now, unless `fields` has another `id`. */
    async submit(path, fields = {}, from) {
      if (path.startsWith(change) && !fields.id) fields = { ...fields, id: (await this.open(change)).html.match(/name="id" value="([^"]+)"/)?.[1] ?? "" };
      const response = await post(path, header(), fields, from);
      for (const cookie of response.headers.getSetCookie()) {
        const [, name, value] = cookie.match(/^([^=]+)=([^;]*)/);
        if (value) cookies.set(name, value);
        else cookies.delete(name);
      }
      return { status: response.status, location: response.headers.get("location"), html: await response.text() };
    },
    async open(path) {
      const response = await request(path, { headers: { Cookie: header() } });
      return { status: response.status, location: response.headers.get("location"), html: await response.text() };
    }
  };
}

test("a new email address counts once its code is entered, and then everywhere", async t => {
  const fixture = await organisation(t);
  const { ada, bo, org, workos, approval } = fixture;
  const { id, email } = users.bo;
  const { codes } = workos.accounts[id];
  const his = browser(fixture, bo);
  await fixture.page(org + "/members", ada);

  // Without the code sent to the current address there's nothing to go on with.
  assert.equal((await his.submit(change + "?/newEmail", { email: "new@example.com" })).location, page);
  assert.equal((await his.submit(page + "?/start", { change: "email" })).location, change);
  assert.equal((await his.submit(change + "?/newEmail", { email: "new@example.com" })).location, change);
  assert.equal((await his.submit(change + "?/code", { code: "000000" })).status, 400);
  assert.equal((await his.submit(change + "?/newCode", { code: "000000" })).location, change);
  assert.deepEqual(Object.keys(codes), [email]);

  await his.submit(change + "?/code", { code: codes[email] });
  const taken = await his.submit(change + "?/newEmail", { email: users.ada.email });
  assert.match(taken.html, /You can(?:'|&#39;)t use that email address/);
  await his.submit(change + "?/newEmail", { email: "New@example.com" });
  assert.match((await his.open(change)).html, /Enter the code sent to new@example\.com/);
  // A code for the current address says nothing about the new one.
  assert.equal((await his.submit(change + "?/newCode", { code: codes[email] })).status, 400);
  assert.equal(workos.users.bo.email, email);
  assert.match((await fixture.page(org + "/members", ada)).html, /bo@example\.com/);

  assert.equal((await his.submit(change + "?/newCode", { code: codes["new@example.com"] })).location, page + "?done=email");
  assert.equal(workos.users.bo.email, "new@example.com");
  for (const html of [(await his.open(org)).html, (await fixture.page(org + "/members", ada)).html, (await approval(bo)).html]) {
    assert.match(html, /new@example\.com/);
    assert.doesNotMatch(html, /bo@example\.com/);
  }
  // It's done, so the next change needs a code again.
  assert.equal((await his.open(change)).location, page);
});

test("nobody can change someone else's account, not even an admin", async t => {
  const fixture = await organisation(t);
  const { ada, bo, workos } = fixture;
  const [hers, his] = [browser(fixture, ada), browser(fixture, bo)];
  const boBefore = structuredClone(workos.users.bo);
  const boSession = [...workos.sessions.values()].find(({ userId }) => userId === users.bo.id).id;

  const names = { firstName: "Eve", lastName: "", userId: users.bo.id, user_id: users.bo.id, user: users.bo.id };
  await hers.submit(page + "?/name", names);
  assert.equal(workos.users.ada.firstName, "Eve");
  assert.deepEqual(workos.users.bo, boBefore);
  await hers.submit(page + "?/endSession", { sessionId: boSession });
  assert.ok(workos.sessions.has(boSession));
  assert.equal((await his.open(page)).status, 200);

  // Someone else's half-finished change is no use, also not after its code was right.
  await his.submit(page + "?/start", { change: "password" });
  await his.submit(change + "?/code", { code: workos.accounts[users.bo.id].codes[users.bo.email] });
  for (const [name, value] of his.cookies) if (!hers.cookies.has(name)) hers.cookies.set(name, value);
  assert.equal((await hers.submit(change + "?/password", { password: "a-long-password" })).location, page);
  for (const { id } of [users.ada, users.bo]) assert.equal(workos.accounts[id].password, null);

  assert.equal((await his.submit(change + "?/password", { password: "a-long-password" }, "https://evil.example")).status, 403);
  assert.equal(workos.accounts[users.bo.id].password, null);
});

test("a password is set with a code and changed with the current one", async t => {
  const fixture = await organisation(t);
  const own = fixture.workos.accounts[users.stranger.id];
  // Also for someone who isn't in an organisation.
  const theirs = browser(fixture, fixture.stranger);
  assert.equal((await theirs.submit(change + "?/password", { password: "a-long-password" })).location, page);
  await theirs.submit(page + "?/start", { change: "password" });
  await theirs.submit(change + "?/password", { password: "a-long-password" });
  assert.equal(own.password, null);
  await theirs.submit(change + "?/code", { code: own.codes[users.stranger.email] });
  assert.match((await theirs.submit(change + "?/password", { password: "short" })).html, /Use at least 10 characters\./);
  assert.equal((await theirs.submit(change + "?/password", { password: " a-long-password " })).location, page + "?done=password");
  assert.equal(own.password, " a-long-password ");

  const wrong = await theirs.submit(page + "?/password", { currentPassword: "a guess", newPassword: "another-password" });
  assert.match(wrong.html, /Your current password isn(?:'|&#39;)t right/);
  const blank = await theirs.submit(page + "?/password", { currentPassword: "", newPassword: "another-password" });
  assert.match(blank.html, /Enter your current password and a new one/);
  assert.equal(own.password, " a-long-password ");
  await theirs.submit(page + "?/password", { currentPassword: " a-long-password ", newPassword: "another-password" });
  assert.equal(own.password, "another-password");
});

test("two-step sign-in and passkeys change only after a code, and the key is shown once", async t => {
  const fixture = await organisation(t);
  const own = fixture.workos.accounts[users.bo.id];
  own.passkeys = [{ id: "passkey_1", createdAt: "2026-01-05T09:00:00.000Z", lastVerifiedAt: null }];
  const his = browser(fixture, fixture.bo);
  const confirm = async fields => {
    await his.submit(page + "?/start", fields);
    assert.equal((await his.submit(change + "?/code", { code: "000000" })).status, 400);
    return () => his.submit(change + "?/code", { code: own.codes[users.bo.email] });
  };

  const turnOn = await confirm({ change: "two-step" });
  assert.equal((await his.submit(change + "?/enrol")).location, change);
  const shown = await turnOn();
  assert.match(shown.html, /JBSWY3DPEHPK3PXP/);
  assert.match(shown.html, /src="data:image\/png/);
  assert.doesNotMatch((await his.open(change)).html, /JBSWY3DPEHPK3PXP/);
  assert.equal((await his.submit(change + "?/twoStep", { code: "654321" })).status, 400);
  assert.equal(own.twoStep, false);
  assert.equal((await his.submit(change + "?/twoStep", { code: "123 456" })).location, page + "?done=two-step");
  assert.equal(own.twoStep, true);

  const turnOff = await confirm({ change: "no-two-step" });
  assert.equal(own.twoStep, true);
  await turnOff();
  assert.equal(own.twoStep, false);

  const remove = await confirm({ change: "passkey", passkeyId: "passkey_1" });
  assert.equal(own.passkeys.length, 1);
  await remove();
  assert.equal(own.passkeys.length, 0);
});

test("a form of an earlier change can't confirm a later one", async t => {
  const fixture = await organisation(t);
  const own = fixture.workos.accounts[users.bo.id];
  own.passkeys = ["passkey_1", "passkey_2"].map(id => ({ id, createdAt: "2026-01-05T09:00:00.000Z", lastVerifiedAt: null }));
  const his = browser(fixture, fixture.bo);
  const start = async passkeyId => {
    await his.submit(page + "?/start", { change: "passkey", passkeyId });
    return (await his.open(change)).html.match(/name="id" value="([^"]+)"/)[1];
  };
  const [first, second] = [await start("passkey_1"), await start("passkey_2")];
  const code = own.codes[users.bo.email];
  assert.equal((await his.submit(change + "?/code", { id: first, code })).location, change);
  assert.equal(own.passkeys.length, 2);
  await his.submit(change + "?/code", { id: second, code });
  assert.deepEqual(own.passkeys.map(({ id }) => id), ["passkey_1"]);
});

test("someone who signs in through their organisation can't change their details here", async t => {
  const fixture = await organisation(t);
  const { workos, signIn } = fixture;
  workos.users.bo.sso = true;
  const his = browser(fixture, (await signIn("bo")).session);
  const { html } = await his.open(page);
  assert.match(html, /Your organisation manages your details/);
  assert.doesNotMatch(html, /action="\?\/(start|name|password)"/);
  const before = structuredClone([workos.users.bo, workos.accounts[users.bo.id]]);
  for (const path of [page + "?/name", page + "?/password", page + "?/start",
    ...["code", "resend", "newEmail", "newCode", "password", "enrol", "twoStep"].map(action => change + "?/" + action)]) {
    const fields = { change: "email", firstName: "Eve", email: "new@example.com", currentPassword: "x", newPassword: "y", password: "z", code: "1" };
    assert.equal((await his.submit(path, fields)).status, 403, path);
  }
  assert.deepEqual([workos.users.bo, workos.accounts[users.bo.id]], before);
});

test("signing out somewhere else ends that session here at once", async t => {
  const fixture = await organisation(t);
  const { bo, org, workos, signIn } = fixture;
  const sessions = [bo];
  for (let i = 0; i < 2; i++) sessions.push((await signIn("bo")).session);
  const [first, second, third] = sessions.map(session => browser(fixture, session));
  const signedIn = async () => Promise.all([first, second, third].map(async ({ open }) => (await open(org)).status));
  assert.deepEqual(await signedIn(), [200, 200, 200]);
  const [firstId] = [...workos.sessions.values()].filter(({ userId }) => userId === users.bo.id).map(({ id }) => id);

  await third.submit(page + "?/endSession", { sessionId: firstId });
  assert.deepEqual(await signedIn(), [303, 200, 200]);
  assert.equal((await first.submit(page + "?/name", { firstName: "Eve" })).location, "/auth/login");
  assert.equal(workos.users.bo.firstName, undefined);
  await third.submit(page + "?/endSession");
  assert.deepEqual(await signedIn(), [303, 303, 200]);
  // Signing out in a browser itself ends it at WorkOS too, so it isn't in the list anymore. That happens afterwards.
  const mine = () => [...workos.sessions.values()].filter(({ userId }) => userId === users.bo.id).length;
  const before = mine();
  await third.submit("/auth/logout");
  for (let i = 0; i < 50 && mine() === before; i++) await new Promise(done => setTimeout(done, 20));
  assert.equal(mine(), before - 1);
  // Signing in again works.
  assert.equal((await browser(fixture, (await signIn("bo")).session).open(org)).status, 200);
});

test("the account page opens while WorkOS is down", async t => {
  const fixture = await organisation(t);
  const { ada, org, workos } = fixture;
  await fixture.page(org, ada);
  workos.failing = true;
  const { status, html } = await fixture.page(page, ada);
  assert.equal(status, 200);
  assert.match(html, /ada@example\.com/);
});
