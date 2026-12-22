import assert from "node:assert/strict";
import test from "node:test";
import { Response } from "miniflare";
import { createClient } from "../src/client.js";
import { monitored } from "../src/monitored.js";
import { organisation } from "./organisation-fixture.js";

test("a client gets a code for a fault, and only the message when it can do something about it", async () => {
  const reported = [];
  const monitor = { time: (name, run) => run(), report: error => { reported.push(error.message); return "c0de"; } };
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
  const { bo, org, workos, page, addEnvironment, connect, use } = await organisation(t, async (request, url) => {
    if (url.hostname === "o1.ingest.de.sentry.io") {
      envelopes.push(await request.text());
      return Response.json({});
    }
    if (request.headers.has("sentry-trace") || request.headers.has("baggage")) traced.push(url.href);
    if (url.pathname === "/oauth/token") return Response.json({ access_token: "private-token", expires_in: 3600 });
    return Response.json([{ number: "I 2612 001", request: "private-text" }]);
  }, { PUBLIC_SENTRY_DSN: "https://key@o1.ingest.de.sentry.io/1", PUBLIC_SENTRY_ENVIRONMENT: "staging" });
  const environment = await addEnvironment({ name: "Triage bot", everyone: "on" });
  const headers = { Authorization: "Bearer " + (await connect(bo, environment)).access_token };

  await use(headers, "list_incidents", { query: "briefDescription==private-search" });
  await use(headers, "update_incident", { number: "I 2612 001", body: { action: "private-text" } });
  await use(headers, "call", { operation: "private-operation" });
  workos.failing = true;
  // The error page shows a code that finds the report, also when the same thing breaks again.
  const codes = [];
  for (let time = 0; time < 2; time++) {
    const { status, html } = await page(org + "/members?q=private-search", bo);
    assert.equal(status, 500);
    codes.push(html.match(/\b[0-9a-f]{32}\b/)[0]);
  }
  const items = () => envelopes.flatMap(envelope => envelope.split("\n").filter(Boolean).map(line => JSON.parse(line)));
  const reports = () => codes.map(code => items().find(item => item.exception && item.event_id === code));
  for (let waited = 0; waited < 40 && !reports().every(Boolean); waited++) await new Promise(resolve => setTimeout(resolve, 50));
  const [event, again] = reports();
  assert.ok(event && again && event !== again);
  assert.ok(event.exception.values[0].stacktrace.frames.length);
  assert.deepEqual([event.environment, event.request.url], ["staging", "https://fixture.invalid/orgs/:org/members"]);

  // Operations are timed under their template.
  const names = items().flatMap(item => item.items ?? []).map(span => span.name);
  for (const name of ["GET /tas/api/incidents", "PATCH /tas/api/incidents/number/{number}", "Unknown operation", "POST /mcp"]) {
    assert.ok(names.includes(name), name + " in " + [...new Set(names)]);
  }

  assert.ok(!names.some(name => /storage|audit/.test(name)));

  const sent = envelopes.join("\n");
  for (const secret of ["private-", "2612 001", "2612%20001", "2612+001", "example.com", "acme", "127.0.0.1", "user_", "Triage", headers.Authorization.slice(7, 40), environment.token]) {
    assert.ok(!sent.includes(secret), secret + " was sent: " + sent.slice(Math.max(0, sent.indexOf(secret) - 200), sent.indexOf(secret) + 80));
  }
  assert.deepEqual(traced, []);
});
