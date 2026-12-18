import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { search } from "../src/catalog.js";
import { createClient } from "../src/client.js";
import { execute } from "../src/execute.js";

const env = {
  TOPDESK_URL: "https://example.invalid",
  TOPDESK_USERNAME: "fixture",
  TOPDESK_APPLICATION_PASSWORD: "fixture"
};
const writable = { ...env, TOPDESK_ALLOW_WRITES: "true", TOPDESK_CLIENT_ID: "fixture", TOPDESK_CLIENT_SECRET: "fixture" };

test("every published operation and reporting table is searchable and dispatchable", async () => {
  const routes = new Set();
  const tables = new Set();
  let definitions = 0;
  for (const family of search({}).families) {
    for (let offset = 0; ; offset += 30) {
      const { results, total } = search({ family, offset, limit: 30 });
      for (const { operation } of results) {
        const detail = search({ operation, family });
        if (family !== "odata") {
          routes.add(operation);
          definitions++;
        } else if (detail.fields) tables.add(operation);
        const args = { operation, family, path: {}, query: {}, headers: {} };
        for (const param of detail.parameters ?? []) {
          if (param.in === "path") args.path[param.name] = "sample";
          if (!param.required) continue;
          if (param.in === "header") args.headers[param.name] = "sample";
          if (param.in === "query") args.query[param.name] = "sample";
          if (param.in === "body") args.body = "sample";
          if (param.in === "formData") args.body = { [param.name]: { filename: "f", base64: "YQ==" } };
        }
        if (detail.request?.required) args.body = {};
        const call = createClient(writable, async (url, init) => {
          const request = new Request(url, init);
          assert.equal(url.origin, env.TOPDESK_URL);
          assert.equal(request.redirect, "manual");
          assert.equal(request.method + " " + decodeURIComponent(url.pathname), operation.replace(/\{[^}]+\}/g, "sample"));
          return Response.json({ message: "fixture" }, { status: 403 });
        });
        assert.equal((await call(args)).status, 403);
      }
      if (offset + 30 >= total) break;
    }
  }
  assert.ok(routes.size >= 606);
  assert.ok(definitions >= 631);
  assert.ok(tables.size >= 388);
  assert.ok(tables.has("GET /services/reporting/v2/odata/ActionSequences"));
});

test("search resolves the schema for a write and preserves both Knowledge Base layouts", () => {
  const operation = "POST /tas/api/incidents";
  const { request } = search({ operation });
  const ref = request.content["*/*"].schema.$ref;
  assert.ok(search({ operation, ref }).properties.briefDescription);
  const query = "GET /services/knowledge-base-v1/knowledgeItems";
  assert.equal(search({ query }).results[0].variants.length, 2);
  assert.equal(search({ query: "get person" }).results[0].operation, "GET /tas/api/persons");
  assert.ok(search({ query: "close incident" }).results.some(hit => hit.operation === "PATCH /tas/api/incidents/id/{id}"));
});

test("OData query parameters, conditional headers and opaque download bytes round-trip", async () => {
  const call = createClient(env, async (url, init) => {
    assert.equal(url.pathname, "/services/reporting/v2/odata/Incidents");
    assert.equal(url.searchParams.get("$filter"), "incidentNumber eq 'A + B'");
    assert.equal(init.headers.get("if-none-match"), '"abc"');
    return new Response("{}", { headers: { "content-type": "application/json", etag: '"xyz"' } });
  });
  const result = await call({
    operation: "GET /services/reporting/v2/odata/Incidents",
    query: { $filter: "incidentNumber eq 'A + B'" },
    headers: { "If-None-Match": '"abc"' },
    binary: true
  });
  assert.equal(result.headers.etag, '"xyz"');
  assert.deepEqual(result.data, { base64: "e30=" });
});

test("partial incident lists expose TOPdesk's next page URL", async () => {
  const next = env.TOPDESK_URL + "/tas/api/incidents?pageStart=10";
  const call = createClient(env, async () => Response.json([], {
    status: 206, headers: { "X-Next-Page-URL": next }
  }));
  const result = await call({ operation: "GET /tas/api/incidents" });
  assert.equal(result.headers["x-next-page-url"], next);
});

test("conditional role reads succeed when the cached version is current", async () => {
  const call = createClient(env, async () => new Response(null, { status: 304 }));
  const result = await call({ operation: "GET /services/permissions/roles", headers: { "If-None-Match": '"v1"' } });
  assert.equal(result.ok, true);
  assert.equal(result.status, 304);
  assert.equal(result.data, null);
});

test("only configured operations, headers and write permissions reach the tenant", async () => {
  const call = createClient(env, () => assert.fail("Unexpected HTTP request"));
  const operation = "GET /tas/api/incidents/id/{id}";
  await assert.rejects(call({ operation: "GET https://elsewhere.invalid/" }), /Unknown operation/);
  await assert.rejects(call({ operation, path: { id: ".." } }), /traversal/);
  await assert.rejects(call({ operation, headers: { authorization: "other" }, path: { id: "x" } }), /Unsupported header/);
  await assert.rejects(call({ operation: "GET /tas/api/logout" }), /Read-only/);
  await assert.rejects(execute('return await call({operation:"POST /tas/api/incidents",body:{}})', call), /Read-only/);
});

test("dry runs validate writes and preview session changes without sending credentials or requests", async () => {
  const operation = "PATCH /tas/api/incidents/id/{id}";
  const update = { operation, dryRun: true, path: { id: "A B" }, body: { briefDescription: "example" } };
  for (const config of [env, writable, {}]) {
    const call = createClient(config, () => assert.fail("Unexpected HTTP request"));
    const result = await call(update);
    assert.equal(result.dryRun, true);
    assert.equal(result.status, null);
    assert.equal(result.preview.path, "/tas/api/incidents/id/A%20B");
    assert.deepEqual(result.preview.fields, ["briefDescription"]);
    assert.deepEqual(result.preview.responses, search({ operation }).responses);
    await assert.rejects(call({ ...update, path: {} }), /Missing path/);
    await assert.rejects(call({ ...update, headers: { Authorization: "bad" } }), /Unsupported header/);
    for (const action of ["GET /tas/api/logout", "POST /oauth/token"]) {
      const response = await call({ operation: action, dryRun: true, body: { code: "private-value" } });
      assert.equal(response.preview.operation, action);
      assert.doesNotMatch(JSON.stringify(response), /private-value|fixture/);
    }
  }
});

test("dry runs distinguish asset grid rows without echoing private query values", async () => {
  const call = createClient({}, () => assert.fail("Unexpected HTTP request"));
  for (const assetId of ["one", "two"]) {
    const result = await call({
      operation: "POST /tas/api/assetmgmt/assets/deleteGridFieldAsset",
      dryRun: true, query: { assetId, hostAssetId: "host", token: "private" }, body: {}
    });
    assert.deepEqual(result.preview.query, { assetId, hostAssetId: "host" });
  }
});

test("a dry run permits real reads and a subsequent live write still requires opt-in", async () => {
  const sent = [];
  const send = async (url, init) => {
    sent.push(init.method);
    return Response.json({ number: "I-42" });
  };
  const call = createClient(writable, send);
  const read = await call({ operation: "GET /tas/api/incidents/id/{id}", path: { id: "42" }, dryRun: true });
  assert.equal(read.data.number, "I-42");
  const update = { operation: "POST /tas/api/incidents", body: {}, dryRun: false };
  await assert.rejects(createClient(env, send)(update), /Read-only/);
  await call(update);
  assert.deepEqual(sent, ["GET", "POST"]);
});

test("uploads, GraphQL text, JSON Patch and downloads preserve their wire formats", async () => {
  const call = createClient(writable, async (url, init) => {
    const request = new Request(url, init);
    if (url.pathname.endsWith("attachments")) {
      const form = await request.formData();
      assert.equal(form.get("file").name, "photo.bin");
      assert.equal(await form.get("file").text(), "abc");
      assert.equal(form.get("invisibleForCaller"), "false");
    } else if (url.pathname.endsWith("public")) {
      assert.equal(request.headers.get("content-type"), "text/plain");
      assert.equal(await request.text(), "{ languages { id } }");
    } else {
      assert.equal(request.headers.get("content-type"), "application/json-patch+json");
      assert.deepEqual(await request.json(), []);
    }
    return new Response(Uint8Array.of(0, 255), { headers: { "Content-Type": "application/octet-stream" } });
  });
  const result = await call({
    operation: "POST /tas/api/incidents/id/{incidentId}/attachments", path: { incidentId: "123" },
    body: { file: { filename: "photo.bin", base64: "YWJj" }, invisibleForCaller: false }
  });
  assert.equal(result.data.base64, "AP8=");
  await call({ operation: "POST /tas/api/knowledgeBase/public", body: "{ languages { id } }" });
  await call({ operation: "PATCH /tas/api/operatorChanges/{identifier}", path: { identifier: "123" }, body: [] });
});

test("operator and API account tokens work in direct calls and code mode", async () => {
  for (const username of ["operator", "svc-mcp"]) {
    const call = createClient({
      TOPDESK_URL: env.TOPDESK_URL, TOPDESK_USERNAME: username, TOPDESK_API_KEY: "example-token"
    }, async (url, init) => {
      assert.equal(init.headers.get("authorization"), "Basic " + Buffer.from(username + ":example-token").toString("base64"));
      return Response.json({ message: "ok" });
    });
    const operation = "GET /tas/api/version";
    assert.deepEqual((await call({ operation })).data, { message: "ok" });
    assert.deepEqual(await execute('return (await call({operation:"GET /tas/api/version"})).data', call), { message: "ok" });
  }
});

test("initial OAuth consent needs no existing user token and keeps the callback private", async () => {
  const call = createClient({ TOPDESK_URL: env.TOPDESK_URL, TOPDESK_ALLOW_WRITES: "true" }, async (url, init) => {
    assert.equal(init.headers.has("authorization"), false);
    return Response.redirect("https://client.invalid/callback?code=fixture", 302);
  });
  const query = { response_type: "code", client_id: "fixture", redirect_uri: "https://client.invalid/callback" };
  const result = await call({ operation: "GET /services/oauth/authorize", query });
  assert.equal(result.ok, true);
  assert.deepEqual(result.headers, {});
  assert.equal(result.data.browserUrl, env.TOPDESK_URL + "/services/oauth/authorize?" + new URLSearchParams(query));
});

test("OAuth redirects distinguish browser consent from a rejected request", async () => {
  const query = { response_type: "code", client_id: "fixture", redirect_uri: "https://client.invalid/callback" };
  for (const [location, ok] of [
    ["/services/oauth/consent", true],
    ["/services/oauth/error", false],
    [query.redirect_uri + "?error=access_denied&state=private", false]
  ]) {
    const call = createClient(writable, async () => new Response(null, { status: 302, headers: { location } }));
    const result = await call({ operation: "GET /services/oauth/authorize", query });
    assert.equal(result.ok, ok, location);
    assert.deepEqual(result.headers, {});
    if (!ok) assert.equal(result.data, null);
  }
});

const application = {
  TOPDESK_URL: env.TOPDESK_URL, TOPDESK_CLIENT_ID: "example", TOPDESK_CLIENT_SECRET: "example-secret"
};

test("read-only OAuth shares the application token across calls and renews at expiry", async t => {
  const now = t.mock.method(Date, "now", () => 100000);
  let issued = 0;
  const call = createClient(application, async (url, init) => {
    if (url.pathname === "/oauth/token") {
      assert.equal(init.method, "POST");
      assert.equal(init.headers.has("authorization"), false);
      assert.equal(init.body.get("grant_type"), "client_credentials");
      assert.equal(init.body.get("client_secret"), "example-secret");
      return Response.json({ access_token: "token-" + ++issued, expires_in: 60 });
    }
    assert.equal(init.headers.get("authorization"), "Bearer token-" + issued);
    return Response.json({ version: "sample" });
  });
  const read = { operation: "GET /tas/api/version" };
  await assert.rejects(call({ operation: "POST /tas/api/incidents", body: {} }), /Read-only/);
  assert.equal(issued, 0);
  await Promise.all([call(read), call(read)]);
  assert.deepEqual(await execute('return (await call({operation:"GET /tas/api/version"})).data', call), { version: "sample" });
  assert.equal(issued, 1);
  now.mock.mockImplementation(() => 161000);
  await call(read);
  assert.equal(issued, 2);
});

test("failed client credentials stop the request and a later call can recover", async () => {
  let attempts = 0;
  const call = createClient(application, async url => {
    if (url.pathname !== "/oauth/token") return Response.json({ version: "sample" });
    if (++attempts === 1) return Response.json({ error: "private" }, { status: 401 });
    return Response.json({ access_token: "issued", expires_in: 60 });
  });
  const read = { operation: "GET /tas/api/version" };
  await assert.rejects(call(read), { message: "TOPdesk OAuth token request failed (HTTP 401)" });
  assert.deepEqual((await call(read)).data, { version: "sample" });
});

test("OAuth credentials stay on the server across calls", async () => {
  const call = createClient(writable, async (url, init) => {
    if (url.pathname === "/oauth/token") {
      assert.equal(init.headers.has("authorization"), false);
      assert.equal(init.body.get("client_id"), "fixture");
      if (init.body.get("grant_type") === "refresh_token") assert.equal(init.body.get("refresh_token"), "refresh");
      return Response.json({ access_token: "issued", refresh_token: "refresh", expires_in: 90 });
    }
    assert.equal(init.headers.get("authorization"), "Bearer issued");
    return new Response(null, { status: 204 });
  });
  const response = await call({ operation: "POST /oauth/token", body: { grant_type: "client_credentials" } });
  assert.deepEqual(response.data, { authenticated: true, expiresIn: 90 });
  await call({ operation: "POST /oauth/token", body: { grant_type: "refresh_token" } });
  assert.equal((await call({ operation: "GET /tas/api/version" })).data, null);
});

test("code mode isolates globals, limits work and stops runaway code", async () => {
  assert.deepEqual(await execute("return [typeof process,typeof fetch,typeof require]"), Array(3).fill("undefined"));
  await assert.rejects(execute("while (true) {}"), /interrupted/);
  await assert.rejects(execute("for(let i=0;i<21;i++) await search()"), /20 calls/);
  await assert.rejects(execute("return await new Promise(()=>{})"), /unresolved/);
});

test("a stdio client sees three tools and can combine calls into one small result", async t => {
  const fixture = "globalThis.fetch = async url => Response.json([{id:url.searchParams.get('pageStart'),text:'x'.repeat(5000)}])";
  const client = new Client({ name: "fixture", version: "1" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "data:text/javascript," + encodeURIComponent(fixture), "src/server.js"],
    env: { ...env, TOPDESK_OUTPUT_BYTES: "2048" }
  }));
  t.after(() => client.close());
  const list = await client.listTools();
  assert.deepEqual(list.tools.map(t => t.name), ["search", "call", "execute"]);
  for (const tool of list.tools) assert.equal(tool.inputSchema.properties.dryRun.type, "boolean");
  assert.ok(JSON.stringify(list).length < 3200);
  const run = (name, args) => client.callTool({ name, arguments: args });
  const hits = await run("search", { query: "get incidents", limit: 1, dryRun: true });
  const { operation } = JSON.parse(hits.content[0].text).results[0];
  assert.equal(operation, "GET /tas/api/incidents");
  const large = await run("call", { operation });
  assert.equal(large.isError, true);
  assert.match(large.content[0].text, /output budget/);
  const result = await run("execute", { code: [
    "const {results} = await search({query:'get incidents',limit:1});",
    "return Promise.all([0,1].map(async pageStart => {",
    "  const response = await call({operation:results[0].operation,query:{pageStart}});",
    "  return response.data[0].id;",
    "}));"
  ].join("\n") });
  assert.deepEqual(JSON.parse(result.content[0].text), ["0", "1"]);
  const preview = await run("call", { operation: "POST /tas/api/incidents", body: {}, dryRun: true });
  assert.equal(preview.isError, false);
  assert.equal(JSON.parse(preview.content[0].text).preview.operation, "POST /tas/api/incidents");
  const script = await run("execute", { dryRun: true, code: [
    "const page = await call({operation:'GET /tas/api/incidents', query:{pageStart:5}});",
    "await call({operation:'POST /tas/api/incidents',body:{},dryRun:false});",
    "return page.data[0].id;"
  ].join("\n") });
  assert.equal(script.isError, false);
  const report = JSON.parse(script.content[0].text);
  assert.equal(report.result, "5");
  assert.equal(report.previews[0].operation, "POST /tas/api/incidents");
});
