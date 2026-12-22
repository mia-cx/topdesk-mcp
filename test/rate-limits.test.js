import assert from "node:assert/strict";
import test from "node:test";
import { Response } from "miniflare";
import { createClient } from "../src/client.js";
import { connectionLimits } from "../src/rate-limits.js";
import { connectionAccess } from "../src/scopes.js";
import { customSettings } from "../src/settings.js";
import { organisation } from "./organisation-fixture.js";

/** Waits for the next minute when this one is nearly over, because the counters start again with it. */
async function wholeMinute() {
  const left = 60_000 - Date.now() % 60_000;
  if (left < 15_000) await new Promise(resolve => setTimeout(resolve, left + 100));
}

const times = (count, run) => Promise.all(Array.from({ length: count }, run));

test("a person and a header token each have their own allowance, and TOPdesk gets no more than that", async t => {
  await wholeMinute();
  let sent = 0;
  const { bo, ada, addEnvironment, connect, tools, use } = await organisation(t, (request, url) => {
    if (url.pathname === "/tas/api/operatorChanges") sent++;
    return Response.json(url.pathname === "/oauth/token" ? { access_token: "app-token", expires_in: 3600 } : []);
  });
  const environment = await addEnvironment({ name: "Triage bot", everyone: "on" });
  const bearer = async session => ({ Authorization: "Bearer " + (await connect(session, environment)).access_token });
  const [boHeaders, adaHeaders] = [await bearer(bo), await bearer(ada)];

  // 20 scripts of 20 calls each. Different pages, so no answer comes from the cache.
  let page = 0;
  const scripts = await times(20, () => use(boHeaders, "execute", { code: `
    const statuses = await Promise.all(Array.from({ length: 20 }, (_, index) =>
      call({ operation: "GET /tas/api/operatorChanges", query: { pageStart: ${20 * page++} + index } })));
    return statuses.map(({ status, data }) => status === 429 ? data.message : status);` }));
  const answers = scripts.flatMap(({ content: [{ text }] }) => JSON.parse(text));
  const refused = answers.filter(answer => answer !== 200);
  assert.equal(sent, answers.length - refused.length);
  assert.ok(sent <= 310, "sent " + sent);
  assert.match(refused[0], /wasn't sent. Wait a minute, then fetch in bulk/);

  // The environment's own sign-in doesn't count, so the next request also hears why it has to wait.
  const { content: [{ text }] } = await use(boHeaders, "call", { operation: "GET /tas/api/operatorChanges", query: { pageStart: 9998 } });
  assert.match(text, /"status":429.*wasn't sent/);

  // Other people and the header token aren't affected.
  const change = { operation: "GET /tas/api/operatorChanges", query: { pageStart: 9999 } };
  for (const headers of [adaHeaders, { "X-Topdesk-Connection-Token": environment.token }]) {
    assert.equal((await use(headers, "call", change)).isError, false);
  }

  // MCP requests are limited too: 120 for a person, more for the header token.
  const statuses = await times(130, () => tools(adaHeaders));
  assert.ok(statuses.includes(429));
  assert.ok(!(await times(130, () => tools({ "X-Topdesk-Connection-Token": environment.token }))).includes(429));
});

test("an address that keeps registering clients or signing in has to wait", async t => {
  await wholeMinute();
  const { request } = await organisation(t);
  const from = (ip, path) => request(path, { headers: { "CF-Connecting-IP": ip } });
  const statuses = (await times(40, () => from("192.0.2.1", "/auth/login"))).map(({ status }) => status);
  assert.deepEqual([...new Set(statuses)].sort(), [303, 429]);
  const refused = await from("192.0.2.1", "/auth/login");
  assert.equal(refused.headers.get("Retry-After"), "60");
  assert.equal((await from("192.0.2.2", "/auth/login")).status, 303);
});

test("a script with direct credentials can't send TOPdesk token requests without end", async t => {
  await wholeMinute();
  let signIns = 0;
  const { use } = await organisation(t, () => {
    signIns++;
    return Response.json({ access_token: "app-token", expires_in: 3600 });
  });
  const headers = { "X-Topdesk-Environment": "acme", "X-Topdesk-Client-Id": "app", "X-Topdesk-Client-Secret": "secret", "X-Topdesk-Allow-Writes": "true" };
  await times(20, () => use(headers, "execute", { code: `
    for (let index = 0; index < 20; index++) await call({ operation: "POST /oauth/token", body: { grant_type: "client_credentials" } });` }));
  assert.ok(signIns > 100 && signIns <= 130, "signed in " + signIns);
});

test("a record gets its own value back, also when the connection runs into its limit halfway", async t => {
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, { method, body }) => {
    sent.push([method, body && JSON.parse(body)]);
    return Response.json({ optionalFields1: { boolean1: false } });
  });
  let left = 2;
  const limits = connectionLimits({ LIMIT_300: { limit: async () => ({ success: left-- > 0 }) } }, new Request("https://mcp.example"), null);
  const env = { TOPDESK_URL: "https://acme.topdesk.net", TOPDESK_USERNAME: "bot", TOPDESK_API_KEY: "key", TOPDESK_ALLOW_WRITES: "true" };
  const settings = customSettings([{ name: "suppressMail", description: "No e-mail.", type: "incident", kind: "boolean", tab: 1, number: 1, behaviour: "change", choose: "no" }]);
  const call = settings.apply(createClient(env, limits.send), connectionAccess(env));
  const result = await call({ operation: "PATCH /tas/api/incidents/id/{id}", path: { id: "1" }, body: { closed: true }, settings: { suppressMail: true } });
  assert.equal(result.status, 429);
  assert.deepEqual(sent, [["GET", undefined], ["PATCH", { optionalFields1: { boolean1: true } }], ["PATCH", { optionalFields1: { boolean1: false } }]]);
});
