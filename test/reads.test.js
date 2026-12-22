import test from "node:test";
import assert from "node:assert/strict";
import { Response } from "miniflare";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { bundleReads } from "../src/bundle.js";
import { createClient } from "../src/client.js";
import { execute } from "../src/execute.js";
import { ReadCache } from "../src/read-cache.js";
import { fakeWorkos, startWorker } from "./worker-fixture.js";

const ada = { TOPDESK_URL: "https://example.invalid", TOPDESK_USERNAME: "ada", TOPDESK_API_KEY: "fixture", TOPDESK_ALLOW_WRITES: "true" };
const bo = { ...ada, TOPDESK_USERNAME: "bo" };
const one = number => ({ operation: "GET /tas/api/incidents/number/{number}", path: { number } });
const update = (number, body = { action: "Fixed" }) => ({ operation: "PATCH /tas/api/incidents/number/{number}", path: { number }, body });

/** A tenant with three incidents, one of them a partial of another, that logs each request it gets. */
function tenant({ lists = true } = {}) {
  const sent = [];
  const incidents = ["I 001", "I 002", "I 003"].map((number, index) => ({
    id: "3fa85f64-5717-4562-b3fc-00000000000" + index, number, status: index === 2 ? "partial" : "secondLine",
    mainIncident: index === 2 ? { number: "I 001" } : null, revision: 0
  }));
  const send = async (url, { method }) => {
    const path = decodeURIComponent(url.pathname).replace("/tas/api/", "");
    sent.push(method + " " + path + (url.searchParams.has("query") ? "?" + url.searchParams.get("query") : ""));
    const key = path.split("/").at(-1);
    const incident = incidents.find(({ id, number }) => id === key || number.replace(" ", "") === key.replace(" ", "").toUpperCase());
    if (method === "PATCH") return Response.json({ ...incident, revision: ++incident.revision });
    if (path === "incidents") {
      const query = url.searchParams.get("query");
      if (query && !lists) return Response.json({ message: "Unknown operator" }, { status: 400 });
      return Response.json(incidents.filter(({ id, number }) => !query || query.includes(id) || query.includes(number)));
    }
    return incident ? Response.json(incident) : Response.json({ message: "Not found" }, { status: 404 });
  };
  return { sent, send, take: () => sent.splice(0) };
}

test("a repeated read within 30 seconds reuses the answer and says how old it is", async t => {
  let now = 1_000_000;
  t.mock.method(Date, "now", () => now);
  const { send, take } = tenant();
  const call = createClient(ada, send, new ReadCache());
  const list = { operation: "GET /tas/api/incidents", query: { pageSize: 5, fields: "number" } };
  const first = await call(list);
  now += 12_000;
  const again = await call({ ...list, query: { fields: "number", pageSize: 5 } });
  assert.deepEqual(again.data, first.data);
  assert.equal(again.headers.age, "12");
  assert.equal(take().length, 1);
  now += 18_000;
  await call(list);
  assert.equal(take().length, 1);
  // Failures and conditional reads always go to TOPdesk.
  for (const read of [one("missing"), { ...one("I 001"), headers: { "If-None-Match": '"1"' } }]) {
    await call(read);
    await call(read);
    assert.equal(take().length, 2);
  }
});

test("one identity never gets an answer another identity was given", async () => {
  const { send, take } = tenant();
  const cache = new ReadCache();
  await createClient(ada, send, cache)(one("I 001"));
  await createClient(bo, send, cache)(one("I 001"));
  assert.equal(take().length, 2);
  // Signing in changes who the client acts as, so its later reads don't use the cache at all.
  const switching = createClient(ada, async (url, init) => url.pathname.includes("/login/") ? Response.json("session") : send(url, init), cache);
  await switching({ operation: "GET /tas/api/login/person" });
  await switching(one("I 001"));
  assert.equal(take().length, 1);
});

test("a write by anyone refreshes that incident, every list and linked incidents, but not other incidents", async () => {
  const { send, take } = tenant();
  const cache = new ReadCache();
  const reader = createClient(ada, send, cache);
  const writer = createClient(bo, send, cache);
  const list = { operation: "GET /tas/api/incidents", query: { fields: "number" } };
  const readAll = async () => {
    for (const read of [one("I 001"), one("I 002"), one("I 003"), list]) await reader(read);
    return take();
  };
  assert.equal((await readAll()).length, 4);
  assert.deepEqual(await readAll(), []);
  await writer(update("i001"));
  take();
  assert.deepEqual(await readAll(), ["GET incidents/number/I 001", "GET incidents/number/I 003", "GET incidents"]);
  assert.equal((await reader(one("I 001"))).data.revision, 1);
  // Linking incidents changes both, and other writes can change anything.
  for (const write of [update("I 001", { mainIncident: { number: "I 002" } }), { operation: "POST /tas/api/incidents", body: {} }]) {
    await readAll();
    await writer(write);
    take();
    assert.equal((await readAll()).length, 4);
  }
});

test("an answer read before a write and received after it isn't kept", async () => {
  const { send, take } = tenant();
  const cache = new ReadCache();
  let release;
  const slow = createClient(ada, async (url, init) => {
    const response = await send(url, init);
    await new Promise(resolve => { release = resolve; });
    return response;
  }, cache);
  const early = slow(one("I 002"));
  while (!release) await new Promise(setImmediate);
  await createClient(ada, send, cache)(update("I 002"));
  release();
  assert.equal((await early).data.revision, 0);
  take();
  assert.equal((await createClient(ada, send, cache)(one("I 002"))).data.revision, 1);
});

test("a broken cache leaves requests working", async t => {
  const logged = t.mock.method(console, "error", () => {});
  const fail = async () => { throw new Error("unavailable"); };
  const { send, take } = tenant();
  const call = createClient(ada, send, { recall: fail, remember: fail, forget: fail });
  assert.equal((await call(one("I 001"))).data.number, "I 001");
  assert.equal((await call(update("I 001"))).data.revision, 1);
  assert.equal(take().length, 2);
  assert.ok(logged.mock.callCount() >= 2);
});

const lookUpAll = `
  const numbers = ["I 001", "I 002", "I 003", "I 002", "I 404"];
  const found = await Promise.all(numbers.map(number => call({ operation: "GET /tas/api/incidents/number/{number}", path: { number } })));
  return found.map(({ status, data }) => status + " " + (data.number ?? data.message));`;
const lookedUp = ["200 I 001", "200 I 002", "200 I 003", "200 I 002", "404 Not found"];

test("a script's incident lookups reach TOPdesk as one list request, plus one for each incident it lacks", async () => {
  const { send, take } = tenant();
  const call = createClient(ada, send, new ReadCache());
  assert.deepEqual(await execute(lookUpAll, bundleReads(call)), lookedUp);
  assert.deepEqual(take(), ['GET incidents?number=in=("I 001","I 002","I 003","I 404")', "GET incidents/number/I 404"]);
  // Those answers serve later scripts too.
  assert.deepEqual(await execute(lookUpAll, bundleReads(call)), lookedUp);
  assert.deepEqual(take(), ["GET incidents/number/I 404"]);
});

test("lookups still work one by one when TOPdesk refuses the list", async t => {
  t.mock.method(console, "warn", () => {});
  const { send, take } = tenant({ lists: false });
  assert.deepEqual(await execute(lookUpAll, bundleReads(createClient(ada, send, new ReadCache()))), lookedUp);
  assert.equal(take().length, 5);
});

test("a script sends no list request when its answer couldn't be reused", async () => {
  const { send, take } = tenant();
  const call = createClient(ada, async (url, init) => url.pathname.includes("/login/") ? Response.json("session") : send(url, init), new ReadCache());
  await call({ operation: "GET /tas/api/login/person" });
  await execute(lookUpAll, bundleReads(call));
  assert.equal(take().filter(request => request.includes("=in=")).length, 0);
});

test("a script's conditional reads each reach TOPdesk", async () => {
  const { send, take } = tenant();
  const read = { ...one("I 001"), headers: { "If-None-Match": '"1"' } };
  const call = bundleReads(createClient(ada, send, new ReadCache()));
  await Promise.all([call(read), call(read)]);
  assert.equal(take().length, 2);
});

test("a script reads its own writes, even with an earlier read still running", async () => {
  const { send, take } = tenant();
  let slow = true;
  let readStarted;
  const reading = new Promise(resolve => { readStarted = resolve; });
  const call = createClient(ada, async (url, init) => {
    const response = await send(url, init);
    if (init.method === "GET" && slow) {
      slow = false;
      readStarted();
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    return response;
  }, new ReadCache());
  const bundled = bundleReads(call);
  // The write only starts once TOPdesk has answered the read, which is then still on its way back.
  const inOrder = async (args, signal) => {
    if (args.operation.startsWith("PATCH")) await reading;
    return bundled(args, signal);
  };
  assert.deepEqual(await execute(`
    const list = { operation: "GET /tas/api/incidents", query: { fields: "number,revision" } };
    const early = [call(list), call(list)];
    await call({ operation: "PATCH /tas/api/incidents/number/{number}", path: { number: "I 001" }, body: { action: "Fixed" } });
    const late = await call(list);
    return [...await Promise.all(early), late].map(({ data }) => data[0].revision);`, inOrder), [0, 0, 1]);
  assert.deepEqual(take(), ["GET incidents", "PATCH incidents/number/I 001", "GET incidents"]);
});

test("hosted users of a tenant share invalidation but not answers, across separate MCP requests", async t => {
  const { send, take } = tenant();
  const worker = startWorker(t, fakeWorkos({}), (request, url) => send(url, request));
  const mcpUrl = new URL("/mcp", await worker.runtime.ready);
  const connect = async (user, environment = "acme") => {
    const client = new Client({ name: user, version: "1" });
    t.after(() => client.close());
    await client.connect(new StreamableHTTPClientTransport(mcpUrl, { requestInit: { headers: {
      "X-Topdesk-Environment": environment, "X-Topdesk-Username": user, "X-Topdesk-Api-Key": "fixture", "X-Topdesk-Allow-Writes": "true"
    } } }));
    return async (name, args) => {
      const { content, isError } = await client.callTool({ name, arguments: args });
      assert.equal(isError, false, content[0].text);
      return JSON.parse(content[0].text);
    };
  };
  const [first, second, other] = await Promise.all([connect("ada"), connect("bo"), connect("ada", "other")]);
  assert.deepEqual(await first("execute", { code: lookUpAll }), lookedUp);
  assert.equal(take().length, 2);
  assert.ok((await first("get_incident", { number: "I 001" })).headers.age);
  assert.deepEqual(take(), []);
  for (const run of [second, other]) await run("get_incident", { number: "I 001" });
  assert.equal(take().length, 2);
  await second("update_incident", { number: "I 001", body: { action: "Fixed" } });
  assert.equal((await first("get_incident", { number: "I 001" })).data.revision, 1);
  assert.equal((await first("get_incident", { number: "I 002" })).data.revision, 0);
  assert.deepEqual(take(), ["PATCH incidents/number/I 001", "GET incidents/number/I 001"]);
});
