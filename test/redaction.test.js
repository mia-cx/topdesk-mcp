import assert from "node:assert/strict";
import test from "node:test";
import { Response } from "miniflare";
import { answerFields, lookup, operations } from "../src/catalog.js";
import { recordFields, typeOf } from "../src/record-fields.js";
import { fieldProblem, redaction, textProblem } from "../src/redaction.js";
import { organisation } from "./organisation-fixture.js";

const json = { "content-type": "application/json" };
const incident = "GET /tas/api/incidents/id/{id}";
/** Hides these fields of incidents. */
const fields = (...incident) => ({ fields: { incident } });
const texts = (...texts) => ({ texts });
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
    email: [
      ["Mail jan.de-vries@example.co.uk, graag.", "Mail [redacted], graag."],
      ["jos\u00e9@example.com, <o&m@example.com>; o'neil@m\u00fcnchen.example, \"jan piet\"@example.com", "[redacted], <[redacted]>; [redacted], [redacted]"],
      ["bounce+jan=example.com@example.org " + "a".repeat(80) + "@example.org", "[redacted] [redacted]"],
      ["a@example.com/b@example.org|c@example.net-d@example.nl", "[redacted]"], ["@example.com, a@example", null],
      ["Bel\u{1f4e7}jan@example.com, \u{20000}@example.com", "Bel\u{1f4e7}[redacted], [redacted]"], ["<b>Van jan\u{1f600}@example.com</b>", "<b>Van [redacted]</b>"], ['Van "jan@example.org \\"piet\\""@example.com', "Van [redacted]"]
    ],
    emailName: [["Mail <b>jan</b>.de-vries@example.co.uk, graag.", "Mail <b>[redacted]</b>@example.co.uk, graag."], ["jan@example", null],
      ["a@example.com/b@example.org;c@example.net", "[redacted]@example.com[redacted]@example.org;[redacted]@example.net"], ["a@example.com-b@example.org", "[redacted]@[redacted]@example.org"]],
    phone: [
      ["06-12345678, +31 6 12345678 020-1234567", "[redacted], [redacted] [redacted]"],
      ["(020) 123 45 67, 0318 - 123456, 06.12.34.56.78, +31 (0)6 12345678", "[redacted], [redacted], [redacted], [redacted]"],
      ["I 2612 001 op 01-02-2026 10:30, 06-12-2026 10:30", null]
    ],
    card: [["4111 1111 1111 1111 12/28, 378282246310005", "[redacted] 12/28, [redacted]"], ["4111 1111 1111 1111 123", "[redacted] 123"], ["/id/3fa85f64-4111-1111-1111-111111111111, unid=a4111111111111111b3fa85f64571745", null], ["VISA4111111111111111", "VISA[redacted]"], ["Kassa 1234 4111 1111 1111 1111", "Kassa 1234 [redacted]"], ["Ref 4008 4111 1111 1111 1111", "Ref [redacted]"], ["4111111111111112, IMEI 356938035643809", null]],
    address: [
      ["Dorpsstraat 12a, 1234 AB Utrecht, 1234AB 56 en 3 mei", "[redacted] Utrecht, [redacted] en 3 mei"], ["12, 1234ab en 1234AB 10:30", "[redacted] en [redacted] 10:30"], ["1024 MB in 2026 en 2025 SS, 4 1024mb", null]
    ],
    password: [
      ["Wachtwoord: Welkom01!", "Wachtwoord: [redacted]"], ["ww Welkom01, pincode 1234", "ww [redacted] pincode [redacted]"],
      ["Wifi-wachtwoord voor gasten = geheim", "Wifi-wachtwoord voor gasten = [redacted]"], ["mot de passe : bonjour", "mot de passe : [redacted]"],
      ["password was reset to Summer2026", "password was reset to [redacted]"], ["<b>Kennwort</b>: <i>geheim</i>", "<b>Kennwort</b>: <i>[redacted]</i>"],
      ['{"password":"a b","user":"jan"}', '{"password":[redacted],"user":"jan"}'], ["pw=ab<c&d", "pw=[redacted]"], ["wachtwoord: 'een lange zin'", "wachtwoord: [redacted]"], ["Password is Summer", "Password is [redacted]"], ["wachtwoord gezet op Zomer", "wachtwoord gezet op [redacted]"], ["wachtwoord is gewijzigd in Zomer", "wachtwoord is gewijzigd in [redacted]"],
      ["{'password':'a b','user':'jan'}", "{'password':[redacted],'user':'jan'}"], ['password: "a b\\\\" en', "password: [redacted] en"],
      ["wachtwoord: 'a b',c'd e", "wachtwoord: [redacted] e"], ['{"password":"a\\"b c","x":1}', '{"password":[redacted],"x":1}'], ['{\\"password\\":\\"a b\\",\\"x\\":1}', '{\\"password\\":[redacted],\\"x\\":1}'],
      ["Het wachtwoord is verlopen op 22-12-2026. Mijn wachtwoord vergeten! WW-uitkering, PIN op printer2, wachtwoord KeePass. The password is in Outlook, wachtwoord is op SharePoint", null]
    ],
    code: [
      ["9e107d9d372bb6826bd81d3542a419d6 of ab3de-f6g7h-i8j9k-l0m1n-o2p3q", "[redacted] of [redacted]"],
      ["whsec_a1b2c3d4e5f6g7h8, AKIAIOSFODNN7EXAMPLE", "[redacted], [redacted]"], ["wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "[redacted]"],
      ["https://example.com/s/aB3dE5fG7hI9jK1lM3nO5pQ7?web=1", "https://example.com/s/[redacted]?web=1"],
      ["-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY----- klaar", "[redacted] klaar"],
      ["Personeelsnummer 00123456, 123456789012345678901234567890", null],
      ["meervoudigepersoonlijkheidsstoornis Rechtsschutzversicherungsgesellschaften ==============================", null],
      ["/Users/Jan/Documents2/Project2026/Factuur12.pdf IMG_20261223_112233_Schermafbeelding.png", null],
      ["https://example.com/articles/how-to-reset-5-printers-today-2026 Microsoft.WindowsDesktop.App.Runtime.8.0.11", null],
      ["/incident?unid=3fa85f64571745629b3fc2c963f66afa /id/3fa85f64-5717-4562-b3fc-2c963f66afa6/x", null]
    ],
    iban: [["NL91 ABNA 0417 1643 00 EN MEER", "[redacted] EN MEER"], ["NL91ABNA0417164301", null]]
  };
  for (const [kind, examples] of Object.entries(cases)) {
    for (const [text, expected] of examples) assert.deepEqual(await hidden(texts(kind), { a: [text] }), { a: [expected ?? text] }, kind + ": " + text);
  }
  assert.deepEqual(await hidden({ patterns: ["(?i)dossier \\d+"], texts: ["bsn"] }, "Dossier 12, 123456782"), "[redacted], [redacted]");
  const words = { words: ["Jan", "Caf\u00e9 Zuid", "C++"] };
  assert.equal(await hidden(words, "Jan's JAN in januari, cafe  zuid en CAFE\u0301 ZUID met C++"), "[redacted]'s [redacted] in januari, [redacted] en [redacted] met [redacted]");
  assert.equal(await hidden({ words: ["\u{20000}\u{20001}"] }, "van \u{20000}\u{20001} en \u{20000}"), "van [redacted] en \u{20000}");
  assert.equal(await hidden({ words: ["Jan de", "de Vries"] }, "Jan de Vries"), "[redacted]");
  assert.equal(await hidden({ ...texts("code"), codeLength: 12 }, "a1b2c3d4e5f6"), "[redacted]");
  // An agent passes these back, for the next page.
  const paged = { next: "aB3dE5fG7hI9jK1lM3nO5pQ7", _links: { next: { href: "/x?start=aB3dE5fG7hI9jK1lM3nO5pQ7" } } };
  const { data, headers } = await answer(texts("code"), paged, {}, { link: "</x?start=aB3dE5fG7hI9jK1lM3nO5pQ7>" });
  assert.deepEqual([data, headers.link], [paged, "</x?start=aB3dE5fG7hI9jK1lM3nO5pQ7>"]);
  // Formatting can split it up, and one rule doesn't leave a piece of what another one hides.
  for (const [text, expected] of [
    ["<p>BSN <b>123</b>456<i>782</i>!</p>", "<p>BSN <b>[redacted]</b><i></i>!</p>"], ["123&nbsp;456&nbsp; 782", "[redacted] "], ["&#49;23456782 &amp; 1", "[redacted] &amp; 1"],
    ["1234\u00ad56782", "[redacted]\u00ad"], ["<a href='x?a=123456782'>12</a>", "<a href='x?a=[redacted]'>12</a>"], ["1 < 2 <br>123<br>4", null],
    // Written in ways that look the same.
    ["123&shy;456&#8203;782", "[redacted]&shy;&#8203;"], ["1234\u201156\u2011782", "[redacted]"], ["123&#x202f;456\u2009782", "[redacted]"],
    // A link in the middle stays whole.
    ["123 <a href='/x'> 456</a> 782", "[redacted]<a href='/x'> </a>"]
  ]) assert.equal(await hidden(texts("bsn"), text), expected ?? text);
  assert.equal(await hidden(texts("email"), "Contact\u2014jan-piet@example.com, jan\u2011piet@example.com"), "Contact\u2014[redacted], [redacted]");
  assert.equal(await hidden(texts("date"), "3\u2011mei\u20111980, 3\u2013mei\u20131980 en 3&mdash;mei&mdash;1980"), "[redacted], [redacted] en [redacted]");
  assert.equal(await hidden(texts("phone"), "\u202a+31\u00a06\u00a012345678\u202c"), "\u202a[redacted]\u202c");
  assert.equal(await hidden({ patterns: ["3456"], texts: ["bsn"] }, "123456782 of 3456"), "[redacted] of [redacted]");
  assert.equal((await answer(texts("email"), null, {}, { link: "</x?query=email==a@example.com>" })).headers.link, "<[redacted]>");
});

test("a field is hidden at any depth, in every spelling, and only in its type of record", async () => {
  const data = { id: "1", email: "a", caller: { email: "b", phoneNumber: null }, operator: { email: "c" }, optionalFields1: { text1: "d" }, closed: true };
  assert.deepEqual(await hidden(fields("caller.email", "closed"), data), { ...data, caller: { ...data.caller, email: "[redacted]" }, closed: "[redacted]" });
  assert.deepEqual(await hidden(fields("caller"), [data]), [{ ...data, caller: "[redacted]" }]);
  // An ID is only that of the record itself, also in a list.
  const linked = { id: "1", operator: { id: "2" }, caller: { id: "3" } };
  for (const answer of [linked, [linked], { results: [linked] }, { item: [linked], next: "x" }]) {
    const text = JSON.stringify(await hidden(fields("id", "caller.id"), answer));
    assert.match(text, /"id":"\[redacted\]","operator":\{"id":"2"\},"caller":\{"id":"\[redacted\]"\}/);
  }
  // Other answers can have any type of record in them, at any depth.
  const graphql = await hidden({ fields: { knowledgeItem: ["id"] } }, { data: { knowledgeItems: { results: [{ id: "1" }] } } }, { operation: "POST /tas/api/knowledgeBase/public", body: "{ x }" });
  assert.equal(graphql.data.knowledgeItems.results[0].id, "[redacted]");
  assert.deepEqual(await hidden(fields("phone_number"), { phoneNumber: "1" }), { phoneNumber: "[redacted]" });

  // Reports and searches can have any type of record in them.
  const text1 = async operation => (await hidden({ fields: { person: ["optionalFields1.text1"] } }, { optionalFields1: { text1: "x" } }, { operation })).optionalFields1.text1;
  assert.equal(await text1(incident), "x");
  for (const operation of ["GET /tas/api/persons", "GET /services/reporting/v2/odata/Persons", "GET /tas/api/search"]) assert.equal(await text1(operation), "[redacted]", operation);

  // The same text under another name.
  const memo = { memoText: "<b>x</b>", plainText: "x", entryDate: "y" };
  for (const [name, path, shown] of [["request", "requests", false], ["request", "actions", true], ["action", "progresstrail", false], ["memoText", "actions", false]]) {
    const expected = shown ? memo : { memoText: "[redacted]", plainText: "[redacted]", entryDate: "y" };
    assert.deepEqual(await hidden(fields(name), [memo], { operation: incident + "/" + path }), [expected], name + " in " + path);
  }
  const change = { field: { name: "serial", old: "1", new: "2" }, summary: "serial: 2", number: "A1" };
  assert.deepEqual(await hidden({ fields: { asset: ["serial"] } }, [change], { operation: "GET /tas/api/assetmgmt/assets/{assetId}/history/pastItems" }),
    [{ field: "[redacted]", summary: "[redacted]", number: "A1" }]);
});

test("the values of hidden fields can be hidden in the rest of the answer too", async () => {
  const caller = { id: "3fa85f64-5717-4562-b3fc-2c963f66afa6", dynamicName: "Vries, Jan de", email: "jdv@example.com", branch: { name: "Zuid" } };
  const ticket = { caller, briefDescription: "Laptop van Jan", request: "Mail jdv@example.com, tel. 204.<br>Groeten, <b>Jan</b> de Vries", action: "jan. en Zuid" };
  const everywhere = { everywhere: ["incident"] };
  const shown = { ...ticket, briefDescription: "Laptop van [redacted]", request: "Mail [redacted], tel. 204.<br>Groeten, <b>[redacted]</b>" };
  // Everything about the caller includes what their branch is called.
  assert.deepEqual(await hidden({ ...fields("caller"), ...everywhere }, [ticket]), [{ ...shown, caller: "[redacted]", action: "jan. en [redacted]" }]);
  const custom = { optionalFields1: { text1: "Dossier Zandkasteel", searchlist1: { id: caller.id, name: "Kamer Oost" }, boolean1: true }, request: "Over dossier zandkasteel in kamer oost" };
  assert.equal((await hidden({ ...fields("optionalFields1"), ...everywhere }, custom)).request, "Over [redacted] in [redacted]");
  const partly = { ...shown, request: shown.request.replace("[redacted]", "jdv@example.com"), caller: { ...caller, dynamicName: "[redacted]" } };
  assert.deepEqual(await hidden({ ...fields("caller.dynamicName"), ...everywhere }, ticket), partly);
  assert.deepEqual(await hidden(fields("caller.dynamicName"), ticket), { ...ticket, caller: partly.caller });

  assert.equal((await hidden({ ...fields("optionalFields1"), ...everywhere }, { number: "I 2612 001", optionalFields1: { number1: 2612 } })).number, "I 2612 001");
  const addresses = { number: "B 1234", address: { number: "1234" }, postalAddress: { number: "1234" } };
  assert.deepEqual(await hidden({ fields: { branch: ["address.number"] }, everywhere: ["branch"] }, addresses, { operation: "GET /tas/api/branches/id/{id}" }),
    { number: "B 1234", address: { number: "[redacted]" }, postalAddress: { number: "[redacted]" } });

  // The requests of a ticket come without its caller, so the ticket is read too.
  const operation = incident + "/requests";
  const asked = [];
  const read = (rules, ticketAnswer) => redaction(rules).apply(async args => {
    asked.push(args);
    return args.operation === incident ? ticketAnswer : { status: 200, ok: true, headers: json, data: [{ memoText: "Groeten, Jan" }] };
  })({ operation, path: { id: "42" } });
  const rules = { ...fields("caller.dynamicName"), ...everywhere };
  assert.deepEqual((await read(rules, { ok: true, headers: json, data: ticket })).data, [{ memoText: "Groeten, [redacted]" }]);
  assert.deepEqual(asked, [{ operation, path: { id: "42" } }, { operation: incident, path: { id: "42" } }]);
  await assert.rejects(read(rules, { ok: false, headers: json }), /TOPdesk didn't return what to look for/);
  asked.length = 0;
  await read(fields("caller.dynamicName"));
  assert.equal(asked.length, 1);

  // A list without the caller, because the agent didn't ask for that. TOPdesk is asked for it, and the agent doesn't get it.
  const people = [{ ...ticket, id: "1" }, { id: "2", caller: { dynamicName: "May, Bo" }, request: "Jan en Bo in de zomer" }];
  const list = async (operation, query, answer) => {
    asked.length = 0;
    return (await redaction({ fields: { incident: ["caller.dynamicName"], change: ["requester.name"] }, everywhere: ["incident", "change"] }).apply(async args => {
      asked.push(args.query);
      return answer?.(args.query) ?? { status: 200, ok: true, headers: json, data: people.map(person => Object.fromEntries(args.query.fields.split(",").map(name => [name, person[name]]))) };
    })({ operation, query })).data;
  };
  const query = { query: "closed==false", pageStart: 10, fields: "request" };
  // Each ticket has its own caller, so a name in another one stays.
  assert.deepEqual(await list("GET /tas/api/incidents", query), [{ request: shown.request.replace("[redacted]", "jdv@example.com") }, { request: "Jan en [redacted] in de zomer" }]);
  assert.deepEqual(asked, [{ ...query, fields: "request,caller" }]);
  assert.equal((await list("GET /tas/api/incidents", { fields: "request,caller" }))[0].caller.dynamicName, "[redacted]");
  assert.equal(asked[0].fields, "request,caller");

  const assets = await redaction({ fields: { asset: ["owner"] }, everywhere: ["asset"] }).apply(async ({ query }) => ({
    status: 200, ok: true, headers: json, data: { columns: query.fields.split(",").map(fieldName => ({ fieldName })), dataSet: [Object.fromEntries(query.fields.split(",").map(name => [name, { name: "Laptop van Jan de Vries", owner: "Jan de Vries" }[name]]))] }
  }))({ operation: "GET /tas/api/assetmgmt/assets", query: { fields: "name" } });
  assert.deepEqual(assets.data, { columns: [{ fieldName: "name" }], dataSet: [{ name: "Laptop van [redacted]" }] });

  // Some lists leave fields out by themselves. Then it's asked for apart, and has to be about the same records.
  const change = (id, more) => ({ status: 200, ok: true, headers: json, data: { results: [{ id, ...more }] } });
  const changes = other => list("GET /tas/api/operatorChanges", undefined, query => query ? change(other, { requester: { name: "Jan de Vries" } }) : change("1", { briefDescription: "Laptop van Jan" }));
  assert.deepEqual(await changes("1"), { results: [{ id: "1", briefDescription: "Laptop van [redacted]" }] });
  assert.deepEqual(asked, [undefined, { fields: "id,requester.name" }]);
  await assert.rejects(changes("2"), /TOPdesk didn't return what to look for/);
  await assert.rejects(list("GET /tas/api/operatorChanges", undefined, query => query ? { ok: false, headers: json } : change("1", { briefDescription: "x" })), /TOPdesk didn't return what to look for/);

  // Requesters never get the caller's e-mail address, and knowledge items have other names in a request.
  const wanted = async (operation, type, field) => {
    asked.length = 0;
    await redaction({ fields: { [type]: [field] }, everywhere: [type] }).apply(async ({ query }) => {
      asked.push(query?.fields);
      return { status: 200, ok: true, headers: json, data: [{ number: "1" }] };
    })({ operation });
    return asked.slice(1);
  };
  assert.deepEqual(await wanted("GET /tas/api/requester/incidents", "incident", "caller.email"), []);
  assert.deepEqual(await wanted("GET /services/knowledge-base-v1/knowledgeItems", "knowledgeItem", "translation.content.title"), ["id,title"]);

  // A report can have several types of record in it, and only some of them spread.
  const report = { fields: { incident: ["externalNumber"], person: ["email"] }, everywhere: ["person"] };
  assert.deepEqual(await hidden(report, { externalNumber: "EXT-1", email: "jdv@example.com", text: "EXT-1 van jdv@example.com" }, { operation: "GET /services/reporting/v2/odata/Incidents" }),
    { externalNumber: "[redacted]", email: "[redacted]", text: "EXT-1 van [redacted]" });
});

test("an answer can't get around the rules in another format or under another name", async () => {
  const rules = { fields: { incident: ["title"], person: ["email"], knowledgeItem: ["title"] }, texts: ["bsn"] };
  // Base64 on request would hide the text. A real file can't be checked, and fields are only found in JSON.
  assert.deepEqual((await answer(rules, {}, { binary: true })).asked, [{ operation: incident }]);
  assert.equal((await answer({ fields: { person: ["email"] } }, {}, { binary: true })).asked[0].binary, true);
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
  assert.equal((await answer({}, {}, update)).asked.length, 1);
});

test("what would hide nothing or everything isn't saved", () => {
  for (const [type, field] of [["incident", "caller.emial"], ["incident", "email"], ["incident", "_links"], ["nothing", "email"], ["asset", "a b"], ["asset", "unid"]]) {
    assert.match(fieldProblem(type, [field]), /There's no field/, type + " " + field);
  }
  assert.equal(fieldProblem("incident", ["caller.email", "request", "optionalFields2.text5"]), null);
  assert.equal(fieldProblem("asset", ["serial-nr", "@assignments"]), null);
  for (const [rules, problem] of [[{ texts: ["nothing"], patterns: [] }, /Choose what/], [{ texts: [], patterns: [], words: ["a"] }, /Enter words of 2/],
    [{ texts: [], patterns: [], words: ["--"] }, /with a letter/], [{ texts: [], patterns: [], codeLength: 3 }, /from 12 to 100/], [{ texts: [], patterns: [], codeLength: NaN }, /from 12/], [{ texts: [], patterns: ["x*"] }, /matches nothing/], [{ texts: [], patterns: ["a", "(?=x)"] }, /isn't a pattern/]]) {
    assert.match(textProblem(rules), problem);
  }
  assert.equal(textProblem({ texts: ["bsn"], patterns: ["(?i)dossier \\d+"] }), null);
  // Only TOPdesk's lists have these.
  assert.equal(fieldProblem("changeActivity", ["externalNumber"]), null);
  assert.match(fieldProblem("person", ["next"]), /There's no field/);
  // The fields to choose from start with people's details, also those that only operators get to see.
  const [{ label, whole, fields }] = recordFields.incident.groups;
  assert.deepEqual([label, whole, fields.slice(0, 4).map(({ field }) => field)],
    ["Caller", "caller", ["caller.dynamicName", "caller.email", "caller.mobileNumber", "caller.phoneNumber"]]);
  assert.equal(recordFields.incident.groups[1].whole, "callerBranch");
  assert.equal(recordFields.person.groups[0].label, "Names and contact details");
});

test("everything TOPdesk can answer in a record can be hidden, in part or as a whole", () => {
  const types = Object.keys(recordFields).filter(type => type !== "asset");
  for (const type of types) {
    const own = new Set(recordFields[type].groups.flatMap(({ whole, fields }) => [whole, ...fields.map(({ field }) => field)]).concat(recordFields[type].tabs.map(({ field }) => field)));
    const reads = operations.filter(operation => operation.startsWith("GET ") && typeOf(operation) === type && /(\/(id\/|number\/)?\{\w+\}|\/[a-zA-Z]+)$/.test(operation) && operation.split("/").length <= 7);
    const check = (fields, path) => {
      for (const [name, { fields: parts }] of Object.entries(fields)) {
        const here = [...path, name];
        if (/^[_@]/.test(name) || own.has(here.join("."))) continue;
        assert.ok(parts, type + " has no way to hide " + here.join("."));
        check(parts, here);
      }
    };
    const detail = lookup(reads.find(operation => /\{\w+\}$/.test(operation)));
    const fields = answerFields(detail);
    check(fields.results?.fields ?? fields.item?.fields ?? fields, []);
  }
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
  const redactionPage = environment.tenantPath + "/redaction";
  const save = (path, fields, session = ada) => post(redactionPage + path, session, fields);
  const run = async (name, args) => {
    const { content: [{ text }], isError } = await use({ "X-Topdesk-Connection-Token": environment.token }, name, args);
    return isError ? text : JSON.parse(text);
  };
  const about = async () => (await (await rpc({ "X-Topdesk-Connection-Token": environment.token }, "initialize",
    { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Test", version: "1" } })).json()).result.instructions;

  assert.ok((await save("", { texts: "bsn" }, bo)).status >= 400);
  assert.equal((await save("/incident", { fields: "caller.emial" })).status, 400);
  assert.equal((await run("get_incident", { number: item.number })).data.caller.email, "bo@example.com");
  assert.doesNotMatch(await about(), /redacted/);
  assert.equal((await save("", { texts: "bsn", countries: "NL" })).status, 303);
  assert.equal((await save("/incident", { fields: "caller.email" })).status, 303);
  assert.equal((await save("/knowledgeItem", { fields: "translation.content.title" })).status, 303);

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

  await save("/knowledgeItem", { fields: "urls.operator" });
  assert.equal("url" in (await run("find_knowledge_items", { query: "zandkasteel" })).results[0], false);

  const names = async () => (await page(redactionPage, ada)).html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  assert.match(await names(), /Incidents Caller e-mail/);
  assert.equal((await save("/incident", { fields: "caller.phoneNumber" })).status, 303);
  assert.equal((await run("get_incident", path)).data.caller.email, "bo@example.com");
  await save("", { texts: "emailName" });
  assert.equal((await run("get_incident", path)).data.caller.email, "[redacted]@example.com");
  assert.match(await about(), /only see the domain/);
  assert.match(await names(), /E-mail addresses[^]*Show the domain/);
  await save("", [["texts", "bsn"], ["countries", "DE"], ["countries", "NL"]]);
  assert.match((await page(redactionPage, ada)).html, /Germany, Netherlands/);
  assert.equal((await save("", { texts: "bsn", countries: "XX" })).status, 400);
  await save("", { texts: "code", codeLength: "30", words: "BSN\r\n\r\n zandkasteel " });
  assert.equal((await run("get_incident", path)).data.request, "[redacted] 123456782");
  const textPage = (await page(redactionPage, ada)).html;
  assert.match(textPage, /name="codeLength"[^>]*value="30"|value="30"[^>]*name="codeLength"/);
  assert.match(textPage, />\s*BSN\nzandkasteel<\/textarea>/);
  assert.equal((await save("", { texts: "code", codeLength: "3" })).status, 400);
  await save("/incident", { fields: "caller.dynamicName", everywhere: "on" });
  assert.match((await page(redactionPage + "/incident", ada)).html, /name="everywhere"/);
  item.request = "Groeten, Bo";
  assert.equal((await run("list_incidents", { query: "number==1" })).data[0].request, "Groeten, [redacted]");
  // Also with all of the caller and the ticket's ID hidden, agents can find it and work with it.
  await save("/incident", [["fields", "caller"], ["fields", "id"]]);
  assert.match(await names(), /Incidents Caller, ID/);
  const bare = (await run("get_incident", path)).data;
  assert.deepEqual([bare.caller, bare.id, bare.number], ["[redacted]", "[redacted]", item.number]);
  assert.deepEqual((await run("execute", { code: script.replace("data.caller.email + data.request", "data.caller + data.id") })), Array(2).fill("[redacted][redacted]"));
  asked.length = 0;
  assert.equal((await run("list_incidents", { query: "caller.dynamicName==Bo" })).data[0].caller, "[redacted]");
  assert.match(asked[0], /query=caller\.dynamicName==Bo/);
  await save("/incident", { fields: "caller.phoneNumber" });
  await save("", {});
  assert.equal((await run("get_incident", path)).data.request, item.request);
  assert.match((await page(org + "/log", ada)).html.replace(/<[^>]+>/g, " "), /hid caller\.dynamicName, their values in other fields; [^]*hid Keys and other long codes from 30 characters, \u201cBSN\u201d, \u201czandkasteel\u201d; [^]*hid E-mail addresses, except the domain; shows Social security and ID numbers \(Netherlands\) again[^]*hid caller\.phoneNumber; shows caller\.email again[^]*hid Social security and ID numbers \(Netherlands\)/);

  // They go with the environment.
  await post(environment.tenantPath + "?/delete", ada, {});
  const again = await addEnvironment({ mode: "account", scopes: ["incidents.read"] });
  assert.doesNotMatch((await page(again.tenantPath, ada)).html, /Hidden from agents/);
});

test("admins only see the modules that TOPdesk has and agents can read", async t => {
  const refused = { "/tas/api/operationalActivities": 404, "/tas/api/visitors": 403, "/tas/api/reservations": 500 };
  const asked = [];
  const { ada, org, page, post, addEnvironment } = await organisation(t, async (request, url) => {
    asked.push(url.pathname);
    if (url.pathname.endsWith("/assetmgmt/fields")) {
      const stock = url.searchParams.get("resourceCategory") === "stock";
      return Response.json({ fields: [
        { id: "serial", label: "Serial number", inUse: !stock }, { id: "shelf", label: "Shelf", inUse: stock }, { id: "old", label: "Unused", inUse: false }
      ] });
    }
    return Response.json([], { status: refused[url.pathname] ?? 200 });
  });
  const areas = ["incidents", "operational-activities", "visitors", "reservations", "assets"];
  const environment = await addEnvironment({ mode: "account", scopes: areas.map(area => area + ".read") });
  const redaction = environment.tenantPath + "/redaction";
  const listed = async () => {
    const { html } = await page(redaction, ada);
    const links = part => Array.from(part.matchAll(/redaction\/(\w+)"/g), match => match[1]);
    const [there, missing = ""] = html.split("Not available to agents here");
    return [links(there), links(missing)];
  };
  // Without a scope a module isn't asked for. One that failed may still be there.
  const others = ["change", "changeActivity", "operationalActivity", "knowledgeItem", "service", "visitor", "person", "personGroup", "operator", "operatorGroup", "branch", "location"];
  assert.deepEqual(await listed(), [["incident", "asset", "reservation"], others]);
  assert.ok(!asked.some(path => /operatorChanges|persons/.test(path)));

  // It asks again until every module gave a clear answer, and then remembers that.
  refused["/tas/api/reservations"] = 403;
  assert.deepEqual((await listed())[0], ["incident", "asset"]);
  asked.length = 0;
  await listed();
  assert.deepEqual(asked, []);

  const { html } = await page(redaction + "/asset", ada);
  assert.match(html, /Serial number/);
  assert.match(html, /Shelf/);
  assert.doesNotMatch(html, /Unused/);
  // What's hidden stays in sight.
  assert.equal((await post(redaction + "/visitor", ada, { fields: "visitor.email" })).status, 303);
  assert.deepEqual((await listed())[0], ["incident", "asset", "visitor"]);
  assert.equal((await page(org + "/environments/acme.topdesk.net/redaction/nothing", ada)).status, 404);
});
