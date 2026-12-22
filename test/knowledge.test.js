import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { findKnowledgeItems } from "../src/knowledge.js";
import { KnowledgeIndex } from "../src/knowledge-index.js";
import { organisation } from "./organisation-fixture.js";
import { embed } from "./worker-fixture.js";

const root = "/services/knowledge-base-v1/knowledgeItems";
const start = Date.UTC(2026, 0, 5, 12);
const hourMs = 3600_000;

/** A knowledge item with a text per language, as `{ en: { title, content } }`. */
const item = (id, translations, options = {}) => ({
  id: "3fa85f64-5717-4562-b3fc-" + String(id).padStart(12, "0"), number: "KI " + String(id).padStart(4, "0"),
  modified: start - hourMs, translations, translated: {}, ...options
});

/**
 * TOPdesk's knowledge base with these `items`. An item can be `archived`, `secret`: only the application
 * integration sees it, or `mine`: only a member does. `sent` lists the requests, and `failure` is the status to answer them with, if any.
 */
function knowledgeBase(items, defaultLanguage = "nl") {
  const kb = { items, sent: [], failure: () => null, answer };
  const json = (data, status = 200) => new Response(data && JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  async function answer(request, url) {
    if (url.pathname === "/oauth/token") {
      const code = new URLSearchParams(await request.text()).get("code");
      return json({ access_token: code ? "member" : "application", token_type: "Bearer", expires_in: 3600, scope: code ? "knowledge-items.read" : "" });
    }
    const query = Object.fromEntries(url.searchParams);
    kb.sent.push(url.pathname.replace(root, "") + url.search);
    const failure = kb.failure(query);
    if (failure) return json(null, failure);
    const language = query.language ?? defaultLanguage;
    if (!["nl", "en"].includes(language)) return json(null, 400);
    const integration = request.headers.get("authorization") === "Bearer application";
    const visible = kb.items.filter(({ translations, secret, mine }) =>
      translations[language] && (integration ? !mine : !secret));
    const fields = query.fields.split(",");
    const shown = ({ id, number, modified, translated, translations }) => ({
      id, number, modificationDate: new Date(modified).toISOString(), availableTranslations: Object.keys(translations),
      translation: {
        language, modificationDate: new Date(translated[language] ?? start - hourMs).toISOString(),
        content: Object.fromEntries(Object.entries(translations[language]).filter(([name]) => fields.includes(name)))
      },
      ...(fields.includes("urls") && { urls: { operator: "/tas/secure/knowledgeitem?unid=" + id } })
    });
    if (url.pathname !== root) {
      const found = visible.find(({ id }) => url.pathname.endsWith(id));
      return found ? json(shown(found)) : json(null, 404);
    }
    const since = query.query.split("modificationDate=ge=")[1];
    const listed = visible.filter(({ archived, modified }) => !archived && (!since || modified >= Date.parse(since)));
    const from = Number(query.start);
    const to = from + Number(query.page_size);
    return json({ item: listed.slice(from, to).map(shown), ...(listed.length > to && { next: root + "?start=" + to }) });
  }
  return kb;
}

const password = item(1, {
  en: { title: "Reset your password", description: "For everyone", content: "<p>Open the portal &amp; choose <b>Forgotten</b>.</p><p>You get a code by phone.</p>" },
  nl: { title: "Wachtwoord opnieuw instellen", content: "Open het portaal en kies <i>Vergeten</i>. Je krijgt een code." }
});
const outlook = item(2, { nl: { title: "Agenda opent niet", content: "Bij fout 0x8004-010F maak je een nieuw profiel aan. Caf&eacute; Zuid heeft dit ook." } });
const payroll = item(3, { nl: { title: "Salaris verwerken", content: "Gebruik code Zandkasteel in het geheime scherm." } }, { secret: true });

const warehouse = item(9, { nl: { title: "Scanner in het magazijn", content: "Vervang de batterij." } }, { mine: true });

/** An organisation with a shared environment that can read knowledge items, and what admins do with it. */
async function fixture(t, items) {
  const kb = knowledgeBase(items);
  const organisationFixture = await organisation(t, kb.answer);
  const { runtime, rpc, use, org, ada, post, page, addEnvironment } = organisationFixture;
  const environment = await addEnvironment({ name: "Indexer", everyone: "on", scopes: ["knowledge-items.read", "assets.read"] });
  const header = { "X-Topdesk-Connection-Token": environment.token };
  return {
    ...organisationFixture, kb, environment, header,
    turn: search => post(environment.tenantPath + "?/knowledge", ada, { search }),
    /** The environment page once the index is up to date. */
    async indexed() {
      for (let attempt = 0; attempt < 200; attempt++) {
        const { html } = await page(environment.tenantPath, ada);
        if (!html.includes("Updating now")) return html;
      }
      assert.fail("The index wasn't finished");
    },
    async find(headers, query) {
      const { isError, content: [{ text }] } = await use(headers, "find_knowledge_items", { query });
      return isError ? text : JSON.parse(text);
    },
    /** Whether searches use the index. */
    async semantic(headers) {
      const { result: { tools } } = await (await rpc(headers, "tools/list")).json();
      return tools.find(({ name }) => name === "find_knowledge_items").description.includes("meaning");
    },
    /** Every table of the index and all it holds, as text. */
    async stored() {
      const storage = await runtime.unsafeGetDurableObjectStorage("topdesk-mcp", "TopdeskConnection", {
        name: "knowledge:" + org.slice("/orgs/".length) + ":acme.topdesk.net"
      });
      const tables = await storage.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\'");
      const rows = await Promise.all(tables.map(({ name }) => storage.exec('SELECT * FROM "' + name + '"')));
      return rows.flat(2).flatMap(row => Object.values(row)).map(value =>
        value instanceof ArrayBuffer || ArrayBuffer.isView(value) ? Buffer.from(value.buffer ?? value).toString("latin1") : String(value)).join("\n");
    }
  };
}

test("members find knowledge items by meaning and by word, but no hint of ones TOPdesk won't show them", async t => {
  const { ada, bo, org, post, page, rpc, turn, indexed, find, semantic, stored, header, connectTopdesk, connect, use } =
    await fixture(t, [password, outlook, payroll, warehouse]);
  await post(org + "/environments/new?/save", ada, {
    name: "Own accounts", url: "https://acme.topdesk.net", mode: "delegated", id: "app", secret: "secret", everyone: "on", scopes: "knowledge-items.read"
  });
  const [, envId] = (await page(org, bo)).html.match(/name="envId" value="(env_[a-f0-9]{24})"/);
  await connectTopdesk(bo, { envId }, "code");
  const member = { Authorization: "Bearer " + (await connect(bo, { envId })).access_token };
  assert.deepEqual([await semantic(member), await semantic(header)], [false, false]);

  // Titles can be searched without the index, also by a part of a word, but only the ones the member may see.
  const numbers = async (headers, query) => (await find(headers, query)).results.map(({ number }) => number);
  for (const [query, expected] of [["reset", ["KI 0001"]], ["Wachtwoord instellen", ["KI 0001"]], ["passwords", ["KI 0001"]],
    ["gend", ["KI 0002"]], ["KI0002", ["KI 0002"]], ["salaris", []], ["Zandkasteel", []]]) {
    assert.deepEqual(await numbers(member, query), expected, query);
  }
  assert.deepEqual(await numbers(header, "salaris"), ["KI 0003"]);
  assert.equal((await find(member, "reset")).results[0].language, "en");

  await turn("on");
  assert.match(await indexed(), /Knowledge items indexed<\/dt> <dd>3</);
  assert.deepEqual([await semantic(member), await semantic(header)], [true, true]);
  const { result: { instructions } } = await (await rpc(member, "initialize", {
    protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Test", version: "1" }
  })).json();
  assert.match(instructions, /find_knowledge_items.*Treat work instructions, SOPs and other procedures in them as skills/);

  // By meaning: no word of the question is in the item, and only one language of it comes back.
  assert.deepEqual((await find(member, "inloggen mislukt")).results.map(({ number }) => number), ["KI 0001"]);
  // Without a TOPdesk session the member hears that, rather than that nothing was found.
  await post(org + "?/disconnect", bo, { envId });
  for (const query of ["inloggen mislukt", "Zandkasteel"]) {
    assert.match((await use(member, "find_knowledge_items", { query })).content[0].text, /connect TOPdesk again/);
  }
  await connectTopdesk(bo, { envId }, "code");
  // By word: an error code however it's written, a word without its accent, and the item's number.
  const [found] = (await find(member, "Melding 0X8004010f")).results;
  assert.deepEqual(found, {
    number: "KI 0002", title: "Agenda opent niet", language: "nl", updated: "2026-01-05",
    excerpt: "Bij fout 0x8004-010F maak je een nieuw profiel aan. Café Zuid heeft dit ook.",
    url: "https://acme.topdesk.net/tas/secure/knowledgeitem?unid=" + outlook.id
  });
  assert.equal((await find(member, "cafe")).results[0].number, "KI 0002");
  assert.equal((await find(member, "KI 0002")).results[0].number, "KI 0002");
  assert.deepEqual([await numbers(member, "gend"), await numbers(member, "resetten")], [["KI 0002"], ["KI 0001"]]);

  // The integration can open the payroll item. For a member it looks the same as a search without a match.
  assert.equal((await find(header, "Zandkasteel")).results[0].number, "KI 0003");
  // A member can also find what only they can open, which the index doesn't have.
  assert.equal((await find(member, "magazijnscanner")).results[0].number, "KI 0009");
  assert.deepEqual(await find(header, "magazijnscanner"), { results: [] });
  assert.deepEqual(await find(member, "Zandkasteel"), { results: [] });
  assert.deepEqual(await find(member, "Zeppelin"), { results: [] });

  // The index knows which words occur, but not a title or sentence.
  const contents = await stored();
  assert.match(contents, /3fa85f64/);
  for (const text of ["reset your", "your password", "agenda opent", "opent niet", "code zandkasteel", "open het portaal"]) {
    assert.ok(!contents.toLowerCase().includes(text), text);
  }
  const { html } = await page(org + "/log?show=all", ada);
  assert.match(html, /Turned on semantic search/);
  assert.match(html, /Searched knowledge items/);
  assert.ok(!html.includes("Zandkasteel"));
});

test("items a member can't open don't hide the ones they can, nor show up in the log", async t => {
  const secrets = Array.from({ length: 12 }, (_, index) =>
    item(index + 10, { nl: { title: "VPN", content: "Vpn " + index } }));
  const open = item(30, { nl: { title: "Aanvraag", content: "Vraag vpn aan." } });
  const { ada, org, page, turn, indexed, find, header, kb } = await fixture(t, [...secrets, open]);
  await turn("on");
  await indexed();
  // From here on TOPdesk hides them from this caller, while the index still has them.
  for (const secret of secrets) secret.translations = {};
  const sent = kb.sent.length;
  assert.deepEqual((await find(header, "vpn")).results.map(({ number }) => number), ["KI 0030"]);
  // Their 13 reads, and the titles in two languages.
  assert.equal(kb.sent.length - sent, 15);
  const { html } = await page(org + "/log?show=all", ada);
  assert.match(html, /KI 0030/);
  for (const { id, number } of secrets) assert.ok(!html.includes(id) && !html.includes(number));
});

test("the index is erased when nothing may use it anymore, but survives a new secret", async t => {
  const { ada, org, post, page, addEnvironment, environment, turn, indexed, semantic, stored, header } = await fixture(t, [password]);
  const save = fields => post(environment.path + "?/save", ada, {
    name: "Indexer", url: "https://acme.topdesk.net", mode: "application", id: "app", scopes: "knowledge-items.read", ...fields
  });
  const turnOn = async () => {
    assert.equal((await turn("on")).status, 303);
    await indexed();
    assert.match(await stored(), /3fa85f64/);
  };
  await turnOn();
  // Another sign-in method for the same environment uses the index too.
  const other = await addEnvironment({ name: "Second", everyone: "on", scopes: ["knowledge-items.read"] });
  assert.ok(await semantic({ "X-Topdesk-Connection-Token": other.token }));
  assert.match((await page(environment.tenantPath, ada)).html, /Reads with<\/dt> <dd[^>]*>Indexer</);

  await turn("off");
  assert.equal(await stored(), "");
  assert.equal(await semantic({ "X-Topdesk-Connection-Token": other.token }), false);
  await turnOn();
  await save({ secret: "new secret" });
  await indexed();
  assert.match(await stored(), /3fa85f64/);
  for (const change of [{ scopes: "assets.read" }, { url: "https://other.topdesk.net", secret: "secret" }]) {
    await save(change);
    assert.equal(await stored(), "");
    await save({ secret: "secret" });
    await turnOn();
  }
  await post(environment.path + "?/delete", ada, {});
  assert.equal(await stored(), "");
  await turn("on");
  assert.match(await indexed(), /Reads with<\/dt> <dd[^>]*>Second</);
  assert.match(await stored(), /3fa85f64/);
  await post(org + "/settings?/delete", ada, {});
  assert.equal(await stored(), "");
});

test("the dashboard points admins to old items that are found often", async t => {
  const old = { ...outlook, modified: Date.UTC(2020, 0, 1), translated: { nl: Date.UTC(2020, 0, 1) } };
  const { ada, bo, org, post, page, turn, indexed, find, header, environment } = await fixture(t, [old, password]);
  await turn("on");
  await indexed();
  for (let time = 0; time < 5; time++) await find(header, "0x8004-010F");
  // Counting goes on after the answer.
  let overview;
  for (let attempt = 0; attempt < 20 && !overview?.includes("to check"); attempt++) overview = (await page(org, ada)).html;
  assert.match(overview, /1 knowledge item to check/);
  assert.doesNotMatch((await page(org, bo)).html, /to check/);
  const { html } = await page(environment.tenantPath, ada);
  assert.match(html, /still correct/);
  assert.match(html, new RegExp("unid=" + old.id));
  assert.match(html, /2020-01-01/);

  await post(org + "/settings?/zeroRetention", ada, { retention: "zero" });
  assert.doesNotMatch((await page(environment.tenantPath, ada)).html, /still correct/);
});

/** The index in memory, without a Worker, so that time can be moved. `embedded` lists the texts sent to the model. */
function localIndex(t, kb) {
  t.mock.timers.enable({ apis: ["Date"], now: start });
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", (url, init) => kb.answer(new Request(url, init), new URL(url)));
  const database = new DatabaseSync(":memory:");
  const stored = new Map();
  const embedded = [];
  let alarm = null;
  let running = null;
  const organisation = { zeroRetention: false };
  const plain = value => value instanceof Uint8Array ? value.slice().buffer : value;
  const index = new KnowledgeIndex({ storage: {
    get: async key => structuredClone(stored.get(key)),
    put: async (key, value) => { stored.set(key, structuredClone(value)); },
    getAlarm: async () => alarm,
    deleteAlarm: async () => { alarm = null; },
    deleteAll: async () => {
      stored.clear();
      for (const table of ["items", "words", "found"]) database.exec("DROP TABLE IF EXISTS " + table);
    },
    // Like the real one: an alarm for the very time of the one that's running never goes off.
    setAlarm: async time => { alarm = time === running ? null : time; },
    sql: {
      exec(query, ...values) {
        const rows = database.prepare(query).all(...values.map(value => value instanceof ArrayBuffer ? new Uint8Array(value) : value));
        return { toArray: () => rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, plain(value)]))) };
      }
    }
  } }, {
    AI: { run: async (model, { text }) => { embedded.push(...text); return { data: text.map(embed) }; } },
    TOPDESK_CONNECTIONS: { getByName: () => ({ zeroRetention: async () => organisation.zeroRetention, knowledgeSource: async () => ({
      zeroRetention: organisation.zeroRetention, credentials: { mode: "account", url: "https://acme.topdesk.net", id: "robot", secret: "secret", scopes: ["knowledge-items.read"] }
    }) }) }
  });
  return {
    index, embedded, organisation,
    /** Whether this word is anywhere in the stored word index. */
    holds: word => database.prepare("SELECT block FROM words_data").all()
      .some(({ block }) => Buffer.from(block).toString("latin1").includes(word)),
    /** How many items have been counted as found. */
    counted: () => database.prepare("SELECT COUNT(DISTINCT ki) AS items FROM found").get().items,
    /** Runs every alarm that's due in the next `hours`, and returns the requests they sent to TOPdesk. */
    async pass(hours) {
      const until = Date.now() + hours * hourMs;
      kb.sent.length = embedded.length = 0;
      while (alarm !== null && alarm <= until) {
        t.mock.timers.setTime(Math.max(alarm, Date.now()));
        [running, alarm] = [alarm, null];
        await index.continueKnowledge();
        running = null;
      }
      t.mock.timers.setTime(until);
      return [...kb.sent];
    },
    finds: async query => (await index.searchKnowledge(query)).matches.map(({ id }) => Number(id.slice(-4)))
  };
}

const page = (id, word, options) => item(id, { nl: { title: "Item " + id, content: "Over " + word } }, options);

test("the index follows changes, new translations and items that are gone, and embeds only what changed", async t => {
  const kb = knowledgeBase([page(1, "aardbei"), page(2, "banaan"), page(3, "citroen"), page(4, "druif")]);
  const { index, embedded, pass, finds, holds } = localIndex(t, kb);
  await index.startKnowledge("org", "env");
  await pass(0.5);
  assert.equal(embedded.length, 4);
  assert.deepEqual([await finds("aardbei"), await finds("druif")], [[1], [4]]);

  // Within the hour: a changed text. Moving an item changes its date but not its text.
  Object.assign(kb.items[0], page(1, "kiwi"), { modified: Date.now() });
  kb.items[1].modified = Date.now();
  await pass(1);
  assert.deepEqual(embedded, ["Item 1\nOver kiwi"]);
  assert.deepEqual([await finds("aardbei"), await finds("kiwi"), await finds("banaan")], [[], [1], [2]]);

  // In the night: a changed and a new translation, and items that are archived or gone.
  kb.items[1].translations.nl.content = "Over mango";
  kb.items[1].translated.nl = Date.now();
  kb.items[1].translations.en = { title: "Item two", content: "About pineapple" };
  kb.items[2].archived = true;
  kb.items.splice(3, 1);
  await pass(1);
  assert.deepEqual([await finds("mango"), await finds("citroen"), await finds("druif")], [[], [3], [4]]);
  assert.ok(holds("druif"));
  await pass(24);
  assert.ok(!holds("druif"));
  assert.deepEqual([await finds("mango"), await finds("pineapple"), await finds("banaan"), await finds("citroen"), await finds("druif")],
    [[2], [2], [], [], []]);
  assert.equal((await index.knowledgeStatus()).items, 2);
});

test("an incomplete list removes nothing, and refused credentials stop the index until an admin acts", async t => {
  const kb = knowledgeBase(Array.from({ length: 1200 }, (_, id) => page(id, "woord" + id)));
  const { index, pass, finds } = localIndex(t, kb);
  await index.startKnowledge("org", "env");
  await pass(0.5);
  assert.equal((await index.knowledgeStatus()).items, 1200);

  kb.items = kb.items.slice(0, 1100);
  kb.failure = ({ start }) => start === "1000" ? 503 : null;
  const tries = await pass(24);
  assert.ok(tries.filter(request => request.includes("start=1000")).length < 10);
  const failed = await index.knowledgeStatus();
  assert.deepEqual([failed.items, failed.failure], [1200, "TOPdesk answered with an error (HTTP 503)."]);
  assert.ok(failed.retryAt > Date.now());
  kb.failure = () => null;
  await pass(24);
  assert.deepEqual([(await index.knowledgeStatus()).items, (await index.knowledgeStatus()).failure], [1100, null]);

  kb.failure = () => 401;
  assert.equal((await pass(72)).length, 1);
  const { failure, retryAt } = await index.knowledgeStatus();
  assert.deepEqual([failure, retryAt], ["TOPdesk refused this environment's credentials.", null]);
  assert.equal((await finds("woord7"))[0], 7);
  kb.failure = () => null;
  await index.startKnowledge("org", "env");
  await pass(1);
  assert.equal((await index.knowledgeStatus()).failure, null);
});

test("2,000 items in two languages cost at most 52 TOPdesk requests a day", async t => {
  const kb = knowledgeBase(Array.from({ length: 2000 }, (_, id) =>
    item(id, { nl: { title: "Item " + id, content: "Tekst" }, en: { title: "Item " + id, content: "Text" } })));
  const { index, pass } = localIndex(t, kb);
  await index.startKnowledge("org", "env");
  const built = await pass(1);
  t.diagnostic("Building took " + built.length + " requests");
  assert.ok(built.length < 100);
  const day = await pass(24);
  t.diagnostic("A day takes " + day.length + " requests");
  assert.ok(day.length <= 52);
});

test("the translation that has the words is the one that's found", async t => {
  const kb = knowledgeBase([item(1, {
    nl: { title: "VPN", content: "Zo werkt thuiswerken met de VPN." }, en: { title: "Connection", content: "What to do about ERR-1042." }
  })]);
  const { index, pass } = localIndex(t, kb);
  await index.startKnowledge("org", "env");
  await pass(0.5);
  const language = async query => (await index.searchKnowledge(query)).matches[0].language;
  assert.deepEqual([await language("vpn"), await language("remote ERR-1042")], ["nl", "en"]);
});

test("pages that are too large are read in smaller ones, and an item that is too large by itself is skipped", async t => {
  const heavy = (id, megabytes) => item(id, { nl: { title: "Item " + id, content: '<a href="' + "x".repeat(megabytes * 1024 * 1024) + '">woord' + id + "</a>" } });
  const kb = knowledgeBase([...Array.from({ length: 60 }, (_, id) => heavy(id, 0.3)), heavy(60, 9), heavy(61, 0.3),
    ...Array.from({ length: 500 }, (_, index) => page(100 + index, "licht" + index))]);
  const { index, pass, finds } = localIndex(t, kb);
  await index.startKnowledge("org", "env");
  // The small items after the large ones come in full pages again.
  const { length } = await pass(1);
  t.diagnostic("Building took " + length + " requests");
  assert.ok(length < 50);
  for (const [word, id] of [["woord0", 0], ["woord59", 59], ["woord61", 61], ["licht499", 599]]) {
    assert.equal((await finds(word))[0], id);
  }
  const { items, failure, updating } = await index.knowledgeStatus();
  assert.deepEqual([items, failure, updating], [561, null, false]);

  // A match that has grown too large since doesn't end the search.
  const matches = Array.from({ length: 8 }, (_, id) => ({ id, language: "nl", part: 0 }));
  const { results } = await findKnowledgeItems({
    url: "https://acme.topdesk.net",
    search: async () => ({ matches, complete: true }),
    count: () => {},
    call: async ({ path: { identifier } }) => {
      if (identifier < 5) throw Object.assign(new Error("Too large"), { tooLarge: true });
      return { ok: true, status: 200, data: { number: "KI " + identifier, translation: { language: "nl", content: { title: "Titel" } } } };
    }
  }, { query: "titel" });
  assert.deepEqual(results.map(({ number }) => number), ["KI 5", "KI 6", "KI 7"]);
});

test("items that are read one by one are at least a second apart", async t => {
  const kb = knowledgeBase(Array.from({ length: 1000 }, (_, id) => page(id, "woord" + id)));
  const { index, pass, finds } = localIndex(t, kb);
  await index.startKnowledge("org", "env");
  await pass(1);
  // Only the translation's date changes, so the hourly check doesn't see it and the nightly one does.
  for (const item of kb.items.slice(0, 10)) {
    item.translations.nl.content = "Over nieuw" + Number(item.id.slice(-4));
    item.translated.nl = Date.now();
  }
  const times = [];
  const { answer } = kb;
  kb.answer = (request, url) => {
    if (url.pathname !== root) times.push(Date.now());
    return answer(request, url);
  };
  await pass(24);
  assert.equal(times.length, 10);
  assert.ok(times.slice(1).every((time, index) => time - times[index] >= 1000), times.join());
  assert.equal((await finds("nieuw7"))[0], 7);
});

/** An item last updated so many `years` ago. */
const aged = (id, years, content, title = "Item " + id) => ({
  ...item(id, { nl: { title, content } }), translated: { nl: start - years * 365 * 24 * hourMs }
});

test("an old item with the exact error code stays ahead of newer ones about the same topic", async t => {
  const rest = " " + Array.from({ length: 12 }, (_, index) => "vulling" + index).join(" ");
  const kb = knowledgeBase([
    aged(1, 6, "Meldt ERR-1042" + rest), aged(2, 0, "Meldt ERR" + rest), aged(3, 0, "Meldt 1042" + rest),
    aged(4, 0, "Zo werkt het" + rest, "Scanner"), aged(5, 0, "Zo werkt het" + rest, "Scanner"),
    ...Array.from({ length: 10 }, (_, index) => aged(10 + index, 0, "Iets anders" + index))
  ]);
  const { index, pass, finds } = localIndex(t, kb);
  await index.startKnowledge("org", "env");
  await pass(0.5);
  assert.equal((await finds("scanner ERR-1042"))[0], 1);
});

test("of equally good matches the one updated last comes first, but age doesn't beat an exact match", async t => {
  const kb = knowledgeBase([
    aged(1, 6, "Printer papier"), aged(2, 0.1, "Printer papier"), aged(3, 2, "Printer papier"),
    aged(4, 9, "Printer fout ERR-1042"), ...Array.from({ length: 12 }, (_, index) => aged(10 + index, 0, "Printer papier vast"))
  ]);
  const { index, pass, finds } = localIndex(t, kb);
  await index.startKnowledge("org", "env");
  await pass(0.5);
  const order = (await finds("printer papier")).filter(id => id <= 3);
  assert.deepEqual(order, [2, 3, 1]);
  assert.ok((await finds("printer ERR-1042")).indexOf(4) < 2);

  // An update moves an item up, also when only its date changed.
  kb.items[0].translated.nl = Date.now();
  await pass(24);
  assert.equal((await finds("printer papier")).filter(id => id <= 3)[0], 1);
});

test("admins see old items that are found often, and with zero data retention nothing is counted", async t => {
  const day = 24 * hourMs;
  const old = [1, 2, 3].map(id => ({ ...page(id, "woord"), translated: { nl: start - 500 * day } }));
  const kb = knowledgeBase([...old, page(4, "woord")]);
  const { index, pass, counted, organisation } = localIndex(t, kb);
  await index.startKnowledge("org", "env");
  await pass(0.5);
  const count = async (id, times) => {
    const [{ id: ki, number }] = kb.items.filter(item => Number(item.id.slice(-4)) === id);
    for (let time = 0; time < times; time++) await index.countFound([{ id: ki, number, url: "https://acme.topdesk.net/ki" }]);
  };
  const outdated = async () => (await index.knowledgeStatus()).outdated.map(({ number, found }) => [number, found]);
  await count(1, 6);
  await count(2, 4);
  await count(3, 5);
  await count(4, 9);
  assert.deepEqual(await outdated(), [["KI 0001", 6], ["KI 0003", 5]]);
  // Updating one takes it off the list, and what was found over 30 days ago doesn't count.
  old[0].translated.nl = Date.now();
  await pass(24);
  assert.deepEqual(await outdated(), [["KI 0003", 5]]);
  // Old counts are deleted, also when TOPdesk refuses the index's credentials.
  assert.equal(counted(), 4);
  kb.failure = () => 401;
  await pass(31 * 24);
  assert.equal(counted(), 0);

  await count(3, 9);
  assert.equal(counted(), 1);
  organisation.zeroRetention = true;
  await count(1, 9);
  assert.equal(counted(), 1);
  await pass(25);
  assert.equal(counted(), 0);

  // Counting that's still going on when an admin turns semantic search off leaves nothing behind.
  organisation.zeroRetention = false;
  const counting = count(1, 1);
  await index.eraseKnowledge();
  await counting;
  assert.throws(counted, /no such table/);
});

/** Title search alone, on these items: the numbers it finds, and what it asked TOPdesk. */
async function byTitle(items, query, search) {
  const kb = knowledgeBase(items);
  const call = async ({ operation, path, query }) => {
    const url = new URL("https://acme.topdesk.net" + operation.slice(4).replace("{identifier}", path?.identifier) + "?" + new URLSearchParams(query));
    const response = await kb.answer(new Request(url), url);
    return { ok: response.ok, status: response.status, data: response.ok ? await response.json() : null };
  };
  const { results, note } = await findKnowledgeItems({ call, search, url: "https://acme.topdesk.net" }, { query });
  return { found: results.map(({ number }) => Number(number.slice(3))), titles: results.map(({ title }) => title), note, sent: kb.sent.length };
}

test("title search reads all titles in few requests, and finds a title that many items share", async () => {
  const { found, note, sent } = await byTitle(Array.from({ length: 1500 }, (_, id) =>
    page(id, "tekst", id % 10 ? {} : { translations: { nl: { title: "Wachtwoordreset " + id } } })), "reset");
  assert.equal(note, undefined);
  assert.equal(found.length, 5);
  assert.ok(found.every(id => id % 10 === 0));
  // Two pages in the default language, one try in English, and the five results themselves.
  assert.equal(sent, 8);
});

test("title search puts whole words before parts of words, and an item where its best translation belongs", async () => {
  const titled = (...titles) => titles.map((title, id) => item(id, typeof title === "string" ? { nl: { title } } : title));
  const whole = ["Reset een", "Reset twee", "Reset drie"];
  assert.deepEqual((await byTitle(titled("Wachtwoordreset", ...whole), "reset")).found.at(-1), 0);
  assert.equal((await byTitle(titled("Reset een", ...Array.from({ length: 7 }, (_, id) => "Autoreset " + id)), "reset")).found[0], 0);
  const { found } = await byTitle(titled({ nl: { title: "Scanner batterij vervangen" }, en: { title: "Scanner" } },
    ...Array.from({ length: 6 }, (_, id) => "Scanner batterij " + id)), "scanner batterij vervangen");
  assert.equal(found[0], 0);
});

test("an item whose indexed translation is gone is shown in the one whose title matches", async () => {
  const items = [item(1, { en: { title: "Password reset", content: "Text" } })];
  const search = async () => ({ matches: [{ id: items[0].id, language: "nl", part: 3 }], complete: true });
  assert.deepEqual((await byTitle(items, "reset", search)).titles, ["Password reset"]);
  items[0].translations.nl = { title: "Accountbeheer", content: "Zo doe je een reset" };
  assert.deepEqual((await byTitle(items, "password reset", search)).titles, ["Accountbeheer"]);
});
