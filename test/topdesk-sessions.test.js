import assert from "node:assert/strict";
import test from "node:test";
import { Response } from "miniflare";
import { organisation } from "./organisation-fixture.js";

/**
 * Bo works as himself in TOPdesk, whose refresh tokens work once. `topdesk.lifetime` is how many seconds its
 * next access token lasts, `topdesk.down` makes it fail to renew, and `renewals` lists how each one went.
 */
async function signedIn(t) {
  const topdesk = { lifetime: 900, down: false };
  const renewals = [];
  const sent = [];
  let issued = 0;
  const fixture = await organisation(t, async (request, url) => {
    if (url.pathname === "/tas/api/operators/current") return Response.json({ id: "1" });
    if (url.pathname !== "/oauth/token") {
      sent.push(request.headers.get("authorization"));
      return Response.json([]);
    }
    const params = new URLSearchParams(await request.text());
    if (params.get("grant_type") === "refresh_token") {
      if (topdesk.down) return new Response("Bad gateway", { status: 502 });
      const works = params.get("refresh_token") === "refresh-" + issued;
      renewals.push(works);
      if (!works) return Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    issued++;
    return Response.json({
      access_token: "access-" + issued, refresh_token: "refresh-" + issued, token_type: "Bearer", expires_in: topdesk.lifetime
    });
  });
  const { ada, bo, org, post, page, connectTopdesk, use } = fixture;
  const url = "https://acme.topdesk.net";
  await post(org + "/environments/new?/save", ada, [
    ...Object.entries({ url, mode: "delegated", id: "app", secret: "secret", everyone: "on" }),
    ...["incidents.read", "changes.read"].map(scope => ["scopes", scope])
  ]);
  const [envId] = (await page(org, ada)).html.match(/env_[a-f0-9]{24}/);
  const signIn = () => connectTopdesk(bo, { envId }, "code");
  const read = async ({ access_token }, tool = "list_incidents") => {
    const { isError, content: [{ text }] } = await use({ Authorization: "Bearer " + access_token }, tool, {});
    return isError ? text : JSON.parse(text).status;
  };
  const clients = async () => (await page(org + "/clients", bo)).html.match(/Revoke Claude/g)?.length ?? 0;
  return { ...fixture, topdesk, renewals, sent, url, envId, signIn, read, clients };
}

test("requests that arrive together renew the TOPdesk session once", async t => {
  const { topdesk, renewals, envId, bo, signIn, connect, read, clients } = await signedIn(t);
  // Within the minute before it expires, so the next request renews it.
  topdesk.lifetime = 30;
  await signIn();
  const client = await connect(bo, { envId });
  renewals.length = 0;
  topdesk.lifetime = 900;
  assert.deepEqual(await Promise.all(Array.from({ length: 5 }, () => read(client))), [200, 200, 200, 200, 200]);
  assert.deepEqual(renewals, [true]);
  assert.equal(await clients(), 1);
});

test("MCP clients stay connected when the TOPdesk session ends, and work again once the member signs in to TOPdesk", async t => {
  const { topdesk, sent, url, envId, bo, org, post, signIn, connect, refresh, read, clients } = await signedIn(t);
  await signIn();
  await post(org + "?/saveToken", bo, { envId, url, loginName: "bo", token: "bo-token" });
  let client = await connect(bo, { envId });
  assert.deepEqual([await read(client), await read(client, "list_changes")], [200, 200]);

  // Connecting TOPdesk again gives a new session, which the same client uses.
  sent.length = 0;
  await signIn();
  assert.equal(await read(client), 200);
  assert.deepEqual(sent, ["Bearer access-2"]);

  // While there's none, the client hears where to connect TOPdesk, keeps its access and sends nothing, also not with the API token.
  await post(org + "?/disconnect", bo, { envId });
  sent.length = 0;
  assert.match(await read(client), new RegExp("connect TOPdesk again at https://fixture.invalid" + org + " .*stays connected"));
  assert.match(await read(client, "list_changes"), /connect TOPdesk again/);
  client = await refresh(client.refresh_token);
  assert.equal(client.status, 200);
  assert.match(await read(client), /connect TOPdesk again/);
  assert.deepEqual(sent, []);
  assert.equal(await clients(), 1);

  // TOPdesk being down for a moment doesn't end the session.
  topdesk.lifetime = 1;
  await signIn();
  await new Promise(resolve => setTimeout(resolve, 1100));
  topdesk.down = true;
  assert.match(await read(client), /couldn't renew the member's sign-in.*Try again/);
  Object.assign(topdesk, { down: false, lifetime: 900 });
  assert.equal(await read(client), 200);
  assert.equal(await clients(), 1);
});
