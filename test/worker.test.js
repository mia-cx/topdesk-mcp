import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { Miniflare, Response } from "miniflare";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

test("the hosted MCP scopes credentials to one request and previews writes inside isolated scripts", async t => {
  const sent = [];
  let finishWrite;
  const write = new Promise(resolve => { finishWrite = resolve; });
  const config = JSON.parse(readFileSync("wrangler.jsonc"));
  const modules = { "worker.js": { type: "esm", contents: readFileSync(".scratch/dist/worker.js", "utf8") } };
  for (const file of readdirSync(".scratch/dist")) {
    if (file.endsWith(".gz")) modules[file] = { type: "data", contents: readFileSync(".scratch/dist/" + file) };
  }
  const runtime = new Miniflare({
    workers: [{
      config: {
        name: config.name,
        compatibilityDate: config.compatibility_date,
        compatibilityFlags: config.compatibility_flags,
        manifest: { mainModule: "worker.js", modules },
        env: { LOADER: { type: "worker-loader" } }
      },
      dev: {
        outboundService: {
          type: "fetcher",
          async handler(request) {
            sent.push([request.method, request.url, request.headers.get("authorization")]);
            if (request.method === "POST") await write;
            return Response.json([{ number: "I-42" }]);
          }
        }
      }
    }]
  });
  t.after(() => runtime.dispose());
  const url = new URL("/mcp", await runtime.ready);
  await t.test("anonymous probes and tool discovery succeed without exposing tools", async t => {
    for (const method of ["GET", "HEAD", "POST"]) {
      assert.equal((await fetch(url, { method })).status, 204, method);
    }
    assert.equal((await fetch(url, { headers: { Origin: "https://other.invalid" } })).status, 403);
    const anonymous = new Client({ name: "anonymous", version: "1" });
    await anonymous.connect(new StreamableHTTPClientTransport(url));
    t.after(() => anonymous.close());
    assert.deepEqual((await anonymous.listTools()).tools, []);
    const blocked = await anonymous.callTool({ name: "search", arguments: {} });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /not found/);
    assert.deepEqual(sent, []);
  });

  const headers = {
    "X-Topdesk-Environment": "fixture",
    "X-Topdesk-Username": "user",
    "X-Topdesk-Api-Key": "example",
    "X-Topdesk-Allow-Writes": "true"
  };
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), [
    "search", "call", "execute", "find_knowledge_items", "list_incidents", "get_incident", "create_incident", "update_incident",
    "list_changes", "get_change", "create_change", "list_assets", "get_asset", "list_people", "get_person",
    "list_knowledge_items", "get_knowledge_item"
  ]);
  const preview = await client.callTool({ name: "create_incident", arguments: {
    dryRun: true, body: { briefDescription: "Do not send" }
  } });
  assert.equal(preview.isError, false, preview.content[0].text);
  assert.equal(JSON.parse(preview.content[0].text).preview.operation, "POST /tas/api/incidents");
  assert.deepEqual(sent, []);
  const codeSearch = await client.callTool({ name: "execute", arguments: {
    code: "return (await search({family:'incident',limit:1})).hints[0].family"
  } });
  assert.equal(codeSearch.isError, false, codeSearch.content[0].text);
  assert.equal(JSON.parse(codeSearch.content[0].text), "incident");
  const response = await client.callTool({ name: "execute", arguments: {
    dryRun: true,
    code: `
      const operation = "GET /tas/api/incidents";
      await search({operation});
      const page = await call({operation});
      await call({operation: "POST /tas/api/incidents", body: {}, dryRun: false});
      return page.data[0].number;
    `
  } });
  assert.equal(response.isError, false, response.content[0].text);
  const report = JSON.parse(response.content[0].text);
  assert.equal(report.result, "I-42");
  assert.equal(report.previews[0].operation, "POST /tas/api/incidents");
  const other = new Client({ name: "other", version: "1" });
  await other.connect(new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { "X-Topdesk-Environment": "other" } }
  }));
  t.after(() => other.close());
  assert.deepEqual((await other.listTools()).tools, []);
  const missing = await other.callTool({ name: "call", arguments: { operation: "GET /tas/api/incidents" } });
  assert.equal(missing.isError, true);
  const blocked = await client.callTool({ name: "execute", arguments: { code: "await fetch('https://example.invalid');" } });
  assert.equal(blocked.isError, true);
  assert.deepEqual(sent, [["GET", "https://fixture.topdesk.net/tas/api/incidents",
    "Basic " + Buffer.from("user:example").toString("base64")]]);
  const incident = await client.callTool({ name: "get_incident", arguments: { number: "I-42" } });
  assert.equal(incident.isError, false, incident.content[0].text);
  assert.deepEqual(JSON.parse(incident.content[0].text).data, [{ number: "I-42" }]);
  assert.deepEqual(sent.at(-1), ["GET", "https://fixture.topdesk.net/tas/api/incidents/number/I-42",
    "Basic " + Buffer.from("user:example").toString("base64")]);
  try {
    const unfinished = await client.callTool({ name: "execute", arguments: {
      code: "call({operation:'POST /tas/api/incidents', body:{}}); return 'done';"
    } });
    assert.equal(unfinished.isError, true);
    assert.match(unfinished.content[0].text, /Await all calls/);
  } finally {
    finishWrite();
  }
});
