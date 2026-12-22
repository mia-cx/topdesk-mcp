import assert from "node:assert/strict";
import test from "node:test";
import { Response } from "miniflare";
import { createClient } from "../src/client.js";
import { Fault } from "../src/fault.js";
import { scrubEvent } from "../src/lib/scrub.js";
import { monitored } from "../src/monitored.js";
import { organisation } from "./organisation-fixture.js";

test("a client gets a code for a fault, and only the message when it can do something about it", async () => {
  const reported = [];
  const monitor = { time: (name, run) => run(), done() {}, report: error => { reported.push(error.message); return "c0de"; } };
  const call = send => monitored(createClient({ TOPDESK_URL: "https://acme.topdesk.net", TOPDESK_BEARER_TOKEN: "x" }, send), monitor);
  const incidents = { operation: "GET /tas/api/incidents" };
  await assert.rejects(call(async () => { throw new TypeError("fetch failed"); })(incidents), /^Error: Couldn't reach TOPdesk\. \(error code c0de\)$/);
  const answer = body => call(async () => new Response(body, { headers: { "Content-Type": "application/json" } }));
  await assert.rejects(answer("{")(incidents), /Invalid JSON from TOPdesk \(HTTP 200\) \(error code c0de\)/);
  const stalled = new ReadableStream({ pull(controller) { controller.error(new DOMException("Too slow", "TimeoutError")); } });
  await assert.rejects(answer(stalled)(incidents), /didn't answer within 20 seconds\. \(error code c0de\)/);
  assert.equal(reported.splice(0).length, 3);
  for (const args of [{ operation: "POST /tas/api/incidents", body: {} }, { operation: "nonsense" }, { operation: 1 }]) {
    await assert.rejects(call(() => assert.fail("Nothing is sent"))(args), error => !/error code/.test(error.message));
  }
  const cancelled = AbortSignal.abort();
  await assert.rejects(call(async (url, { signal }) => signal.throwIfAborted())(incidents, cancelled), { name: "AbortError" });
  assert.deepEqual(reported, []);
});

test("Sentry gets faults and timings, but nothing about tickets, people or credentials", async t => {
  const envelopes = [];
  const traced = [];
  const { bo, stranger, org, workos, page, addEnvironment, connect, use } = await organisation(t, async (request, url) => {
    if (url.hostname === "o1.ingest.de.sentry.io") {
      envelopes.push(await request.text());
      return Response.json({});
    }
    if (request.headers.has("sentry-trace") || request.headers.has("baggage")) traced.push(url.href);
    if (url.pathname === "/oauth/token") return Response.json({ access_token: "private-token", expires_in: 3600 });
    return Response.json([{ number: "I 2612 001", request: "private-text" }]);
  }, { PUBLIC_SENTRY_DSN: "https://key@o1.ingest.de.sentry.io/1", PUBLIC_SENTRY_ENVIRONMENT: "staging", PUBLIC_SENTRY_RELEASE: "abc123" });
  const environment = await addEnvironment({ name: "Triage bot", everyone: "on" });
  const headers = { Authorization: "Bearer " + (await connect(bo, environment)).access_token };

  await use(headers, "list_incidents", { query: "briefDescription==private-search" });
  await use(headers, "update_incident", { number: "I 2612 001", body: { action: "private-text" } });
  await use(headers, "call", { operation: "private-operation" });
  workos.failing = true;
  // The error page shows a code that finds the report, also when the same thing breaks again.
  const codes = [];
  for (let time = 0; time < 2; time++) {
    const { status, html } = await page(org + "/members?q=private-search", stranger);
    assert.equal(status, 500);
    codes.push(html.match(/\b[0-9a-f]{32}\b/)[0]);
  }
  const items = () => envelopes.flatMap(envelope => envelope.split("\n").filter(Boolean).map(line => JSON.parse(line)));
  const reports = () => codes.map(code => items().find(item => item.exception && item.event_id === code));
  for (let waited = 0; waited < 40 && !reports().every(Boolean); waited++) await new Promise(resolve => setTimeout(resolve, 50));
  const [event, again] = reports();
  assert.ok(event && again && event !== again);
  // Source maps are found by this name, whatever folder the Worker runs in.
  assert.equal(event.exception.values[0].stacktrace.frames.at(-1).filename, "app:///worker.js");
  assert.equal(event.release, "abc123");
  assert.deepEqual([event.environment, event.request.url], ["staging", "https://fixture.invalid/orgs/:org/members"]);

  // Operations are timed under their template.
  const names = items().flatMap(item => item.items ?? []).map(span => span.name);
  for (const name of ["GET /tas/api/incidents", "PATCH /tas/api/incidents/number/{number}", "Unknown operation", "POST /mcp"]) {
    assert.ok(names.includes(name), name + " in " + [...new Set(names)]);
  }

  assert.ok(!names.some(name => /storage|audit/.test(name)));

  const sent = envelopes.join("\n");
  for (const secret of ["private-", "2612 001", "2612%20001", "2612+001", "example.com", "acme", "127.0.0.1", process.cwd(), "user_", "Triage", headers.Authorization.slice(7, 40), environment.token]) {
    assert.ok(!sent.includes(secret), secret + " was sent: " + sent.slice(Math.max(0, sent.indexOf(secret) - 200), sent.indexOf(secret) + 80));
  }
  assert.deepEqual(traced, []);
});

test("a report says what was going on, in names and numbers only", async t => {
  const reports = [];
  const { bo, stranger, org, workos, page, addEnvironment, connect, use } = await organisation(t, async (request, url) => {
    if (url.hostname === "o1.ingest.de.sentry.io") {
      reports.push(...(await request.text()).split("\n").filter(line => line.includes('"exception"')).map(line => JSON.parse(line)));
      return Response.json({});
    }
    if (url.pathname === "/oauth/token") return Response.json({ access_token: "private-token", expires_in: 3600 });
    return url.pathname.endsWith("operatorChanges") ? Response.json([{ briefDescription: "private-text" }])
      : new Response("<p>private-page", { status: 502, headers: { "Content-Type": "application/json; private=1" } });
  }, { PUBLIC_SENTRY_DSN: "https://key@o1.ingest.de.sentry.io/1", PUBLIC_SENTRY_ENVIRONMENT: "staging" });
  const environment = await addEnvironment({ name: "Private name", everyone: "on", scopes: ["assets.read", "tasks.read"] });
  const headers = { Authorization: "Bearer " + (await connect(bo, environment)).access_token };
  const report = async run => {
    reports.length = 0;
    await run();
    for (let waited = 0; waited < 40 && !reports.length; waited++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(reports.length, 1);
    assert.doesNotMatch(JSON.stringify(reports), /private|example\.com|acme/i);
    return reports[0];
  };

  const orgId = org.slice("/orgs/".length);
  const { tags, contexts } = await report(() => use(headers, "execute", { code: `
    await call({ operation: "GET /tas/api/operatorChanges", query: { pageStart: 1 } });
    return call({ operation: "GET /tas/api/assetmgmt/assets", query: { searchTerm: "private-search" } });` }));
  assert.deepEqual(tags, {
    organisation: orgId, connection: "MCP sign-in", mode: "application", tool: "execute", operation: "GET /tas/api/assetmgmt/assets"
  });
  const { milliseconds, earlier, ...call } = contexts.call;
  assert.deepEqual(call, { parameters: ["searchTerm"], dryRun: false });
  assert.ok(milliseconds >= 0);
  assert.equal(earlier.length, 1);
  assert.match(earlier[0], /^GET \/tas\/api\/operatorChanges: 200 in \d+ ms$/);
  assert.deepEqual(contexts.details, {
    step: "reading the answer", request: "GET /tas/api/assetmgmt/assets", status: 502, contentType: "application/json", bytes: 15
  });
  assert.equal(contexts.connection.environment, environment.envId);
  assert.match(contexts.connection.scopes, /assets\.read/);

  workos.failing = true;
  const dashboard = await report(() => page(org + "/members?/private-search", stranger));
  assert.equal(dashboard.tags.organisation, orgId);
  assert.deepEqual(dashboard.contexts.page, { route: "/orgs/[org]/members" });
});

test("what TOPdesk puts in a header or a language only reaches Sentry in a known form", () => {
  const details = values => scrubEvent({}, { originalException: new Fault("Broken", { cause: new Fault("Cause", values) }) }).contexts.details;
  const known = { contentType: "application/x.topdesk-kb-ki-list-v1+json", language: "nl-BE", status: 502 };
  assert.deepEqual(details({ ...known, secret: "private" }), known);
  assert.deepEqual(details({ contentType: "text/private-text", language: "private" }), { contentType: "other", language: "other" });
});

test("with zero data retention an organisation has no audit log and nothing reaches Sentry", async t => {
  const envelopes = [];
  let held;
  const { ada, bo, stranger, org, workos, post, page, addEnvironment, connect, refresh, use } = await organisation(t, async (request, url) => {
    if (url.hostname === "o1.ingest.de.sentry.io") {
      envelopes.push(await request.text());
      return Response.json({});
    }
    if (url.pathname === "/oauth/token") return Response.json({ access_token: "app-token", expires_in: 3600 });
    await held;
    return url.pathname.includes("knowledge") ? Response.json({ item: [] }) : new Response("{", { headers: { "Content-Type": "application/json" } });
  }, { PUBLIC_SENTRY_DSN: "https://key@o1.ingest.de.sentry.io/1", PUBLIC_SENTRY_ENVIRONMENT: "staging" });
  const environment = await addEnvironment({ name: "Triage bot", everyone: "on", scopes: ["assets.read", "tasks.write", "knowledge-items.read"] });
  await post(environment.tenantPath + "?/knowledge", ada, { search: "on" });
  const token = { "X-Topdesk-Connection-Token": environment.token };
  /** Uses MCP and the dashboard in every way that reports something, and returns what reached Sentry. */
  async function session() {
    envelopes.length = 0;
    const client = await connect(bo, environment);
    assert.equal((await refresh(client.refresh_token)).status, 200);
    const answers = [];
    for (const headers of [{ Authorization: "Bearer " + client.access_token }, token]) {
      answers.push((await use(headers, "list_assets", {})).content[0].text);
      answers.push((await use(headers, "execute", { code: `return call({ operation: "GET /tas/api/assetmgmt/assets" });` })).content[0].text);
      await use(headers, "find_knowledge_items", { query: "break the model" });
      await use(headers, "call", { operation: "POST /tas/api/operatorChanges", body: {} });
    }
    await post(environment.tenantPath + "?/knowledge", ada, { search: "on" });
    workos.failing = true;
    const { status, html } = await page(org + "/members", stranger);
    workos.failing = false;
    assert.equal(status, 500);
    // Timings are sent half a second after a request.
    await new Promise(resolve => setTimeout(resolve, 1200));
    return { answers, html, sent: envelopes.join("\n") };
  }

  const reported = await session();
  for (const answer of reported.answers) assert.match(answer, /Invalid JSON.*error code [0-9a-f]{32}/);
  for (const text of ["WorkOS request failed", "Embedding failed", "The model is broken", "Invalid JSON", "POST /mcp", "alarm", "/orgs/:org/members"]) {
    assert.ok(reported.sent.includes(text), text);
  }
  assert.ok(reported.sent.includes("/orgs/:org/environments/:tenant"));
  assert.doesNotMatch(reported.sent, /acme\.topdesk/);
  assert.match((await page(org + "/log?show=all", ada)).html, /Connected an MCP client/);

  await post(org + "/settings?/zeroRetention", bo, { retention: "zero" });
  assert.match((await page(org + "/log?show=all", ada)).html, /Connected an MCP client/);
  await post(org + "/settings?/zeroRetention", ada, { retention: "zero" });
  await new Promise(resolve => setTimeout(resolve, 1000));
  const silent = await session();
  assert.equal(silent.sent, "");
  assert.match(silent.answers[0], /Invalid JSON/);
  assert.ok(!/[0-9a-f]{32}/.test(silent.answers.join() + silent.html), "A code that finds nothing was shown");
  assert.match((await page(org + "/log?show=all", ada)).html, /nothing is logged/);

  // The old log is gone, and logging starts again from here, without a read that was still going on.
  let release;
  held = new Promise(resolve => { release = resolve; });
  const reading = use(token, "list_assets", {});
  await new Promise(resolve => setTimeout(resolve, 200));
  await post(org + "/settings?/zeroRetention", ada, {});
  release();
  await reading;
  await new Promise(resolve => setTimeout(resolve, 200));
  const { html } = await page(org + "/log?show=all", ada);
  assert.match(html, /Turned off zero data retention/);
  assert.doesNotMatch(html, /Header token/);
  assert.doesNotMatch(html, /Connected an MCP client/);
  assert.match((await session()).sent, /WorkOS request failed/);
});
