import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { search } from "../src/catalog.js";
import { createClient } from "../src/client.js";
import { execute } from "../src/execute.js";
import { connectionAccess, readScopes, scopeGroups, scopeSetting } from "../src/scopes.js";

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

test("search adds curated examples, FIQL syntax and endpoint field differences without changing schema lookups", () => {
  const { families, fiql, workflowTools } = search({});
  assert.ok(families.includes("incident"));
  assert.deepEqual(Object.keys(fiql.operators), ["==", "!=", "=gt=", "=ge=", "=lt=", "=le=", "=in=", "=out="]);
  assert.match(fiql.logic, /; for AND, , for OR/);
  assert.match(fiql.quoting, /"De Vries"/);
  assert.match(fiql.dates, /ISO 8601/);
  assert.ok(workflowTools.includes("list_incidents"));
  for (const family of ["incident", "change", "assets", "supporting-files", "knowledge-base-after-migration", "knowledge-base-before-migration", "odata"]) {
    const { hints, results } = search({ family, limit: 1 });
    assert.equal(results[0].family, family);
    assert.equal(hints[0].family, family);
    assert.ok(hints[0].quirks.length);
    for (const { operation, family: selected } of hints[0].examples) assert.equal(search({ operation, family: selected ?? family }).family, family);
  }
  assert.deepEqual(search({ query: "zz-no-matching-route" }), { total: 0, results: [] });
  assert.equal(search({ query: "get incidents", limit: 1 }).hints[0].family, "incident");
  const operation = "PATCH /tas/api/incidents/number/{number}";
  const { hints, request } = search({ operation });
  assert.equal(hints.examples[0].operation, operation);
  assert.equal(hints.examples[0].body.completed, true);
  const ref = request.content["*/*"].schema.$ref;
  assert.equal(search({ operation, ref }).hints, undefined);
  assert.match(search({ family: "knowledge-base-after-migration" }).hints[0].quirks.join(), /parent\.name/);
  assert.match(search({ family: "knowledge-base-before-migration" }).hints[0].quirks.join(), /parent\.number/);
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

test("a client is offered only what its connection can use", async t => {
  const connect = async settings => {
    const client = new Client({ name: "fixture", version: "1" });
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: ["src/server.js"], env: { ...env, ...settings }
    }));
    t.after(() => client.close());
    const search = async args => JSON.parse((await client.callTool({ name: "search", arguments: args })).content[0].text);
    return { client, search, tools: (await client.listTools()).tools.map(tool => tool.name).slice(3) };
  };
  const readOnly = await connect({});
  assert.match(readOnly.client.getInstructions(), /read-only/);
  assert.deepEqual(readOnly.tools.filter(name => !/^(list|get|find)_/.test(name)), []);
  const { results, hints } = await readOnly.search({ query: "incidents", limit: 30 });
  for (const { operation } of [...results, ...hints.flatMap(hint => hint.examples)]) assert.match(operation, /^GET /);

  const scoped = await connect({ TOPDESK_SCOPES: "incidents.read incidents.write" });
  assert.match(scoped.client.getInstructions(), /can use incidents\.read, incidents\.write\./);
  assert.deepEqual(scoped.tools, ["list_incidents", "get_incident", "create_incident", "update_incident"]);
  // The general family holds the ticket search and archiving reasons.
  const overview = await scoped.search({});
  assert.deepEqual([overview.families, overview.workflowTools], [["incident", "general"], scoped.tools]);
  assert.equal((await scoped.search({ query: "archive" })).total, 0);
  const refused = await scoped.client.callTool({ name: "call", arguments: { operation: "GET /tas/api/operatorChanges" } });
  assert.match(refused.content[0].text, /scopes don't include it/);
});

test("every scope an admin can tick unlocks something, and an API account's scopes together unlock everything", () => {
  const usable = (mode, ids) => {
    const { allows } = connectionAccess({ TOPDESK_SCOPES: scopeSetting(mode, ids) });
    return search({}, allows).operations;
  };
  for (const [mode, groups] of Object.entries(scopeGroups)) {
    for (const { id } of groups.flatMap(group => group.scopes)) assert.ok(usable(mode, [id]) > 0, mode + " " + id);
  }
  // What needs a personal API token is something an admin turns on.
  assert.deepEqual(readScopes("delegated"), ["incidents.read", "knowledge-items.read", "services.read"]);
  // Only the five sign-in operations stay out of reach.
  const all = scopeGroups.account.flatMap(group => group.scopes.map(scope => scope.id));
  assert.equal(usable("account", all), search({}).operations - 5);
});

test("operations that reach another area's records need that area's scope", () => {
  const search = "GET /tas/api/search";
  const email = "GET /tas/api/emails/id/{id}";
  const reasons = "GET /tas/api/archiving-reasons";
  const filter = "POST /tas/api/assetmgmt/assets/filter";
  for (const [scopes, allowed] of [
    ["other.read", [reasons]],
    ["incidents.read", [search, reasons]],
    ["incidents.read changes.read", [search, email, reasons]],
    ["assets.write", []],
    ["assets.read", [filter]]
  ]) {
    const { allows } = connectionAccess({ TOPDESK_SCOPES: scopes });
    assert.deepEqual([search, email, reasons, filter].filter(operation =>
      allows(operation, operation === filter ? "assets" : "general")), allowed, scopes);
  }
});

test("a refusal by TOPdesk tells the client not to retry", async () => {
  const answer = status => createClient(env, async () => Response.json({}, { status }))({ operation: "GET /tas/api/incidents" });
  assert.match((await answer(403)).note, /lacks the permission.*Don't retry/);
  assert.equal((await answer(500)).note, undefined);
});

test("a call that names another tool is told every operation that tool uses", async () => {
  const call = createClient(env, () => assert.fail("Unexpected HTTP request"));
  const suggested = {};
  for (const name of search({}).workflowTools) {
    const { message } = await call({ operation: name }).catch(error => error);
    assert.ok(message.startsWith(name + " is a separate tool"), message);
    suggested[name] = message.match(/(?<=")[A-Z]+ [^"]+/g);
    for (const operation of suggested[name]) assert.ok(search({ operation }).family);
  }
  assert.deepEqual(suggested.list_incidents, ["GET /tas/api/incidents"]);
  assert.deepEqual(suggested.get_incident, ["GET /tas/api/incidents/number/{number}", "GET /tas/api/incidents/id/{id}"]);
  assert.deepEqual(suggested.get_person, ["GET /tas/api/persons/{id}", "GET /tas/api/operators/id/{id}"]);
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

test("a stdio client discovers typed tools and can combine calls into one small result", async t => {
  const fixture = "globalThis.fetch = async url => Response.json([{id:url.searchParams.get('pageStart'),text:'x'.repeat(5000)}])";
  const client = new Client({ name: "fixture", version: "1" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "data:text/javascript," + encodeURIComponent(fixture), "src/server.js"],
    env: { ...env, TOPDESK_ALLOW_WRITES: "true", TOPDESK_OUTPUT_BYTES: "1024" }
  }));
  t.after(() => client.close());
  // TOPdesk asks for low API traffic, so the server steers clients toward bulk requests.
  assert.match(client.getInstructions(), /bulk.*OData.*GraphQL/s);
  assert.match(client.getInstructions(), /Don't change TOPdesk by clicking or typing in the page/);
  const list = await client.listTools();
  assert.deepEqual(list.tools.map(t => t.name), [
    "search", "call", "execute", "find_knowledge_items", "list_incidents", "get_incident", "create_incident", "update_incident",
    "list_changes", "get_change", "create_change", "list_assets", "get_asset", "list_people", "get_person",
    "list_knowledge_items", "get_knowledge_item"
  ]);
  for (const tool of list.tools) assert.equal(tool.inputSchema.properties.dryRun.type, "boolean");
  assert.ok(JSON.stringify({ ...list, tools: list.tools.slice(0, 3) }).length < 3200);
  for (const tool of list.tools) {
    assert.equal(tool.annotations.readOnlyHint, /^(list_|get_|find_|search$)/.test(tool.name), tool.name);
    assert.equal(tool.inputSchema.additionalProperties, false, tool.name);
  }
  const run = (name, args) => client.callTool({ name, arguments: args });
  const discovery = await run("search", {});
  assert.equal(discovery.isError, false, discovery.content[0].text);
  assert.ok(JSON.parse(discovery.content[0].text).workflowTools.includes("list_people"));
  const family = await run("search", { family: "incident", limit: 3 });
  assert.equal(family.isError, false, family.content[0].text);
  assert.equal(JSON.parse(family.content[0].text).results.length, 3);
  const searchCode = "return await search({family:'incident',limit:3})";
  const executeSearch = await run("execute", { code: searchCode });
  assert.equal(executeSearch.isError, false, executeSearch.content[0].text);
  assert.equal(executeSearch.content[0].text, family.content[0].text);
  const previewSearch = await run("execute", { code: searchCode, dryRun: true });
  assert.equal(previewSearch.isError, false, previewSearch.content[0].text);
  assert.deepEqual(JSON.parse(previewSearch.content[0].text).result, JSON.parse(family.content[0].text));
  const hits = await run("search", { query: "get incidents", limit: 1, dryRun: true });
  const { operation } = JSON.parse(hits.content[0].text).results[0];
  assert.equal(operation, "GET /tas/api/incidents");
  const large = await run("call", { operation });
  assert.equal(large.isError, true);
  assert.match(large.content[0].text, /output budget/);
  const largeList = await run("list_incidents", {});
  assert.equal(largeList.isError, true);
  assert.match(largeList.content[0].text, /HTTP 200.*output budget/);
  const body = { briefDescription: "Preview only" };
  const mainIncident = { number: "I 001" };
  for (const body of [{ status: "partial" }, { status: "firstLine", mainIncident }, { mainIncident }]) {
    const invalid = await run("create_incident", { body, dryRun: true });
    assert.equal(invalid.isError, true);
    assert.match(invalid.content[0].text, /Supply mainIncident for partial incidents only/);
  }
  const partial = await run("create_incident", { body: { status: "partial", mainIncident }, dryRun: true });
  assert.equal(partial.isError, false, partial.content[0].text);
  assert.equal(JSON.parse(partial.content[0].text).preview.operation, "POST /tas/api/incidents");
  const typedPreview = await run("update_incident", { number: "I 001", body, dryRun: true });
  assert.equal(typedPreview.isError, false, typedPreview.content[0].text);
  assert.equal(JSON.parse(typedPreview.content[0].text).preview.path, "/tas/api/incidents/number/I%20001");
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

test("typed tools send documented paths, queries and JSON bodies through the shared TOPdesk client", async t => {
  const fixture = `globalThis.fetch = async (url, init) => Response.json({
    url: url.pathname + url.search, method: init.method, body: init.body ? JSON.parse(init.body) : null
  }, {status: url.pathname.endsWith("/missing") ? 404 : 200})`;
  const client = new Client({ name: "fixture", version: "1" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "data:text/javascript," + encodeURIComponent(fixture), "src/server.js"],
    env: writable
  }));
  t.after(() => client.close());
  const run = (name, args) => client.callTool({ name, arguments: args });
  const incident = { briefDescription: "Printer offline", callerLookup: { email: "caller@example.com" } };
  const update = { completed: true, processingStatus: { name: "Resolved" } };
  const change = { briefDescription: "Replace printer", requester: { identifier: "caller@example.com" }, changeType: "simple" };
  const kb = "/services/knowledge-base-v1/knowledgeItems";
  for (const [name, args, url, method = "GET", body = null] of [
    ["list_incidents", {}, "/tas/api/incidents"],
    ["list_incidents", { pageStart: 3, query: "closed==false", dryRun: true }, "/tas/api/incidents?pageStart=3&query=closed%3D%3Dfalse"],
    ["get_incident", { id: "123" }, "/tas/api/incidents/id/123"],
    ["get_incident", { number: "I 001" }, "/tas/api/incidents/number/I%20001"],
    ["create_incident", { body: incident }, "/tas/api/incidents", "POST", incident],
    ["update_incident", { id: "123", body: update }, "/tas/api/incidents/id/123", "PATCH", update],
    ["update_incident", { number: "I 001", body: update }, "/tas/api/incidents/number/I%20001", "PATCH", update],
    ["list_changes", { pageSize: 2 }, "/tas/api/operatorChanges?pageSize=2"],
    ["get_change", { identifier: "C 001" }, "/tas/api/operatorChanges/C%20001"],
    ["create_change", { body: change }, "/tas/api/operatorChanges", "POST", change],
    ["list_assets", { pageSize: 0, "$filter": "name gt 'CAR0042'" }, "/tas/api/assetmgmt/assets?pageSize=0&%24filter=name+gt+%27CAR0042%27"],
    ["get_asset", { assetId: "123", includeFunctionalities: true }, "/tas/api/assetmgmt/assets/123?includeFunctionalities=true"],
    ["list_people", { pageStart: 1, pageSize: 2 }, "/tas/api/persons?pageStart=1&pageSize=2"],
    ["list_people", { kind: "operator", start: 1, page_size: 2 }, "/tas/api/operators?start=1&page_size=2"],
    ["get_person", { id: "123" }, "/tas/api/persons/123"],
    ["get_person", { kind: "operator", id: "123", fields: "surName" }, "/tas/api/operators/id/123?fields=surName"],
    ["list_knowledge_items", { family: "knowledge-base-before-migration", language: "en", start: 1, page_size: 2 }, kb + "?language=en&start=1&page_size=2"],
    ["get_knowledge_item", { identifier: "KI 001" }, kb + "/KI%20001"]
  ]) {
    const response = await run(name, args);
    assert.equal(response.isError, false, name + ": " + response.content[0].text);
    assert.deepEqual(JSON.parse(response.content[0].text).data, { url, method, body }, name);
  }
  for (const args of [{}, { id: "123", number: "I 001" }, { id: ".." }]) {
    assert.equal((await run("get_incident", args)).isError, true);
  }
  assert.equal((await run("list_people", { kind: "operator", pageSize: 2 })).isError, true);
  assert.equal((await run("create_change", { body: { requester: { id: "123" } } })).isError, true);
  const missing = await run("get_asset", { assetId: "missing" });
  assert.equal(missing.isError, true);
  assert.equal(JSON.parse(missing.content[0].text).status, 404);
});
