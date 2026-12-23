import assert from "node:assert/strict";
import test from "node:test";
import { Response } from "miniflare";
import { FieldNames } from "../src/field-names.js";
import { findFields, searchWords } from "../src/lib/field-search.js";
import { organisation } from "./organisation-fixture.js";

const hour = 3600_000;
const tablePath = /^\/tas\/api\/optionalfields\/(\w+)\/fields\/(\w+)$/;

/**
 * An organisation whose TOPdesk answers with `names[table][type]`. `state.status` makes it refuse, and `asked` has
 * the `table/type` of every request for names. `labels` is what a page shows next to its checkboxes.
 */
async function named(t, names, options = {}) {
  const asked = [];
  const state = { status: 200 };
  const fixture = await organisation(t, async (request, url) => {
    const [, table, type] = tablePath.exec(url.pathname) ?? [];
    if (!table) return Response.json(names.record ?? []);
    asked.push(table + "/" + type);
    if (state.status === "never") return new Promise(() => {});
    return Response.json(state.status === 200 ? names[table]?.[type] ?? {} : {}, { status: state.status });
  });
  const environment = await fixture.addEnvironment({ mode: "account", scopes: ["incidents.read", "other.read"], ...options });
  const redaction = environment.tenantPath + "/redaction";
  /** What the page itself shows, without the data for its scripts. */
  const shown = async path => (await fixture.page(path, fixture.ada)).html.split(/<\/?script\b[^>]*>/i).filter((_, index) => index % 2 === 0).join("");
  /** The optional fields the page got for its tabs, as people see them. */
  const fields = async type => {
    const response = await fixture.request(environment.tenantPath + "/fields/" + type, { headers: { Cookie: fixture.ada } });
    assert.equal(response.status, 200);
    return response.json();
  };
  const label = async (type, field) => (await fields(type)).find(other => other.field === field)?.label;
  let extra = 0;
  /** Adds a sign-in method, after which the names are looked up again. */
  const changeMethods = (scopes = ["other.read"]) => fixture.addEnvironment({ mode: "account", name: "Extra " + ++extra, scopes });
  return { ...fixture, environment, redaction, asked, state, shown, fields, label, changeMethods };
}

test("every type of record shows the names TOPdesk's administrators gave its optional fields", async t => {
  const tables = {
    incident: "incident", change: "change", changeActivity: "changeactivity", operationalActivity: "om_activiteit", reservation: "reservation",
    visitor: "bezoeker", person: "persoon", personGroup: "persoongroep", operator: "actiedoor", operatorGroup: "actiedoor", branch: "vestiging", location: "locatie"
  };
  const names = Object.fromEntries(Object.values(tables).map(table => [table, {
    text: { vrijetekst1: "First of " + table }, search_field: { attvrijeopzoek2: "Second of " + table }
  }]));
  const { label } = await named(t, names);
  for (const [type, table] of Object.entries(tables)) {
    const tab = type === "visitor" ? "optionalFieldsTab" : "optionalFields";
    assert.equal(await label(type, tab + "1.text1"), "First of " + table);
    assert.equal(await label(type, tab + "2.searchlist2"), "Second of " + table);
    assert.equal(await label(type, tab + "2.text1"), "Optional fields 2, text 1");
  }
});

test("a renamed field stays hidden, and a hidden field that's no longer in use stays in sight", async t => {
  const names = { incident: { text: { vrijetekst1: "Blue code", vrijetekst2: "Red code" }, boolean: { vrijelogisch1: "Urgent" } } };
  const { ada, post, use, environment, redaction, shown, fields, asked, org, page, changeMethods } = await named(t, names);
  const secret = { id: "1", optionalFields1: { text1: "first secret", text2: "second secret", text3: "visible" } };
  const seen = async () => JSON.stringify(await use({ "X-Topdesk-Connection-Token": environment.token }, "call", { operation: "GET /tas/api/incidents/id/{id}", path: { id: "1" } }));
  names.record = secret;
  assert.match(await seen(), /first secret/);
  await post(redaction + "/incident", ada, [["fields", "optionalFields1.text1"], ["fields", "optionalFields1.text2"]]);
  assert.match(await shown(redaction), /Blue code, Red code/);

  names.incident.text = { vrijetekst1: "Green code" };
  await changeMethods();
  // The saved names show at once, and the new ones the next time.
  assert.match(await shown(redaction), /Blue code, Red code/);
  let html;
  for (let attempt = 0; attempt < 50 && !/Green code/.test(html); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 20));
    html = await shown(redaction);
  }
  assert.match(html, /Green code, Optional fields 1, text 2/);
  assert.equal(asked.length, 12);
  const used = Object.fromEntries((await fields("incident")).map(({ field, used }) => [field, used]));
  assert.deepEqual(["text1", "text2", "memo1"].map(name => used["optionalFields1." + name]), [true, false, false]);
  const answer = await seen();
  assert.doesNotMatch(answer, /secret/);
  assert.match(answer, /visible/);

  await post(redaction + "/incident", ada, { fields: "optionalFields1.text2" });
  assert.match((await page(org + "/log", ada)).html, /shows Green code \(optionalFields1\.text1\) again/);
});

test("fields with the same name say where they are", async t => {
  const { label } = await named(t, {
    incident: { text: { vrijetekst1: "Code", attvrijetekst3: "code", vrijetekst2: "Request", vrijetekst4: "  Two\n lines\u202e " + "x".repeat(200) } }
  });
  assert.equal(await label("incident", "optionalFields1.text1"), "Code (optional fields 1, text 1)");
  assert.equal(await label("incident", "optionalFields2.text3"), "code (optional fields 2, text 3)");
  // Incidents have a request of their own.
  assert.equal(await label("incident", "optionalFields1.text2"), "Request (optional fields 1, text 2)");
  const long = await label("incident", "optionalFields1.text4");
  assert.match(long, /^Two lines x+$/);
  assert.equal(long.length, 80);
});

test("search finds a field by its own name, its plain name and TOPdesk's name for it", () => {
  const fields = [
    { field: "optionalFields1.text1", label: "Blue code", plain: "Optional fields 1, text 1" },
    { field: "optionalFields1.text2", label: "Optional fields 1, text 2", plain: "Optional fields 1, text 2" },
    { field: "caller.email", label: "Caller: e-mail" }
  ];
  for (const [search, found] of [["blue CODE", [0]], ["optional 1 text", [0, 1]], ["optionalfields1.text1", [0]], ["klant", [2]], ["blue 2", []]]) {
    assert.deepEqual(findFields(fields, searchWords(search)), found.map(index => fields[index]), search);
  }
});

test("without an answer from TOPdesk the fields keep their plain names", async t => {
  const names = { incident: { text: { vrijetekst1: "Blue code" } } };
  const plain = "Optional fields 1, text 1";
  const { ada, post, addEnvironment, redaction, shown, label, asked, state, environment } = await named(t, names, { scopes: ["incidents.read"] });
  await post(redaction + "/incident", ada, { fields: "optionalFields1.text1" });
  // No sign-in method may read them.
  assert.match(await shown(redaction), new RegExp(plain));
  assert.equal(await label("incident", "optionalFields1.text1"), plain);
  assert.deepEqual(asked, []);

  // It fails, and isn't asked again right away.
  state.status = 500;
  await addEnvironment({ mode: "account", name: "Second", scopes: ["other.read"] });
  assert.match(await shown(redaction), new RegExp(plain));
  assert.equal(asked.length, 6);
  assert.match(await shown(redaction + "/incident"), /Search \d+ fields/);
  assert.match(await shown(environment.tenantPath + "/settings/new"), /Optional fields 1/);
  assert.equal(asked.length, 6);

  // A change to the sign-in methods makes it look again.
  state.status = 200;
  await addEnvironment({ mode: "account", name: "Third", scopes: ["other.read"] });
  assert.match(await shown(redaction), /Blue code/);
  assert.equal(asked.length, 12);
});

test("a TOPdesk that never answers holds up a page once, briefly, and only without saved names", async t => {
  const { label, state, changeMethods } = await named(t, { incident: { text: { vrijetekst1: "Blue code" } } });
  const timed = async type => {
    const started = Date.now();
    return [await label(type, "optionalFields1.text1"), Date.now() - started];
  };
  assert.equal((await timed("incident"))[0], "Blue code");
  state.status = "never";
  await changeMethods();
  const [[saved, quick], [unknown, first]] = await Promise.all([timed("incident"), timed("person")]);
  assert.deepEqual([saved, unknown], ["Blue code", "Optional fields 1, text 1"]);
  assert.ok(quick < 1500, "took " + quick);
  assert.ok(first < 6000, "took " + first);
  assert.ok((await timed("person"))[1] < 1500);
  assert.equal((await timed("incident"))[0], "Blue code");
});

test("names are asked for once a day, or again after ten minutes when that failed", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1) });
  let status = 200;
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    requests++;
    return globalThis.Response.json({ vrijetekst1: "Blue code" }, { status });
  });
  const stored = new Map([["env:1", { url: "https://acme.topdesk.net" }]]);
  const storage = {
    get: async key => stored.get(key), put: async (key, value) => void stored.set(key, value),
    list: async ({ prefix }) => new Map([...stored].filter(([key]) => key.startsWith(prefix))), transaction: change => change(storage)
  };
  const method = { envId: "1", id: "api", version: "1", host: "acme.topdesk.net", url: "https://acme.topdesk.net", mode: "account", scopes: ["other.read"] };
  const background = [];
  const names = new FieldNames({ storage, waitUntil: promise => background.push(promise) }, {
    listMethods: async () => [method], credentials: async () => ({ ...method, secret: "secret" })
  }, {});
  /** The number of requests that opening a page costs after waiting this long. */
  const cost = async ms => {
    t.mock.timers.tick(ms);
    const before = requests;
    const fields = await names.fieldNames(method.host, "incident", "user");
    assert.equal(fields.find(({ field }) => field === "optionalFields1.text1").name, "Blue code");
    await Promise.all(background);
    return requests - before;
  };
  assert.deepEqual([await cost(0), await cost(23 * hour), await cost(hour), await cost(0)], [6, 0, 6, 0]);
  status = 500;
  assert.deepEqual([await cost(24 * hour), await cost(hour / 10), await cost(hour / 10)], [6, 0, 6]);
  // Somebody may give the account permission in TOPdesk.
  status = 200;
  await cost(24 * hour);
  status = 403;
  assert.deepEqual([await cost(24 * hour), await cost(hour / 10), await cost(hour / 10)], [6, 0, 6]);
});

test("only admins can ask for the names, and only for their own environments", async t => {
  const { request, bo, stranger, ada, environment, org } = await named(t, {});
  const ask = async (path, session) => (await request(path, { headers: { Cookie: session } })).status;
  for (const session of [bo, stranger]) assert.equal(await ask(environment.tenantPath + "/fields/incident", session), 403);
  assert.equal(await ask(org + "/environments/other.topdesk.net/fields/incident", ada), 404);
});
