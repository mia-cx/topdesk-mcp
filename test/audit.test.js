import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { AuditLog } from "../src/audit-log.js";
import { audited } from "../src/audited.js";
import { connectionAccess } from "../src/scopes.js";
import { organisation } from "./organisation-fixture.js";

const dayMs = 24 * 3600_000;

/** The visible text of a page's table rows, one string per row. */
const rows = html => html.split(/<tr[ >]/).slice(2)
  .map(row => row.slice(row.indexOf(">") + 1).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());

test("admins read who did what through MCP and on the dashboard, without ticket contents", async t => {
  const { ada, bo, org, membership, post, page, addEnvironment, connect, use } = await organisation(t);
  const environment = await addEnvironment({ name: "Triage bot", everyone: "on" });
  const bearer = { Authorization: "Bearer " + (await connect(bo, environment)).access_token };
  const log = async (query = "") => rows((await page(org + "/log" + query, ada)).html);

  await use(bearer, "list_incidents", { query: "briefDescription==private-search" });
  await use(bearer, "update_incident", { number: "I 2612 001", body: { action: "private-text", closed: true } });
  await use(bearer, "execute", { code: "await call({operation:'POST /tas/api/incidents',body:{request:'private-text'}})" });
  await use(bearer, "create_incident", { dryRun: true, body: { briefDescription: "Preview" } });
  await use(bearer, "call", { operation: "PUT /tas/api/incidents/number/{number}/archive", path: { number: "I 2612 002" }, body: {} });
  await use({ "X-Topdesk-Connection-Token": environment.token }, "update_incident", { id: "42", body: { closed: true } });

  // The newest entries come first: a write names the person, client, record and changed fields.
  const changes = await log();
  assert.match(changes[0], /Header token.*42.*closed.*acme\.topdesk\.net as Triage bot.*Done/);
  assert.match(changes[1], /bo@example\.com Claude .*Archive.*I 2612 002.*Outside scopes/);
  assert.match(changes[2], /bo@example\.com Claude .*Create an Incident.*request.*Done/);
  assert.match(changes[3], /bo@example\.com Claude .*I 2612 001 action, closed.*Done/);
  assert.match(changes[4], /bo@example\.com .*Connected an MCP client/);
  assert.match(changes[5], /ada@example\.com .*Added a sign-in method Triage bot/);
  const everything = await log("?show=all");
  assert.equal(everything.length, changes.length + 1);
  assert.doesNotMatch(everything.join(), /private-|Preview/);

  // Dashboard changes are logged with what they changed.
  await post(environment.path + "?/access", ada, { userId: "user_BO", access: "none" });
  await post(org + "/members?/remove", ada, { membershipId: membership.id });
  const [removed, access] = await log();
  assert.match(removed, /ada@example\.com .*Removed a member bo@example\.com/);
  assert.match(access, /ada@example\.com .*Changed a member's access bo@example\.com for Triage bot no access.*acme\.topdesk\.net/);
});

test("only admins can open the audit log or change how long it's kept", async t => {
  const { ada, bo, org, post, page } = await organisation(t);
  const keep = async (session, days) => (await post(org + "/settings?/auditDays", session, { days })).status;
  assert.equal(await keep(bo, 30), 403);
  assert.equal(await keep(ada, 1), 400);
  assert.equal(await keep(ada, 365), 303);
  assert.match(rows((await page(org + "/log", ada)).html)[0], /Changed how long the audit log is kept 90 days to 365 days/);
  assert.equal((await page(org + "/log", bo)).status, 403);
  assert.doesNotMatch((await page(org, bo)).html, /Audit log/);
});

test("a change that can't be logged isn't sent", async () => {
  const sent = [];
  const call = audited(async args => { sent.push(args.operation); return { status: 200, ok: true }; },
    connectionAccess({ TOPDESK_ALLOW_WRITES: "true" }),
    { add() {}, start: () => Promise.reject(new Error("Log unavailable")), finish: () => assert.fail("Nothing was sent") });
  await assert.rejects(call({ operation: "POST /tas/api/incidents", body: {} }), /Log unavailable/);
  await call({ operation: "GET /tas/api/incidents" });
  assert.deepEqual(sent, ["GET /tas/api/incidents"]);
});

test("the log names a bulk operation's records and says when TOPdesk didn't finish it, but keeps file names out", async () => {
  const ids = Array.from({ length: 7 }, (_, index) => "00000000-0000-4000-8000-00000000000" + index);
  const logged = [];
  const call = answer => audited(async () => ({ status: 200, ok: true, data: answer }),
    connectionAccess({ TOPDESK_ALLOW_WRITES: "true" }),
    {
      add: entry => logged.push(entry.target),
      start: async entry => logged.push(entry.target),
      finish: (id, outcome, created) => logged.push(outcome, created)
    });
  const deletion = { operation: "POST /tas/api/assetmgmt/assets/delete", body: { unids: ids } };
  await call({ deleted: ids, failed: [] })(deletion);
  await call({ deleted: [], unauthorized: ids })(deletion);
  await call({ results: [{ number: "V 1" }, { number: "V 2" }] })({ operation: "POST /tas/api/visitors", body: { visitors: [{ name: "private" }] } });
  await call({})({ operation: "GET /tas/api/incidents/id/{id}/images/{fileName}", path: { id: "42", fileName: "private.png" } });
  const named = ids.slice(0, 5).join(", ") + " and 2 more";
  assert.deepEqual(logged, [named, "200", null, named, "incomplete", null, null, "200", "V 1, V 2", "42"]);
});

test("entries are paged, and deleted after 90 days or the period the organisation chose", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1) });
  const database = new DatabaseSync(":memory:");
  let alarm = null;
  const stored = new Map();
  const log = new AuditLog({ storage: {
    get: async key => stored.get(key),
    put: async (key, value) => { stored.set(key, value); },
    getAlarm: async () => alarm,
    setAlarm: async time => { alarm = time; },
    sql: {
      exec(query, ...values) {
        const rows = database.prepare(query).all(...values);
        return { toArray: () => rows };
      }
    }
  } });
  await log.recordAudit(Array.from({ length: 60 }, (_, index) => ({ action: "Old " + index })));
  assert.equal(alarm, Date.now() + dayMs);
  const first = await log.listAudit();
  assert.deepEqual([first.entries.length, first.entries[0].action], [50, "Old 59"]);
  const second = await log.listAudit({ before: first.older });
  assert.deepEqual([second.entries.length, second.entries.at(-1).action, second.older], [10, "Old 0", null]);

  // A read stored after a later write still comes before it in time.
  t.mock.timers.tick(60 * dayMs);
  await log.recordAudit([{ action: "New" }]);
  await log.recordAudit([{ action: "Earlier read", read: true, at: Date.now() - 1000 }]);
  assert.deepEqual((await log.listAudit({ reads: true })).entries.slice(0, 2).map(entry => entry.action), ["New", "Earlier read"]);
  t.mock.timers.tick(30 * dayMs);
  assert.deepEqual((await log.listAudit()).entries.map(entry => entry.action), ["New"]);
  await log.purgeAudit();
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM audit").get().count, 2);
  assert.equal(alarm, Date.now() + dayMs);
  // A longer period keeps the entry; a shorter one deletes it at once.
  await log.setAuditDays(180);
  t.mock.timers.tick(60 * dayMs);
  await log.purgeAudit();
  assert.deepEqual((await log.listAudit()).entries.map(entry => entry.action), ["New"]);
  alarm = null;
  await log.setAuditDays(30);
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM audit").get().count, 0);
  assert.equal(alarm, null);
});

test("a script that's still running can't change TOPdesk once its organisation is deleted, with or without a log", async t => {
  for (const retention of ["", "zero"]) {
    const sent = [];
    let release;
    const held = new Promise(resolve => { release = resolve; });
    const { ada, org, post, addEnvironment, use } = await organisation(t, async (request, url) => {
      if (url.pathname === "/oauth/token") return Response.json({ access_token: "app-token", expires_in: 3600 });
      sent.push(request.method);
      await held;
      return Response.json([]);
    });
    const environment = await addEnvironment({ name: "Triage bot", everyone: "on" });
    await post(org + "/settings?/zeroRetention", ada, { retention });
    const running = use({ "X-Topdesk-Connection-Token": environment.token }, "execute", { code: `
      await call({ operation: "GET /tas/api/operatorChanges" });
      return call({ operation: "POST /tas/api/operatorChanges", body: {} });` });
    while (!sent.length) await new Promise(resolve => setTimeout(resolve, 20));
    await post(org + "/settings?/delete", ada, {});
    release();
    assert.equal((await running).isError, true);
    assert.deepEqual(sent, ["GET"]);
  }
});
