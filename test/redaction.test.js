import assert from "node:assert/strict";
import test from "node:test";
import { Response } from "miniflare";
import { redaction, redactionProblem } from "../src/redaction.js";
import { organisation } from "./organisation-fixture.js";

const json = { "content-type": "application/json" };
const incident = "GET /tas/api/incidents/id/{id}";
const field = (name, type) => ({ kind: "field", field: name, ...(type && { type }) });
/** What an agent gets for `data` when `rules` hide things, and what TOPdesk was asked. */
async function answer(rules, data, args = {}, headers = json) {
  const asked = [];
  const call = redaction(rules).apply(async args => {
    asked.push(args);
    return { status: 200, ok: true, headers, data };
  });
  const result = await call({ operation: incident, ...args });
  return { ...result, asked };
}
const hidden = async (...args) => (await answer(...args)).data;

test("text is hidden wherever it is, without taking other text along", async () => {
  const cases = {
    bsn: [
      ["BSN 123456782, 1234.56.782 of 123 456 782.", "BSN [redacted], [redacted] of [redacted]."],
      // The wrong check digit, a phone number, and an ID in a link.
      ["123456789, 0612345678 en /persons/id/3fa85f64-5717-4562-b3fc-123456782abc", null],
      [123456782, "[redacted]"], [123456789, null]
    ],
    date: [
      ["Geboren 3 mei 1980, op 22-12-2026 om 10:30 en 2026-12-22", "Geboren [redacted], op [redacted] om 10:30 en [redacted]"],
      ["May 3, 1980 or 3/5/80", "[redacted] or [redacted]"],
      ["Versie 10.0.12 op 192.168.1.10, 5 maybe, 99-99-2020", null],
      // The value of a date field.
      ["2026-12-22T10:30:00.000+0000", null]
    ],
    email: [["Mail jan.de-vries@example.co.uk, graag.", "Mail [redacted], graag."]],
    phone: [
      ["06-12345678, +31 6 12345678 020-1234567", "[redacted], [redacted] [redacted]"],
      ["(020) 123 45 67, 0318 - 123456, 06.12.34.56.78, +31 (0)6 12345678", "[redacted], [redacted], [redacted], [redacted]"],
      ["I 2612 001 op 01-02-2026 10:30, 06-12-2026 10:30", null]
    ],
    iban: [["NL91 ABNA 0417 1643 00 EN MEER", "[redacted] EN MEER"], ["NL91ABNA0417164301", null]]
  };
  for (const [kind, texts] of Object.entries(cases)) {
    for (const [text, expected] of texts) assert.deepEqual(await hidden([{ kind }], { a: [text] }), { a: [expected ?? text] }, kind + ": " + text);
  }
  assert.deepEqual(await hidden([{ kind: "pattern", pattern: "(?i)dossier \\d+" }, { kind: "bsn" }], "Dossier 12, 123456782"), "[redacted], [redacted]");
  // Formatting can split it up, and one rule doesn't leave a piece of what another one hides.
  for (const [text, expected] of [
    ["<p>BSN <b>123</b>456<i>782</i>!</p>", "<p>BSN <b>[redacted]</b><i></i>!</p>"], ["123&nbsp;456&nbsp; 782", "[redacted] "], ["&#49;23456782 &amp; 1", "[redacted] &amp; 1"],
    ["1234\u00ad56782", "[redacted]\u00ad"], ["<a href='x?a=123456782'>12</a>", "<a href='x?a=[redacted]'>12</a>"], ["1 < 2 <br>123<br>4", null],
    // Written in ways that look the same.
    ["123&shy;456&#8203;782", "[redacted]&shy;&#8203;"], ["1234\u201156\u2011782", "[redacted]"], ["123&#x202f;456\u2009782", "[redacted]"],
    // A link in the middle stays whole.
    ["123 <a href='/x'> 456</a> 782", "[redacted]<a href='/x'> </a>"]
  ]) assert.equal(await hidden([{ kind: "bsn" }], text), expected ?? text);
  assert.equal(await hidden([{ kind: "email" }], "Contact\u2014jan-piet@example.com of Contact&ndash;bo@example.com"), "Contact\u2014[redacted] of Contact&ndash;[redacted]");
  assert.equal(await hidden([{ kind: "phone" }], "\u202a+31\u00a06\u00a012345678\u202c"), "\u202a[redacted]\u202c");
  assert.equal(await hidden([{ kind: "pattern", pattern: "3456" }, { kind: "bsn" }], "123456782 of 3456"), "[redacted] of [redacted]");
  assert.equal((await answer([{ kind: "email" }], null, {}, { link: "/x?query=email==a@example.com" })).headers.link, "/x?query=email==[redacted]");
});

test("a field is hidden at any depth, in every spelling, and only where it was chosen", async () => {
  const data = { id: "1", email: "a", caller: { email: "b", phoneNumber: null }, operator: { email: "c" }, optionalFields1: { text1: "d" }, closed: true };
  assert.deepEqual(await hidden([field("caller.email"), field("closed")], data), { ...data, caller: { ...data.caller, email: "[redacted]" }, closed: "[redacted]" });
  assert.deepEqual(await hidden([field("caller")], [data]), [{ ...data, caller: "[redacted]" }]);
  assert.deepEqual(await hidden([field("phone_number")], { phoneNumber: "1" }), { phoneNumber: "[redacted]" });

  // Only in one type of record, but reports and searches can have that type too.
  const own = [field("optionalFields1.text1", "person")];
  const text1 = async operation => (await hidden(own, { optionalFields1: { text1: "x" } }, { operation })).optionalFields1.text1;
  assert.equal(await text1(incident), "x");
  for (const operation of ["GET /tas/api/persons", "GET /services/reporting/v2/odata/Persons", "GET /tas/api/search"]) assert.equal(await text1(operation), "[redacted]", operation);

  // The same text under another name.
  const memo = { memoText: "<b>x</b>", plainText: "x", entryDate: "y" };
  for (const [name, path, shown] of [["request", "requests", false], ["request", "actions", true], ["action", "progresstrail", false], ["memoText", "actions", false]]) {
    const expected = shown ? memo : { memoText: "[redacted]", plainText: "[redacted]", entryDate: "y" };
    assert.deepEqual(await hidden([field(name)], [memo], { operation: incident + "/" + path }), [expected], name + " in " + path);
  }
  const change = { field: { name: "serial", old: "1", new: "2" }, summary: "serial: 2", number: "A1" };
  assert.deepEqual(await hidden([field("serial", "asset")], [change], { operation: "GET /tas/api/assetmgmt/assets/{assetId}/history/pastItems" }),
    [{ field: "[redacted]", summary: "[redacted]", number: "A1" }]);
});

test("an answer can't get around the rules in another format or under another name", async () => {
  const rules = [field("title"), field("email"), { kind: "bsn" }];
  // Base64 on request would hide the text. A real file can't be checked, and fields are only found in JSON.
  assert.deepEqual((await answer(rules, {}, { binary: true })).asked, [{ operation: incident }]);
  assert.equal((await answer([field("email", "person")], {}, { binary: true })).asked[0].binary, true);
  const file = await answer(rules, { base64: "eA==" }, {}, { "content-type": "application/pdf" });
  assert.deepEqual([file.data, /open it in TOPdesk/.test(file.note)], [null, true]);
  const feed = "GET /services/reporting/v2/odata";
  const xml = { "content-type": "application/atom+xml" };
  assert.equal(await hidden(rules, "<email>x</email>", { operation: feed + "/Persons" }, xml), null);
  assert.equal(await hidden(rules, "<Property Name='email'/>", { operation: feed + "/$metadata" }, xml), "<Property Name='email'/>");

  const graphql = "POST /tas/api/knowledgeBase/public";
  const refused = args => assert.rejects(answer(rules, {}, args), /An admin hides a field in this request/);
  for (const body of ["{ items { x: title } }", { query: "{ items { x: # y\n ,title } }" }]) await refused({ operation: graphql, body });
  await refused({ operation: feed + "/Persons", query: { $apply: "aggregate(email with max as x)" } });
  await refused({ operation: feed + "/Persons", query: { $compute: ["toupper(email) as x"] } });
  await refused({ operation: feed + "/{resource}", path: { resource: "Persons(guid)/email/$value" } });

  // Filtering, sorting and grouping are fine.
  await answer(rules, {}, { operation: graphql, body: '{ items(title: "x") { t: translations { title } } }' });
  await answer(rules, {}, { operation: feed + "/{resource}", path: { resource: "Persons" }, query: { $filter: "email eq 'a'", $orderby: "email", $apply: "groupby((email))" } });

  // The marker would replace the real data.
  const update = { operation: "PATCH /tas/api/incidents/id/{id}", body: { request: "Van [redacted]" } };
  await assert.rejects(answer(rules, {}, update), /Nothing was changed, because the change contains \[redacted\]/);
  assert.equal((await answer([], {}, update)).asked.length, 1);
});

test("a rule that would hide nothing or everything isn't saved", () => {
  for (const [rule, problem] of [
    [field("emial"), /no field called emial/], [field("caller.emial", "incident"), /no field called emial/], [field("a b"), /Enter the field's name/],
    [field("caller.id"), /can't be hidden/], [field("email", "nothing"), /Choose where/], [{ kind: "nothing" }, /Choose what/],
    [{ kind: "pattern", pattern: "" }, /Enter a pattern/], [{ kind: "pattern", pattern: "x*" }, /matches nothing/], [{ kind: "pattern", pattern: "(?=x)" }, /isn't a pattern/]
  ]) assert.match(redactionProblem(rule), problem);
  for (const rule of [field("email"), field("optionalFields2.text5", "incident"), field("serial-nr", "asset"), { kind: "bsn" }]) assert.equal(redactionProblem(rule), null);
});

test("admins hide data in every tool, and agents can still search for it", async t => {
  const asked = [];
  const item = {
    id: "3fa85f64-5717-4562-b3fc-2c963f66afa6", number: "I 2612 001", request: "BSN 123456782", caller: { dynamicName: "Bo", email: "bo@example.com" }
  };
  const knowledge = { id: "4fa85f64-5717-4562-b3fc-2c963f66afa6", number: "KI 0001", translation: { language: "nl", content: { title: "Zandkasteel", keywords: "", content: "<p>BSN 123<b>456</b>782</p><p>123</p><p>456</p><p>782</p>" } }, urls: { operator: "/ki" } };
  const { ada, bo, org, post, page, addEnvironment, use, rpc } = await organisation(t, async (request, url) => {
    asked.push(url.pathname + decodeURIComponent(url.search));
    if (url.pathname.includes("knowledge-base")) return Response.json(url.pathname.endsWith("knowledgeItems") ? { item: [knowledge] } : knowledge);
    return Response.json(url.pathname.endsWith("incidents") ? [item] : item);
  });
  const environment = await addEnvironment({ mode: "account", scopes: ["incidents.read", "incidents.write", "knowledge-items.read"] });
  const add = (fields, session = ada, id = "new") => post(environment.tenantPath + "/redactions/" + id + "?/save", session, fields);
  const run = async (name, args) => {
    const { content: [{ text }], isError } = await use({ "X-Topdesk-Connection-Token": environment.token }, name, args);
    return isError ? text : JSON.parse(text);
  };
  const about = async () => (await (await rpc({ "X-Topdesk-Connection-Token": environment.token }, "initialize",
    { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Test", version: "1" } })).json()).result.instructions;

  assert.ok((await add({ kind: "bsn" }, bo)).status >= 400);
  assert.doesNotMatch((await page(environment.tenantPath, ada)).html, /redactions\/red_/);
  assert.equal((await add({ kind: "field", field: "emial" })).status, 400);
  assert.equal((await run("get_incident", { number: item.number })).data.caller.email, "bo@example.com");
  assert.doesNotMatch(await about(), /redacted/);
  for (const fields of [{ kind: "bsn" }, { kind: "field", field: "caller.email" }, { kind: "field", field: "title", type: "knowledgeItem" }]) {
    assert.equal((await add(fields)).status, 303);
  }
  assert.equal((await add({ kind: "bsn" })).status, 400);

  // From the next request on, also for what's still in the cache.
  const safe = { ...item, request: "BSN [redacted]", caller: { dynamicName: "Bo", email: "[redacted]" } };
  const path = { number: item.number };
  assert.deepEqual((await run("get_incident", path)).data, safe);
  assert.deepEqual((await run("call", { operation: "GET /tas/api/incidents/number/{number}", path })).data, safe);
  const script = `const read = number => call({ operation: "GET /tas/api/incidents/number/{number}", path: { number } });
    return (await Promise.all([read("I 2612 001"), read("I 2612 002")])).map(({ data }) => data.caller.email + data.request);`;
  assert.deepEqual((await run("execute", { code: script })), Array(2).fill("[redacted]BSN [redacted]"));
  asked.length = 0;
  assert.deepEqual((await run("list_incidents", { query: "caller.email==bo@example.com" })).data, [safe]);
  assert.match(asked[0], /query=caller\.email==bo@example\.com/);
  const { results: [found] } = await run("find_knowledge_items", { query: "zandkasteel" });
  assert.deepEqual([found.title, found.excerpt, found.url], ["[redacted]", "BSN [redacted] [redacted]", "https://acme.topdesk.net/ki"]);
  assert.match(await run("update_incident", { id: item.id, body: { request: "BSN [redacted]" } }), /Nothing was changed/);
  assert.match(await about(), /shows as \[redacted\]/);

  await add({ kind: "field", field: "urls.operator" });
  assert.equal("url" in (await run("find_knowledge_items", { query: "zandkasteel" })).results[0], false);

  const { html } = await page(environment.tenantPath, ada);
  const [, id] = html.match(/redactions\/(red_\w+)"[^>]*>\s*caller\.email/);
  assert.equal((await add({ kind: "field", field: "caller.phoneNumber" }, ada, id)).status, 303);
  assert.equal((await run("get_incident", path)).data.caller.email, "bo@example.com");
  assert.equal((await post(environment.tenantPath + "/redactions/" + id + "?/delete", ada, {})).status, 303);
  assert.match((await page(org + "/log", ada)).html, /Deleted a redaction[^]*Changed a redaction[^]*Added a redaction/);

  // They go with the environment.
  await post(environment.tenantPath + "?/delete", ada, {});
  const again = await addEnvironment({ mode: "account", scopes: ["incidents.read"] });
  assert.doesNotMatch((await page(again.tenantPath, ada)).html, /redactions\/red_/);
});
