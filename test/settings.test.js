import assert from "node:assert/strict";
import test from "node:test";
import { Response } from "miniflare";
import { lookup, operations, requestFields } from "../src/catalog.js";
import { RecordTurns } from "../src/record-turns.js";
import { isRead, sessions } from "../src/scopes.js";
import { customSettings, settingTypes } from "../src/settings.js";
import { organisation } from "./organisation-fixture.js";
import { origin } from "./worker-fixture.js";

const areas = ["incidents", "changes", "operational-activities", "assets", "reservations", "visitors", "supporting-files"];
const everything = [...areas.flatMap(area => [area + ".read", area + ".write"]), "incidents.archive"];
const incidentId = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
const mail = {
  name: "suppressMail", description: "True means the caller gets no e-mail about this change.", type: "incident",
  kind: "boolean", tab: 2, number: 1, behaviour: "change", choose: "no"
};
/** Waits for what goes on after the client has its answer. */
async function until(condition) {
  for (const end = Date.now() + 5000; !await condition();) {
    assert.ok(Date.now() < end, "It didn't happen within 5 seconds");
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}
const visible = html => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

/**
 * A TOPdesk that stores what it gets. It mails the caller when an incident gets another status, unless the
 * first checkbox on the second tab is on at that moment. `sent` lists its requests, `records` holds what's
 * stored by ID or number, and `on.answer(request)`, when set, can answer in its place.
 */
function fakeTopdesk() {
  const incident = { id: incidentId, number: "I 2612 001", processingStatus: { name: "New" }, optionalFields1: { text1: null }, optionalFields2: { boolean1: false, text2: "blue" } };
  const records = new Map([[incidentId, incident], [incident.number, incident]]);
  const sent = [];
  const mails = [];
  const on = { answer: null };
  const merge = (record, change) => {
    for (const [key, value] of Object.entries(change)) {
      record[key] = value && typeof value === "object" && !Array.isArray(value) ? { ...record[key], ...value } : value;
    }
  };
  async function handle(request, url) {
    if (url.pathname === "/oauth/token") {
      const code = new URLSearchParams(await request.text()).get("code");
      return Response.json({ access_token: code ? "member" : "app-token", token_type: "Bearer", expires_in: 3600, scope: code ? "incidents.read" : "" });
    }
    const { method } = request;
    const path = decodeURIComponent(url.pathname).replace("/tas/api/", "");
    const body = method === "GET" || path.endsWith("/attachments") ? undefined : await request.json();
    const line = { method, path, ...(body && { body }), authorization: request.headers.get("authorization") };
    sent.push(line);
    const answer = await on.answer?.(line);
    if (answer) return answer;
    const id = path.split("/").at(-1);
    let record = records.get(id);
    if (method === "GET") return record ? Response.json(path.startsWith("assetmgmt") ? { data: record } : record) : Response.json([]);
    if (!record) {
      record = { id: "00000000-0000-4000-8000-00000000000" + records.size, number: "N " + records.size };
      records.set(record.id, record);
    }
    if (Array.isArray(body)) {
      for (const { op, path, value } of body) {
        const [tab, field] = path.slice(1).split("/");
        merge(record, { [tab]: field ? { [field]: op === "remove" ? null : value } : value });
      }
      return new Response(null, { status: 204 });
    }
    if (body.processingStatus && !record.optionalFields2?.boolean1) mails.push(record.number);
    merge(record, body);
    return Response.json(path.startsWith("assetmgmt") ? { data: { ...record, unid: record.id } } : record);
  }
  return { incident, records, sent, mails, on, handle };
}

/** An organisation with one environment that can use everything, and `settings` that Ada added to it. */
async function fixture(t, settings = [mail]) {
  const topdesk = fakeTopdesk();
  const setup = await organisation(t, topdesk.handle);
  const { ada, bo, org, post, page, request, addEnvironment, rpc, use, connectTopdesk, approval, exchange } = setup;
  const environment = await addEnvironment({ mode: "account", everyone: "on", scopes: everything });
  const headers = { "X-Topdesk-Connection-Token": environment.token };
  const save = (fields, id = "new", session = ada) => post(environment.tenantPath + "/settings/" + id + "?/save", session, fields);
  for (const setting of settings) assert.equal((await save(setting)).status, 303);
  const settingIds = async () => Array.from((await page(environment.tenantPath, ada)).html.matchAll(/settings\/(set_\w+)/g), match => match[1]);
  /** What a client is told, with these headers: its tools by name and the server's instructions. */
  const told = async (from = headers) => {
    const ask = async (method, params) => (await (await rpc(from, method, params)).json()).result;
    const { tools } = await ask("tools/list");
    const { instructions } = await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Test", version: "1" } });
    return { tools: Object.fromEntries(tools.map(tool => [tool.name, tool])), instructions };
  };
  /** Runs a tool and returns its JSON, or its text after "Error: " when that isn't JSON. */
  const run = async (name, args, from = headers) => {
    topdesk.sent.length = 0;
    const { content: [{ text }], isError } = await use(from, name, args);
    return isError && !text.startsWith("{") ? "Error: " + text : JSON.parse(text);
  };
  /** The requests since the last `run`, without the credentials. */
  const requests = () => topdesk.sent.map(({ method, path, body }) => body ? [method, path, body] : [method, path]);
  /** The headers of a client that Bo connected as themselves, and that can also act as the integration "Robot". */
  const asMember = async () => {
    await post(org + "/environments/new?/save&environment=acme.topdesk.net", ada, {
      url: "https://acme.topdesk.net", mode: "delegated", id: "app", secret: "secret", scopes: "incidents.read", everyone: "on"
    });
    await addEnvironment({ name: "Robot", everyone: "on", scopes: ["tasks.read", "tasks.write"] });
    const { html: before } = await approval(bo);
    const envId = before.match(/env_[a-f0-9]{24}/)[0];
    await connectTopdesk(bo, { envId }, "code");
    const screen = await approval(bo);
    const also = Array.from(screen.html.matchAll(/name="also" value="([^"]+)"/g), match => match[1]);
    const approved = await request("/oauth/authorize", {
      method: "POST", headers: { Accept: "text/html", Origin: origin, Cookie: screen.cookies },
      body: new URLSearchParams([["nonce", screen.nonce], ["environment", screen.choices.find(choice => choice.includes(envId))], ...also.map(key => ["also", key])])
    });
    return { Authorization: "Bearer " + (await exchange(approved, screen)).access_token };
  };
  return { ...setup, ...topdesk, environment, headers, asMember, save, settingIds, told, run, requests };
}

const byId = "incidents/id/" + incidentId;
const update = "PATCH /tas/api/incidents/id/{id}";
const done = { processingStatus: { name: "Done" } };
const checkbox = boolean1 => ({ optionalFields2: { boolean1 } });

test("an agent changes an incident without an e-mail, through any tool, and the record gets its own value back", async t => {
  const { run, requests, mails, incident } = await fixture(t);
  const inOrder = [["GET", byId], ["PATCH", byId, checkbox(true)], ["PATCH", byId, done], ["PATCH", byId, checkbox(false)]];
  const change = { operation: update, path: { id: incidentId }, body: done, settings: { suppressMail: true } };
  for (const [tool, args] of [
    ["update_incident", { id: incidentId, body: done, settings: { suppressMail: true } }],
    ["call", change],
    ["execute", { code: "return call(" + JSON.stringify(change) + ")" }]
  ]) {
    assert.equal((await run(tool, args)).status, 200);
    assert.deepEqual(requests(), inOrder);
    assert.equal(incident.optionalFields2.boolean1, false);
  }
  assert.deepEqual(mails, []);

  // Without the setting, or with the value that the field has, it's one change like any other.
  await run("update_incident", { id: incidentId, body: done });
  assert.deepEqual(requests(), [["PATCH", byId, done]]);
  await run("update_incident", { id: incidentId, body: done, settings: { suppressMail: false } });
  assert.deepEqual(requests(), [["GET", byId], ["PATCH", byId, done]]);
  assert.equal(mails.length, 2);
});

test("a field that has the value already stays that way, also when the client read the record just before", async t => {
  const { run, requests, incident } = await fixture(t);
  assert.equal((await run("get_incident", { id: incidentId })).data.optionalFields2.boolean1, false);
  // Somebody ticks it in TOPdesk itself, which the cached answer doesn't show.
  incident.optionalFields2.boolean1 = true;
  await run("update_incident", { id: incidentId, body: done, settings: { suppressMail: true } });
  assert.deepEqual(requests(), [["GET", byId], ["PATCH", byId, done]]);
  assert.equal(incident.optionalFields2.boolean1, true);
});

test("when a step fails, the agent hears what did and didn't happen", async t => {
  const { run, requests, incident, on, page, org, ada } = await fixture(t);
  const refuse = when => {
    on.answer = ({ body }) => body && when(body) ? Response.json({ message: "No" }, { status: 400 }) : null;
  };
  const change = () => run("update_incident", { id: incidentId, body: done, settings: { suppressMail: true } });

  refuse(body => body.optionalFields2?.boolean1 === true);
  const unset = await change();
  assert.deepEqual(requests(), [["GET", byId], ["PATCH", byId, checkbox(true)]]);
  assert.match(unset.note, /The change wasn't sent, because suppressMail couldn't be set first/);

  refuse(body => body.processingStatus);
  const refused = await change();
  assert.deepEqual([refused.ok, refused.status, refused.data], [false, 400, { message: "No" }]);
  assert.equal(incident.optionalFields2.boolean1, false);
  assert.equal(requests().length, 4);

  refuse(body => body.optionalFields2?.boolean1 === false);
  const stuck = await change();
  assert.deepEqual([stuck.ok, stuck.status], [true, 200]);
  assert.match(stuck.note, /The change itself succeeded, so don't repeat it\. suppressMail couldn't be put back, so it's still set on this record\. TOPdesk answered HTTP 400/);
  const [, latest] = visible((await page(org + "/log", ada)).html).split("Result");
  assert.match(latest, /^ .*?processingStatus; settings: suppressMail .*?Not fully done/);

  // Without a value to put back, nothing starts.
  incident.optionalFields2.boolean1 = false;
  on.answer = ({ method }) => method === "GET" ? Response.json({}, { status: 403 }) : null;
  assert.match((await change()).note, /^Nothing was changed, because the current value of suppressMail couldn't be read/);
  assert.deepEqual(requests(), [["GET", byId]]);
});

test("a record gets its own value back when the script stops halfway", async t => {
  const { run, requests, incident, on, page, org, ada } = await fixture(t);
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  on.answer = async ({ path, body }) => {
    if (body?.processingStatus) {
      started.resolve();
      await release.promise;
    }
    if (path === "operatorChanges") await started.promise;
  };
  const stopped = await run("execute", { code: `
    call({ operation: "${update}", path: { id: "${incidentId}" }, body: { processingStatus: { name: "Done" } }, settings: { suppressMail: true } }).catch(() => {});
    await call({ operation: "GET /tas/api/operatorChanges" });
    throw new Error("Stopped");` });
  assert.equal(stopped, "Error: Stopped");
  assert.equal(incident.optionalFields2.boolean1, true);
  release.resolve();
  await until(() => requests().length === 5);
  assert.deepEqual(requests().at(-1), ["PATCH", byId, checkbox(false)]);
  await until(async () => /settings: suppressMail .*?Done/.test(visible((await page(org + "/log", ada)).html)));
});

test("changes to one record at the same time wait for each other, by ID or by number", async t => {
  const { run, sent, incident, mails } = await fixture(t);
  await run("execute", { code: `
    const change = (key, value, status) => call({ operation: "PATCH /tas/api/incidents/" + key + "/{" + key + "}", path: { [key]: value },
      body: { processingStatus: { name: status } }, settings: { suppressMail: true } });
    await Promise.all([change("id", "${incidentId}", "One"), change("number", "I 2612 001", "Two"), change("id", "${incidentId}", "Three")]);` });
  const steps = sent.map(({ body }) => body ? body.processingStatus?.name ?? body.optionalFields2.boolean1 : "read");
  assert.deepEqual(steps, ["read", true, "One", false, "read", true, "Two", false, "read", true, "Three", false]);
  assert.equal(incident.optionalFields2.boolean1, false);
  assert.deepEqual(mails, []);
});

test("changes in separate requests also wait for each other", async t => {
  const { use, headers, sent, on, incident, mails } = await fixture(t);
  const change = (status, suppressMail) => use(headers, "update_incident",
    { id: incidentId, body: { processingStatus: { name: status } }, settings: { suppressMail } });
  const release = Promise.withResolvers();
  on.answer = async ({ body }) => { if (body?.processingStatus?.name === "One") await release.promise; };
  const both = [change("One", true)];
  await until(() => sent.some(({ body }) => body?.processingStatus));
  both.push(change("Two", false));
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(sent.filter(({ method }) => method === "GET").length, 1);
  release.resolve();
  await Promise.all(both);
  const steps = sent.map(({ body }) => body ? body.processingStatus?.name ?? body.optionalFields2.boolean1 : "read");
  assert.deepEqual(steps, ["read", true, "One", false, "read", "Two"]);
  assert.equal(incident.optionalFields2.boolean1, false);
  assert.equal(mails.length, 1);
});

test("a turn that never ended doesn't last", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const turns = new RecordTurns();
  await turns.takeTurn([{ type: "incident", value: "I 1" }]);
  await turns.takeTurn([{ type: "incident", value: "I 2" }]);
  let taken = false;
  const next = turns.takeTurn([{ type: "incident", value: "i1" }]).then(() => { taken = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(taken, false);
  t.mock.timers.tick(90_000);
  await next;
});

test("agents have to choose where an admin says so, whichever tool they use", async t => {
  const { run, told, requests } = await fixture(t, [
    { ...mail, choose: "fields", fields: "processingStatus, closed" },
    { ...mail, type: "change", name: "reason", description: "Why.", kind: "text", choose: "always" }
  ]);
  const change = { operation: update, path: { id: incidentId }, body: done };
  for (const [tool, args] of [
    ["update_incident", { id: incidentId, body: done }],
    ["update_incident", { id: incidentId, body: { closed: false } }],
    ["call", change],
    ["call", { ...change, dryRun: true }],
    // The field itself in the body isn't a choice.
    ["call", { ...change, body: { ...done, ...checkbox(true) } }],
    ["execute", { code: "return call(" + JSON.stringify(change) + ")" }]
  ]) {
    assert.match(await run(tool, args), /Choose a value in settings first for suppressMail \(true or false\): "True means the caller gets no e-mail about this change\."/);
    assert.deepEqual(requests(), []);
  }
  await run("update_incident", { id: incidentId, body: { action: "Called back" } });
  assert.equal(requests().length, 1);

  for (const [settings, message] of [
    [{ surpressMail: true }, /There's no setting "surpressMail" .* The settings here are: suppressMail \(true or false\)/],
    [{ suppressMail: "yes" }, /suppressMail has to be true or false/]
  ]) {
    assert.match(await run("update_incident", { id: incidentId, body: done, settings }), message);
    assert.deepEqual(requests(), []);
  }
  assert.match(await run("call", { ...change, body: checkbox(true), settings: { suppressMail: true } }), /The body already has the field/);
  assert.match(await run("call", { operation: "POST /tas/api/incidents/id/{incidentId}/attachments", path: { incidentId }, settings: { suppressMail: true } }), /has no settings/);

  const { tools: { create_change: { inputSchema } } } = await told();
  assert.deepEqual([inputSchema.required, inputSchema.properties.settings.required], [["body", "settings"], ["reason"]]);
  assert.match(await run("create_change", { body: { requester: { id: "1" }, briefDescription: "New", changeType: "simple" } }), /Choose a value in settings first for reason/);
});

test("a value to keep goes along in the change itself, and one for the moment is taken off a new record", async t => {
  const { run, requests, records } = await fixture(t, [
    mail,
    { ...mail, name: "colour", description: "The label.", kind: "searchlist", number: 3, behaviour: "keep" }
  ]);
  const settings = { suppressMail: true, colour: { name: "Red" } };
  await run("update_incident", { number: "I 2612 001", body: done, settings: { colour: settings.colour } });
  assert.deepEqual(requests(), [["PATCH", "incidents/number/I 2612 001", { ...done, optionalFields2: { searchlist3: { name: "Red" } } }]]);
  const { data: { id } } = await run("create_incident", { body: { briefDescription: "Printer" }, settings });
  assert.deepEqual(requests(), [
    ["POST", "incidents", { briefDescription: "Printer", optionalFields2: { boolean1: true, searchlist3: { name: "Red" } } }],
    ["PATCH", "incidents/id/" + id, checkbox(false)]
  ]);
  assert.deepEqual(records.get(id).optionalFields2, { boolean1: false, searchlist3: { name: "Red" } });
});

test("every kind of record can be changed with a setting, in the way TOPdesk takes it", async t => {
  const id = "11111111-1111-4111-8111-111111111111";
  const types = [
    ["changeActivity", "operatorChangeActivities/", "identifier"], ["operationalActivity", "operationalActivities/", "identifier"],
    ["reservation", "reservations/", "identifier"], ["visitor", "visitors/", "identifier"], ["person", "persons/", "id"],
    ["personGroup", "persongroups/", "id"], ["operator", "operators/id/", "id"], ["operatorGroup", "operatorgroups/id/", "id"],
    ["branch", "branches/id/", "id"], ["location", "locations/id/", "id"]
  ];
  const text = { ...mail, name: "note", description: "A note.", kind: "text", number: 2 };
  const { run, requests, records } = await fixture(t, [
    ...types.map(([type]) => ({ ...text, type })),
    { ...text, type: "change", name: "reason", kind: "searchlist" },
    { ...text, type: "asset", name: "weight", kind: "number", field: "weight-in-kg" }
  ]);
  for (const [type, path, param] of types) {
    const tab = type === "visitor" ? "optionalFieldsTab2" : "optionalFields2";
    const patch = type === "changeActivity";
    const [main, on, off] = patch
      ? [[{ op: "replace", path: "/briefDescription", value: "x" }], ...["new", "old"].map(value => [{ op: "replace", path: "/optionalFields2/text2", value }])]
      : [{ name: "x" }, ...["new", "old"].map(text2 => ({ [tab]: { text2 } }))];
    records.set(id, { id, [tab]: { text2: "old" } });
    await run("call", { operation: "PATCH /tas/api/" + path + "{" + param + "}", path: { [param]: id }, body: main, settings: { note: "new" } });
    assert.deepEqual(requests(), [["GET", path + id], ["PATCH", path + id, on], ["PATCH", path + id, main], ["PATCH", path + id, off]], type);
  }

  // A change takes a choice as text and is emptied with a removal.
  records.set("C 1", { id, optionalFields2: { searchlist2: null } });
  const status = [{ op: "replace", path: "/status", value: "closed" }];
  await run("call", { operation: "PATCH /tas/api/operatorChanges/{identifier}", path: { identifier: "C 1" }, body: status, settings: { reason: { name: "Test" } } });
  const path = "/optionalFields2/searchlist2";
  assert.deepEqual(requests().map(([, , body]) => body), [undefined, [{ op: "replace", path, value: "Test" }], status, [{ op: "remove", path }]]);

  // An asset has fields by ID, and takes a number as text.
  records.set(id, { unid: id, "weight-in-kg": "1.5" });
  await run("call", { operation: "PATCH /tas/api/assetmgmt/assets/templateId/{templateId}/{assetId}", path: { templateId: "t", assetId: id }, body: { name: "x" }, settings: { weight: 2 } });
  assert.deepEqual(requests(), [
    ["GET", "assetmgmt/assets/" + id], ["POST", "assetmgmt/assets/" + id, { "weight-in-kg": "2" }],
    ["PATCH", "assetmgmt/assets/templateId/t/" + id, { name: "x" }], ["POST", "assetmgmt/assets/" + id, { "weight-in-kg": "1.5" }]
  ]);
  // The first request checks the version that the client has, because after it there's a new one.
  await run("call", { operation: "POST /tas/api/assetmgmt/assets/{assetId}", path: { assetId: id }, body: { name: "y", "@etag": "V1" }, settings: { weight: 2 } });
  assert.deepEqual(requests().slice(1), [
    ["POST", "assetmgmt/assets/" + id, { "weight-in-kg": "2", "@etag": "V1" }], ["POST", "assetmgmt/assets/" + id, { name: "y" }],
    ["POST", "assetmgmt/assets/" + id, { "weight-in-kg": "1.5" }]
  ]);
  // A row of a grid is an asset too.
  await run("call", { operation: "POST /tas/api/assetmgmt/assets/gridFieldAsset", query: { assetId: id, hostAssetId: "host" }, body: { name: "z" }, settings: { weight: 2 } });
  assert.deepEqual(requests(), [
    ["GET", "assetmgmt/assets/" + id], ["POST", "assetmgmt/assets/" + id, { "weight-in-kg": "2" }],
    ["POST", "assetmgmt/assets/gridFieldAsset", { name: "z" }], ["POST", "assetmgmt/assets/" + id, { "weight-in-kg": "1.5" }]
  ]);
  await run("call", { operation: "POST /tas/api/assetmgmt/assets", body: { type_id: "t" }, settings: { weight: 2 } });
  assert.deepEqual(requests().map(([method, , body]) => [method, body]), [["POST", { type_id: "t", "weight-in-kg": "2" }], ["POST", { "weight-in-kg": null }]]);
});

test("a JSON Patch that only compares a field doesn't change it, so it needs no choice", async t => {
  const { run, records } = await fixture(t, [{ ...mail, type: "change", name: "why", kind: "text", choose: "fields", fields: "status" }]);
  records.set("C 1", { id: incidentId });
  const patch = (body, settings) => run("call", { operation: "PATCH /tas/api/operatorChanges/{identifier}", path: { identifier: "C 1" }, body, ...(settings && { settings }) });
  const isOpen = { op: "test", path: "/status", value: "open" };
  assert.equal((await patch([isOpen, { op: "replace", path: "/briefDescription", value: "x" }])).ok, true);
  assert.match(await patch([isOpen, { op: "replace", path: "/status", value: "closed" }]), /Choose a value in settings first for why/);
  // It would compare the setting's own value.
  const isEmpty = { op: "test", path: "/optionalFields2/text1", value: null };
  assert.match(await patch([isEmpty, isOpen], { why: "Test" }), /already has the field of the setting why/);
});

test("a dry run shows every request of the change and sends none", async t => {
  const { run, requests } = await fixture(t);
  const change = { operation: update, path: { id: incidentId }, body: done, settings: { suppressMail: true } };
  const { preview } = await run("call", { ...change, dryRun: true });
  const { previews } = await run("execute", { dryRun: true, code: "await call(" + JSON.stringify(change) + ")" });
  assert.deepEqual(previews, [preview]);
  const short = ({ operation, fields }) => [operation, ...fields];
  assert.deepEqual([...preview.before, preview, ...preview.after].map(short), [
    ["GET /tas/api/incidents/id/{id}"], [update, "optionalFields2"], [update, "processingStatus"], [update, "optionalFields2"]
  ]);
  assert.deepEqual(requests(), []);
});

test("every request of a change runs as the integration that the call names, and the log has one entry for it", async t => {
  const { ada, org, page, run, told, sent, asMember } = await fixture(t);
  const member = await asMember();
  assert.ok((await told(member)).tools.update_incident.inputSchema.properties.settings);
  await run("update_incident", { id: incidentId, as: "Robot", body: { ...done, request: "private-text" }, settings: { suppressMail: true } }, member);
  assert.deepEqual(sent.map(({ method, authorization }) => method + " " + authorization), ["GET", "PATCH", "PATCH", "PATCH"].map(method => method + " Bearer app-token"));
  const log = visible((await page(org + "/log?show=all", ada)).html);
  assert.equal(log.match(new RegExp(incidentId, "g")).length, 1);
  assert.match(log, /request, processingStatus; settings: suppressMail acme\.topdesk\.net as Robot/);
  assert.match(log, /Added a custom setting suppressMail acme\.topdesk\.net/);
  assert.doesNotMatch(log, /private-text|optionalFields2/);
});

test("admins manage settings, and clients see each change at their next request", async t => {
  const { ada, bo, page, post, environment, save, settingIds, told, run, requests } = await fixture(t, []);
  const without = await told();
  assert.doesNotMatch(JSON.stringify(without), /"settings"|added settings/);
  assert.match(await run("update_incident", { id: incidentId, body: done, settings: { suppressMail: true } }), /Unrecognized key/);
  assert.deepEqual(requests(), []);

  for (const [fields, message] of [
    [{ ...byHand, kind: "text" }, /Only a yes or no field can block/], [{ ...mail, name: "no mail" }, /letters, digits and underscores/], [{ ...mail, description: "" }, /description/],
    ...[mail, { ...mail, behaviour: "fill", value: "x" }].map(setting => [{ ...setting, kind: "memo" }, /can only fill it in/]), [{ ...mail, number: 6 }, /tab and a number/], [{ ...mail, type: "person", kind: "memo" }, /change this kind of field for persons/],
    [{ ...mail, choose: "fields", fields: "procesingStatus" }, /no field called procesingStatus for incidents/]
  ]) {
    const refused = await save(fields);
    assert.equal(refused.status, 400);
    assert.match(visible(await refused.text()), message);
  }
  assert.equal((await save(mail)).status, 303);
  assert.equal((await save({ ...mail, name: "SuppressMail", number: 2 })).status, 400);
  assert.equal((await save({ ...mail, name: "other" })).status, 400);

  const { tools, instructions } = await told();
  assert.match(instructions, /suppressMail for incidents/);
  assert.deepEqual(tools.update_incident.inputSchema.properties.settings, {
    type: "object", description: "Settings an admin added for incidents.",
    properties: { suppressMail: { type: "boolean", description: mail.description + " Applies to this change only." } },
    additionalProperties: false
  });
  assert.match(tools.call.inputSchema.properties.settings.description, /suppressMail for incidents/);
  assert.deepEqual(tools.create_change, without.tools.create_change);
  assert.deepEqual((await run("search", { operation: update })).settings, tools.update_incident.inputSchema.properties.settings);

  const [id] = await settingIds();
  const path = environment.tenantPath + "/settings/" + id;
  assert.equal((await save({ ...mail, description: "Hacked" }, id, bo)).status, 403);
  assert.equal((await post(path + "?/delete", bo, {})).status, 403);
  assert.equal((await page(path, bo)).status, 403);
  await save({ ...mail, description: "Changed" }, id);
  assert.match(JSON.stringify((await told()).tools.update_incident), /Changed Applies/);
  await post(path + "?/delete", ada, {});
  assert.deepEqual(await told(), without);

  // They go with the environment, so one that's added later starts without them.
  await save(mail);
  await post(environment.path + "?/delete", ada, {});
  assert.equal((await save(mail)).status, 404);
  await post(environment.tenantPath.replace(/[^/]+$/, "new?/save"), ada, { url: "https://acme.topdesk.net", mode: "account", id: "app", secret: "secret", scopes: "incidents.read", everyone: "on" });
  assert.deepEqual(await settingIds(), []);
});

const byHand = {
  name: "Handle by hand", description: "Personal matters. A colleague handles these.", type: "incident",
  kind: "boolean", tab: 1, number: 2, behaviour: "block"
};

test("agents can't change a record that an admin's field blocks, whichever way they try", async t => {
  const { ada, org, page, run, told, requests, sent, incident, asMember } = await fixture(t, [byHand, { ...mail, choose: "always" }]);
  const { tools, instructions } = await told();
  assert.match(instructions, /can't change a record while one of these fields is ticked on it: "Handle by hand" \(Personal matters\. A colleague handles these\.\) for incidents/);
  assert.deepEqual(Object.keys(tools.update_incident.inputSchema.properties.settings.properties), ["suppressMail"]);
  incident.optionalFields1.boolean2 = true;
  const settings = { suppressMail: true };
  const change = { operation: update, path: { id: incidentId }, body: done };
  const read = [["GET", byId]];
  const byNumber = "I 2612 001";
  for (const [tool, args, expected = read] of [
    // It says so before it asks for a setting.
    ["update_incident", { id: incidentId, body: done }],
    ["update_incident", { number: byNumber, body: done, settings }, [["GET", "incidents/number/" + byNumber]]],
    ["call", { ...change, settings }],
    ["call", { ...change, settings, dryRun: true }],
    ["execute", { code: "return call(" + JSON.stringify({ ...change, settings }) + ")" }],
    ["call", { ...change, body: { optionalFields1: { boolean2: false } }, settings }],
    ["call", { operation: "DELETE /tas/api/incidents/number/{incidentnumber}/actions/{actionid}", path: { incidentnumber: byNumber, actionid: "1" } }, [["GET", "incidents/number/" + byNumber]]],
    ["call", { operation: "POST /tas/api/incidents/id/{incidentId}/attachments", path: { incidentId }, body: { file: { filename: "a.txt", base64: "SGk=" } } }],
    ["call", { operation: "PUT /tas/api/incidents/id/{id}/archive", path: { id: incidentId }, body: {} }],
    ["call", { operation: "PATCH /tas/api/requester/incidents/id/{id}", path: { id: incidentId }, body: { action: "x" } }]
  ]) {
    assert.match(await run(tool, args), /"Handle by hand" is ticked on this record .* so agents can't change it: "Personal matters\. A colleague handles these\."\. Only a person can/);
    assert.deepEqual(requests(), expected);
  }
  const member = await asMember();
  assert.match(await run("update_incident", { id: incidentId, body: done, settings, as: "Robot" }, member), /"Handle by hand" is ticked/);
  assert.deepEqual(sent.map(({ method, authorization }) => method + " " + authorization), ["GET Bearer app-token"]);
  const log = visible((await page(org + "/log?show=all", ada)).html);
  assert.match(log, /processingStatus; settings: suppressMail acme\.topdesk\.net as Robot · Blocked by a setting/);
  assert.doesNotMatch(log, /Get an Incident|Gets? /);

  // Reading it works, and so does a change once a person has taken the tick off.
  assert.equal((await run("get_incident", { id: incidentId })).data.optionalFields1.boolean2, true);
  incident.optionalFields1.boolean2 = false;
  assert.equal((await run("update_incident", { id: incidentId, body: done, settings })).ok, true);
  assert.deepEqual(requests().map(([method, , body]) => body ?? method), ["GET", checkbox(true), done, checkbox(false)]);
  // An agent may tick it, and a new record isn't blocked.
  await run("update_incident", { id: incidentId, body: { action: "x" }, settings: { suppressMail: false } });
  await run("call", { ...change, body: { optionalFields1: { boolean2: true } }, settings: { suppressMail: false } });
  assert.equal(incident.optionalFields1.boolean2, true);
  assert.equal((await run("call", { operation: "POST /tas/api/incidents", body: { optionalFields1: { boolean2: true } }, settings: { suppressMail: false } })).ok, true);
});

test("a fixed value goes along with every change that can carry it, without agents hearing of it", async t => {
  const byAi = { name: "Changed by AI", type: "incident", kind: "boolean", tab: 1, number: 4, behaviour: "fill", value: "true" };
  const { run, told, requests, incident, page, environment, ada, save } = await fixture(t, [
    byAi, { ...byAi, type: "change", kind: "searchlist", value: "AI agent" }, { ...byAi, type: "asset", field: "source", kind: "text", value: "AI" }, mail, byHand
  ]);
  incident.optionalFields1.boolean2 = false;
  const mark = { optionalFields1: { boolean4: true } };
  assert.doesNotMatch(JSON.stringify([await told(), await run("search", { operation: update })]), /Changed by AI/);
  assert.match(visible((await page(environment.tenantPath, ada)).html), /Changed by AI Always filled in with: Yes/);

  const change = { operation: update, path: { id: incidentId }, body: done };
  for (const [tool, args] of [
    ["update_incident", { id: incidentId, body: done }], ["call", change], ["execute", { code: "return call(" + JSON.stringify(change) + ")" }],
    // It wins over the agent's own value.
    ["call", { ...change, body: { ...done, optionalFields1: { boolean4: false } } }]
  ]) {
    assert.equal((await run(tool, args)).ok, true);
    assert.deepEqual(requests(), [["GET", byId], ["PATCH", byId, { ...done, ...mark }]]);
  }
  const created = { briefDescription: "Printer" };
  for (const [tool, args] of [
    ["create_incident", { body: created }], ["call", { operation: "POST /tas/api/incidents", body: created }],
    ["execute", { code: "return call(" + JSON.stringify({ operation: "POST /tas/api/incidents", body: created }) + ")" }]
  ]) {
    await run(tool, args);
    assert.deepEqual(requests(), [["POST", "incidents", { ...created, ...mark }]]);
  }
  // Only the change itself has it, not what goes around it.
  await run("update_incident", { id: incidentId, body: done, settings: { suppressMail: true } });
  assert.deepEqual(requests().map(([, , body]) => body), [undefined, checkbox(true), { ...done, ...mark }, checkbox(false)]);
  assert.deepEqual((await run("call", { ...change, dryRun: true })).preview.fields, ["processingStatus", "optionalFields1"]);

  const path = "/optionalFields1/searchlist4";
  const status = { op: "replace", path: "/status", value: "closed" };
  await run("call", { operation: "PATCH /tas/api/operatorChanges/{identifier}", path: { identifier: "C 1" }, body: [{ op: "add", path, value: "Me" }, status] });
  assert.deepEqual(requests(), [["PATCH", "operatorChanges/C 1", [status, { op: "replace", path, value: "AI agent" }]]]);
  await run("call", { operation: "POST /tas/api/assetmgmt/assets", body: { type_id: "t" } });
  assert.deepEqual(requests(), [["POST", "assetmgmt/assets", { type_id: "t", source: "AI" }]]);
  assert.match(await run("call", { ...change, contentType: "text/plain", body: '{"closed":true}' }), /Pass the body as a JSON object/);

  // An archive can't carry it, and a blocked record gets nothing.
  await run("call", { operation: "PUT /tas/api/incidents/id/{id}/archive", path: { id: incidentId }, body: {} });
  assert.deepEqual(requests(), [["GET", byId], ["PUT", byId + "/archive", {}]]);
  incident.optionalFields1.boolean2 = true;
  assert.match(await run("call", change), /"Handle by hand" is ticked/);
  assert.deepEqual(requests(), [["GET", byId]]);

  // The value has to fit the field, also where TOPdesk only takes a choice by its ID.
  for (const [fields, message] of [
    [{ type: "operator", kind: "searchlist", value: "AI" }, /by its ID/], [{ type: "change", kind: "number", number: 2, value: "1.5" }, /fits the field/],
    [{ type: "person", kind: "text", value: "" }, /fits the field/]
  ]) {
    const refused = await save({ ...byAi, ...fields });
    assert.equal(refused.status, 400);
    assert.match(visible(await refused.text()), message);
  }
});

test("an attachment goes out as it is when every update gets a fixed value", async t => {
  const { run, sent, on } = await fixture(t, [{ name: "Changed by AI", type: "incident", kind: "boolean", tab: 1, number: 4, behaviour: "fill", value: "true" }]);
  on.answer = () => Response.json({});
  const file = { filename: "a.txt", base64: "SGk=" };
  assert.equal((await run("call", { operation: "POST /tas/api/incidents/id/{incidentId}/attachments", path: { incidentId }, body: { file } })).ok, true);
  assert.deepEqual(sent.map(({ method, path }) => [method, path]), [["POST", byId + "/attachments"]]);
});

test("a record that can't be checked can't be changed", async t => {
  const { run, requests, on, incident, addEnvironment } = await fixture(t, [byHand]);
  const change = headers => run("update_incident", { id: incidentId, body: done }, headers);
  // The answer doesn't show the field.
  assert.match(await change(), /couldn't be checked .* It doesn't show the field of "Handle by hand"/);
  incident.optionalFields1.boolean2 = false;
  on.answer = ({ method }) => method === "GET" ? Response.json({}, { status: 403 }) : null;
  assert.match(await change(), /couldn't be checked .* TOPdesk answered HTTP 403/);
  assert.deepEqual(requests(), [["GET", byId]]);
  on.answer = null;
  const writer = await addEnvironment({ name: "Writer", scopes: ["tasks.write"] });
  assert.match(await change({ "X-Topdesk-Connection-Token": writer.token }), /also needs permission to read it/);
  assert.deepEqual(requests(), []);
  assert.equal((await change()).ok, true);
});

test("a change to several records is refused as a whole when one of them is blocked", async t => {
  const { run, requests, records, incident } = await fixture(t, [byHand, { ...byHand, type: "asset", field: "locked" }]);
  incident.optionalFields1.boolean2 = true;
  records.set("free", { locked: false });
  records.set("taken", { locked: true });
  const link = (assetIds, taskId) => ({ operation: "POST /tas/api/assetmgmt/assets/linkedTask", body: { assetIds, taskType: "incident", taskId } });
  for (const args of [
    { operation: "POST /tas/api/assetmgmt/assets/delete", body: { unids: ["free", "taken"] } },
    { operation: "PUT /tas/api/assetmgmt/assets/assignments", body: { assetIds: ["free", "taken"], linkType: "person", linkToId: "1" } },
    link(["free"], incidentId)
  ]) {
    assert.match(await run("call", args), /"Handle by hand" is ticked/);
    assert.ok(requests().every(([method]) => method === "GET"));
  }
  assert.match(await run("call", { operation: "POST /tas/api/assetmgmt/assets/delete", contentType: "text/plain", body: '{"unids":["taken"]}' }), /Pass the body as JSON/);
  assert.equal((await run("call", { operation: "POST /tas/api/assetmgmt/assets/delete", body: { unids: ["free"] } })).ok, true);
  assert.deepEqual(requests().map(([method, path]) => method + " " + path), ["GET assetmgmt/assets/free", "POST assetmgmt/assets/delete"]);
});

test("every change in TOPdesk's API to a kind of record that can be blocked is checked, or is known not to be", async () => {
  const settings = settingTypes.map(({ type }) => ({
    ...byHand, type, ...(type === "asset" ? { field: "locked" } : { tab: 1, number: 1 })
  }));
  const id = "11111111-1111-4111-8111-111111111111";
  const ticked = { optionalFields1: { boolean1: true }, optionalFieldsTab1: { boolean1: true }, data: { locked: true } };
  const { apply } = customSettings(settings);
  const unchecked = [];
  for (const operation of operations) {
    const detail = lookup(operation);
    if (isRead(operation, detail.family) || sessions.has(operation)) continue;
    const parameters = detail.parameters ?? [];
    const named = place => Object.fromEntries(parameters.filter(param => param.in === place).map(({ name }) => [name, id]));
    const fields = Object.entries(requestFields(detail)).map(([name, { type }]) => [name, name === "taskType" ? "incident" : type === "array" ? [id] : id]);
    const changed = [];
    const call = apply(async args => {
      if (!args.operation.startsWith("GET ")) changed.push(args.operation);
      return { ok: true, status: 200, data: ticked };
    }, { allows: () => true });
    await call({ operation, path: named("path"), query: named("query"), body: fields.length ? Object.fromEntries(fields) : [{ id }] }).catch(() => {});
    if (changed.length) unchecked.push(operation);
  }
  const known = [
    [/^POST \/tas\/api\/(requester\/)?(incidents|operatorChanges|operationalActivities|reservations|visitors|persons|persongroups|operators|operatorgroups|branches|locations|assetmgmt\/assets(\/templateId\/\{templateId\})?)$/,
      "makes a new record"],
    [/^(DELETE \/tas\/api\/assetmgmt\/assetLinks\/\{relationId\}|(PUT|DELETE) \/tas\/api\/assetmgmt\/stockQuantities\/\{id\}|DELETE \/tas\/api\/assetmgmt\/uploads\/\{uploadId\}|DELETE \/tas\/api\/emails\/id\/\{id\})$/,
      "names a link, a file or an e-mail, and TOPdesk doesn't say of which record"],
    [/ \/tas\/api\/(persons|operators)\/free_fields\/| \/tas\/api\/\w+OptionalSearchlist\/| \/tas\/api\/(reservationCancellationReasons|reservationProcessingStatus|reservationRejectionReasons|personExtraField[AB]Entries|serviceTypes|badges|carParks|identificationTypes|budgetholders|departments)(\/|$)/,
      "changes a list to choose from"],
    [/ \/tas\/api\/assetmgmt\/(capabilities|dropdowns|fields)(\/|$)/, "changes how assets are set up"],
    [/^POST \/tas\/api\/(services|picture|tasknotifications\/custom)$| \/services\/| \/solutions\//, "is about something else than these records"]
  ];
  const reason = operation => known.filter(([pattern]) => pattern.test(operation)).length;
  assert.deepEqual(unchecked.filter(operation => reason(operation) !== 1), []);
  assert.ok(known.every(([pattern]) => unchecked.some(operation => pattern.test(operation))));
});

test("agents are told to read the admins' instructions first, and only get that tool when there are any", async t => {
  const { ada, bo, org, page, post, rpc, addEnvironment, connect } = await organisation(t);
  const environment = await addEnvironment({ everyone: "on" });
  const headers = { Authorization: "Bearer " + (await connect(bo, environment)).access_token };
  const ask = async (method, params, as = headers) => (await (await rpc(as, method, params)).json()).result;
  const told = async () => ({
    tools: (await ask("tools/list")).tools,
    instructions: (await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Test", version: "1" } })).instructions
  });
  const save = (session, instructions) => post(environment.tenantPath + "?/instructions", session, { instructions });
  assert.doesNotMatch(JSON.stringify(await told()), /get_custom_instructions/);
  assert.equal((await save(bo, "Mine")).status, 403);
  assert.equal((await save(ada, "x".repeat(20_001))).status, 400);

  const text = "    code\n# Planning\nOnly trust the target date of \"Scheduled\" incidents.";
  assert.equal((await save(ada, text.replaceAll("\n", "\r\n") + "\r\n")).status, 303);
  const { tools, instructions } = await told();
  // First, because clients cut off what's too long.
  assert.match(instructions, /^Before you first use TOPdesk in a conversation, call get_custom_instructions/);
  assert.equal(tools[0].name, "get_custom_instructions");
  for (const { name, description } of tools.slice(1)) assert.match(description, /Call get_custom_instructions first/, name);
  for (const as of [headers, { "X-Topdesk-Connection-Token": environment.token }]) {
    const { content } = await ask("tools/call", { name: "get_custom_instructions", arguments: {} }, as);
    assert.deepEqual(JSON.parse(content[0].text), { instructions: text });
  }
  assert.match((await page(environment.tenantPath, ada)).html, /Only trust the target date/);
  const log = visible((await page(org + "/log", ada)).html);
  assert.match(log, /Changed the instructions for agents/);
  assert.doesNotMatch(log, /target date/);

  await save(ada, "");
  assert.doesNotMatch(JSON.stringify(await told()), /get_custom_instructions/);
  // They go with the environment.
  await save(ada, text);
  await post(environment.tenantPath + "?/delete", ada, {});
  const again = await addEnvironment({ everyone: "on" });
  assert.doesNotMatch((await page(again.tenantPath, ada)).html, /Only trust the target date/);
});
