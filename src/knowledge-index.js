import { createHash } from "node:crypto";
import { createClient } from "./client.js";
import { Fault } from "./fault.js";
import { contentFields, knowledgeList, knowledgeRead, modifiedFields } from "./knowledge.js";
import { embeddingTexts, matchesInPart, scoreByWords, textParts, wordWeights, words } from "./knowledge-text.js";
import { clientConfig, orgStore } from "./worker-connections.js";

const model = "@cf/baai/bge-m3";
const dimensions = 1024;
// The model takes 60,000 tokens per request, and a text has about 500.
const embeddingBatch = 50;

const minuteMs = 60_000;
const hourMs = 60 * minuteMs;
const dayMs = 24 * hourMs;
// The nightly list is due from 01:00 UTC.
const nightMs = hourMs;
// Recent changes are asked for with some overlap, because clocks differ.
const overlapMs = 5 * minuteMs;
const maxBackoffMs = 6 * hourMs;

// TOPdesk returns at most 1,000 items per page. With their text, 50 stay under the client's 8 MiB.
const listPage = 1000;
const contentPage = 50;
// Reading items one by one takes a request each, so those are spread out to go easy on TOPdesk.
const singleReadGapMs = 1000;

// More than a search returns, because the caller may not be allowed to open the best ones.
const maxCandidates = 25;
const maxRanked = 50;
// Reciprocal rank fusion with its usual constant: being high in either list counts, being in both counts more.
const fusionConstant = 60;
// bge-m3 gives unrelated texts up to about 0.45, and related ones, also across languages, from about 0.55.
const minSimilarity = 0.45;
const maxQueryWords = 32;
const maxSimilarWords = 50;

const yearMs = 365 * dayMs;
// Of matches by meaning, age takes at most this share of the score, and half of it after two years. Of
// matches by word it only decides between equal scores, so an old item with the exact error code comes first.
const maxAgePenalty = 0.15;
const halfPenaltyMs = 2 * yearMs;

// An item is outdated when it wasn't updated for this long and still turns up this often.
const outdatedMs = yearMs;
const outdatedFound = 5;
const maxOutdated = 10;
const foundDays = 30;

const stateKey = "knowledge";

/**
 * When to set the alarm for. Never this very moment, because the alarm that's running now may have been set
 * for it, and Cloudflare drops a new alarm for the same time.
 */
const alarmTime = (delay = 0) => Date.now() + Math.max(delay, 1);

const today = () => Math.floor(Date.now() / dayMs);

const refusedCredentials = "TOPdesk refused this environment's credentials.";

/** An error with a message for admins. `refused` ones won't pass by themselves. */
const problem = (message, refused = false) => Object.assign(new Error(message), { shown: true, refused });

function checkAnswer({ ok, status }) {
  if (ok) return;
  if (status === 401) throw problem(refusedCredentials, true);
  if (status === 403) throw problem("TOPdesk doesn't let this environment read knowledge items.", true);
  throw problem("TOPdesk answered with an error (HTTP " + status + ").");
}

/** The answer to a call, or null when it's more than the client accepts. */
const unlessTooLarge = answer => answer.catch(error => {
  if (!error.tooLarge) throw error;
  return null;
});

/** Scales a vector to whole numbers from -127 to 127, which costs next to no precision and a quarter of the space. */
function quantise(vector) {
  const max = vector.reduce((max, value) => Math.max(max, Math.abs(value)), 0) || 1;
  return Int8Array.from(vector, value => Math.round(value / max * 127));
}

/** The dot product of `vector` and the one that starts at `offset` in `vectors`. */
function dot(vector, vectors, offset) {
  let sum = 0;
  for (let index = 0; index < dimensions; index++) sum += vector[index] * vectors[offset + index];
  return sum;
}

/**
 * When a translation was last updated, or null when TOPdesk doesn't say. `modified` holds the dates of the
 * item and of the translation. The item's own date also changes when it's only moved, so it comes second.
 */
function updateTime(modified) {
  const [item, translation] = (modified ?? "").split(" ").map(date => Date.parse(date));
  return translation || item || null;
}

/** What to multiply the score of an item with that was last updated at this time. */
function freshness(updated) {
  const age = updated ? Math.max(0, Date.now() - updated) : 0;
  return 1 - maxAgePenalty * age / (age + halfPenaltyMs);
}

/**
 * An item translation as kept in memory: when it was `updated`, its vectors one after another, and the
 * length of each.
 */
function searchable({ ki, language, modified }, bytes) {
  const vectors = new Int8Array(bytes);
  const lengths = Array.from({ length: vectors.length / dimensions }, (_, part) => {
    const vector = vectors.subarray(part * dimensions, (part + 1) * dimensions);
    return Math.sqrt(dot(vector, vector, 0));
  });
  return { ki, language, updated: updateTime(modified), vectors, lengths };
}

/** The best entry of each knowledge item, in order of score. */
function ranking(entries) {
  const best = new Map();
  for (const entry of entries.sort((a, b) => b.score - a.score)) {
    if (!best.has(entry.ki)) best.set(entry.ki, entry);
  }
  return [...best.values()].slice(0, maxRanked);
}

/**
 * The semantic search index of one TOPdesk tenant in one organisation, in a Durable Object of its own.
 * For each translation of a knowledge item it keeps the item's ID, a hash, embeddings, and which words
 * occur in it, without their order or number. It never stores the text. It also counts per day how often each
 * item was found, unless the organisation has zero data retention.
 *
 * An alarm does the work in small steps, with the credentials of the environment it was turned on for. A
 * `pass` goes through TOPdesk's list language by language:
 * - `full`, nightly: every item without its text, to mark new and changed ones as stale and drop the ones
 *   that are gone.
 * - `recent`, hourly: the items modified since the last pass, with their text.
 * - `content`, when a full pass finds many stale items, as the first one does: every item with its text.
 * Stale items that no pass covered are then read one by one, at most one per second.
 */
export class KnowledgeIndex {
  #items = null;
  #client = null;
  // Changes when the index is started or erased, so a step that is still waiting doesn't write afterwards.
  #generation = 0;
  // The organisation this index belongs to, or null while there is no index.
  orgId = null;
  // The words of titles, until something changes in them.
  #terms = null;
  // The day that old counts were last deleted on.
  #forgotten = null;

  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async loadKnowledge() {
    this.orgId = (await this.ctx.storage.get(stateKey))?.orgId ?? null;
  }

  /** Whether the index's organisation has zero data retention. Also true when it can't say. */
  organisationKeepsNothing() {
    return orgStore(this.env, this.orgId).zeroRetention().catch(() => true);
  }

  /** Builds or fully updates the index from now on with this environment, also after a failure stopped it. */
  async startKnowledge(orgId, envId) {
    this.#generation++;
    this.#client = null;
    this.orgId = orgId;
    const state = await this.ctx.storage.get(stateKey);
    await this.ctx.storage.put(stateKey, {
      ...state, orgId, envId, failure: null, failures: 0, stopped: false, pass: this.#pass("full")
    });
    await this.ctx.storage.setAlarm(alarmTime());
  }

  async eraseKnowledge() {
    this.#generation++;
    this.#client = this.#items = this.#terms = this.orgId = null;
    await Promise.all([this.ctx.storage.deleteAlarm(), this.ctx.storage.deleteAll()]);
  }

  /**
   * How the index is doing, or null when there is none. `failure` says what went wrong last, and `retryAt`
   * is when it's tried again, or null when an admin has to act first. `outdated` lists the items that are
   * found often but weren't updated for a long time, as `{ number, url, updatedAt, found }`.
   */
  async knowledgeStatus() {
    const state = await this.ctx.storage.get(stateKey);
    if (!state) return null;
    const { failure, stopped, pass, updatedAt = null } = state;
    return {
      items: this.#sql("SELECT COUNT(DISTINCT ki) AS count FROM items WHERE vectors IS NOT NULL")[0].count,
      updatedAt,
      updating: !failure && Boolean(pass || this.#stale(1).length),
      failure,
      retryAt: failure && !stopped ? await this.ctx.storage.getAlarm() : null,
      outdated: this.#outdated()
    };
  }

  /** Counts these items as found once more, each `{ id, number, url }`. */
  async countFound(items) {
    const dropped = !this.orgId || await this.organisationKeepsNothing();
    // The index may have been erased while the organisation answered.
    if (dropped || !this.orgId) return;
    for (const { id, number, url } of items) {
      this.#sql(`INSERT INTO found (ki, day, count, number, url) VALUES (?, ?, 1, ?, ?)
        ON CONFLICT (ki, day) DO UPDATE SET count = count + 1, number = excluded.number, url = excluded.url`,
      id, today(), number, url ?? null);
    }
  }

  /** Deletes the counts that are too old, once a day. */
  #forgetOld() {
    if (this.#forgotten === today()) return;
    this.#sql("DELETE FROM found WHERE day <= ?", today() - foundDays);
    this.#forgotten = today();
  }

  forgetFound() {
    if (this.orgId) this.#sql("DELETE FROM found");
  }

  #outdated() {
    const updated = this.#newest(this.#sql("SELECT ki, modified FROM items")
      .map(({ ki, modified }) => ({ ki, updated: updateTime(modified) })));
    return this.#sql(`SELECT ki, SUM(count) AS found, MAX(number) AS number, MAX(url) AS url FROM found WHERE day > ?
      GROUP BY ki HAVING SUM(count) >= ? ORDER BY found DESC`, today() - foundDays, outdatedFound)
      .map(({ ki, ...item }) => ({ ...item, updatedAt: updated.get(ki) }))
      .filter(({ updatedAt }) => updatedAt && Date.now() - updatedAt > outdatedMs)
      .slice(0, maxOutdated);
  }

  /** When each knowledge item was last updated, in whichever language, by its ID. */
  #newest(translations) {
    const newest = new Map();
    for (const { ki, updated } of translations) newest.set(ki, Math.max(newest.get(ki) ?? 0, updated ?? 0));
    return newest;
  }

  /** The alarm: does one step and plans the next. Returns false when this object holds no index. */
  async continueKnowledge() {
    // Before reading the state, so a restart or erasure during that read counts as well.
    const generation = this.#generation;
    const state = await this.ctx.storage.get(stateKey);
    if (!state) return false;
    const current = () => generation === this.#generation;
    // Whatever follows an awaited call can rely on the index not having been erased or restarted meanwhile.
    const guarded = run => async (...args) => {
      const result = await run(...args);
      if (!current()) throw new Error("Superseded");
      return result;
    };
    let delay;
    try {
      const source = await guarded(() => orgStore(this.env, state.orgId).knowledgeSource(state.envId))();
      if (!source) {
        await this.eraseKnowledge();
        return true;
      }
      if (source.zeroRetention) this.forgetFound();
      else this.#forgetOld();
      if (state.stopped) {
        delay = dayMs;
      } else {
        if (!source.credentials) throw problem("This environment's credentials can't be read.");
        const client = this.#client ??= createClient(clientConfig(source.credentials));
        delay = await this.#step(state, guarded(args => unlessTooLarge(client(args))), guarded(texts => this.#embed(texts)));
      }
    } catch (error) {
      if (!current()) return true;
      // What an admin can solve is on the environment's page.
      if (!error.shown && !error.refused) {
        const { kind, start, size, todo } = state.pass ?? {};
        console.error(new Fault("Knowledge index failed", {
          cause: error, pass: kind ?? "single item", language: todo?.[0], start, size, failures: state.failures
        }));
      }
      this.#client = null;
      state.failures++;
      state.failure = error.shown ? error.message : error.refused ? refusedCredentials : "TOPdesk didn't answer.";
      state.stopped = Boolean(error.refused);
      // A list is only complete in one go, because items shift between pages when others come and go.
      if (state.pass?.kind === "full") state.pass = this.#pass("full");
      delay = state.stopped ? dayMs : Math.min(overlapMs * 2 ** (state.failures - 1), maxBackoffMs);
    }
    // A restart in the meantime has its own state and alarm. Nothing can come between these two writes.
    if (!current()) return true;
    await Promise.all([this.ctx.storage.put(stateKey, state), this.ctx.storage.setAlarm(alarmTime(delay))]);
    return true;
  }

  /**
   * The best matches for `query` by meaning and by word, as `{ matches: [{ id, language, part }], complete }`,
   * or null when there is no index. `part` numbers the closest of the item's `textParts`, and `complete` is
   * false until the first build is done.
   */
  async searchKnowledge(query) {
    const state = await this.ctx.storage.get(stateKey);
    if (!state) return null;
    // Words still work without the model, and `#embed` has reported what went wrong.
    const [vector] = await this.#embed([query]).catch(() => []);
    const items = this.#load();
    const newest = this.#newest(items.values());
    const byMeaning = ranking((vector ? this.#byMeaning(items, vector) : [])
      .map(entry => ({ ...entry, score: entry.score * freshness(newest.get(entry.ki)) })));
    const closest = new Map(byMeaning.map(({ ki, language }) => [ki, language]));
    const scores = new Map();
    const byWord = ranking(this.#byWord(items, words(query), closest).sort((a, b) => newest.get(b.ki) - newest.get(a.ki)));
    for (const ranked of [byMeaning, byWord]) {
      ranked.forEach(({ ki: id, language, part }, rank) => {
        const known = scores.get(id);
        scores.set(id, {
          // The translation that has the words wins, because the other one may not mention an error code.
          id, language, part: known?.language === language ? known.part : part,
          score: (known?.score ?? 0) + 1 / (fusionConstant + rank + 1)
        });
      });
    }
    const matches = [...scores.values()].sort((a, b) => b.score - a.score).slice(0, maxCandidates)
      .map(({ score, ...match }) => match);
    return { matches, complete: Boolean(state.updatedAt) };
  }

  #byMeaning(items, vector) {
    const length = Math.hypot(...vector);
    const entries = [];
    for (const { ki, language, vectors, lengths } of items.values()) {
      let score = 0;
      let part = 0;
      for (let index = 0; index < lengths.length; index++) {
        const similarity = dot(vector, vectors, index * dimensions) / (length * lengths[index]);
        if (similarity > score) [score, part] = [similarity, index];
      }
      if (score >= minSimilarity) entries.push({ ki, language, part, score });
    }
    return entries;
  }

  /**
   * Scores each item by the query's words in it, see `scoreByWords`. FTS5's own ranking needs the position
   * of every word, from which the text could be put back together. Between translations with the same score,
   * the one in `closest`, a language per item, comes first.
   */
  #byWord(items, query, closest) {
    const rows = (column, words) => words.length ? this.#sql("SELECT rowid FROM words WHERE words MATCH ?",
      column + " : (" + words.map(word => '"' + word + '"').join(" OR ") + ")") : [];
    const found = query.slice(0, maxQueryWords).flatMap(word => {
      const whole = new Map(rows("body", [word]).map(({ rowid }) => [rowid, wordWeights.body]));
      for (const { rowid } of rows("title", [word])) whole.set(rowid, (whole.get(rowid) ?? 0) + wordWeights.title);
      const similar = this.#titleWords().filter(term => matchesInPart(word, term)).slice(0, maxSimilarWords);
      const inPart = new Map(rows("title", similar).filter(({ rowid }) => !whole.has(rowid))
        .map(({ rowid }) => [rowid, wordWeights.titleInPart]));
      return [whole, inPart];
    });
    const isClosest = ({ ki, language }) => closest.get(ki) === language;
    return [...scoreByWords(found, items.size)].map(([id, score]) => ({ ...items.get(id), score }))
      .sort((a, b) => isClosest(b) - isClosest(a));
  }

  /** Every word that occurs in a title, keyword or number. */
  #titleWords() {
    this.#terms ??= this.#sql("SELECT term FROM terms WHERE col = 'title'").map(({ term }) => term);
    return this.#terms;
  }

  /** Does one piece of work and returns how long to wait before the next. */
  async #step(state, call, embed) {
    if (!state.pass && !this.#stale(1).length) {
      const now = Date.now();
      const lastNight = Math.floor((now - nightMs) / dayMs) * dayMs + nightMs;
      state.pass = this.#pass((state.fullAt ?? 0) < lastNight ? "full" : "recent", state.checkedAt);
    }
    const single = !state.pass;
    if (single) await this.#refresh(call, embed);
    else await this.#readPage(state, call, embed);
    if (state.pass || this.#stale(1).length) return single ? singleReadGapMs : 0;
    Object.assign(state, { updatedAt: Date.now(), failure: null, failures: 0 });
    return hourMs;
  }

  /**
   * A new pass. A full one starts with TOPdesk's default language and follows the items' available
   * translations from there. It always tries Dutch and English, for items that lack the default language.
   */
  #pass(kind, since = null) {
    const languages = this.#sql("SELECT DISTINCT language FROM items").map(({ language }) => language);
    return {
      kind, startedAt: Date.now(), start: 0, seen: [], done: [],
      since: kind === "recent" ? new Date(since - overlapMs).toISOString() : null,
      known: kind === "full" ? [] : languages,
      todo: kind === "full" ? [null, "nl", "en"] : languages.length ? languages : [null]
    };
  }

  /** Reads the pass's next page, and finishes the pass after the last one. */
  async #readPage(state, call, embed) {
    const { pass } = state;
    const [language] = pass.todo;
    const full = pass.kind === "full";
    const maxSize = full ? listPage : contentPage;
    const size = pass.size ?? maxSize;
    const answer = await call({
      operation: knowledgeList,
      query: {
        start: pass.start, page_size: size, fields: (full ? "language" : contentFields) + "," + modifiedFields + ",availableTranslations",
        query: ["archived==false", pass.since && "modificationDate=ge=" + pass.since].filter(Boolean).join(";"),
        ...(language && { language })
      }
    });
    if (!answer && size > 1) {
      pass.size = Math.floor(size / 2);
      return;
    }
    // Pages grow again after a large item, so that it doesn't slow down the rest.
    pass.size = Math.min(size * 2, maxSize);
    if (!answer) {
      // One item that is too large by itself is skipped.
      pass.start++;
      return;
    }
    // TOPdesk may refuse a language that it doesn't have.
    const unknown = answer.status === 400 && language && !pass.known.includes(language);
    if (!unknown) checkAnswer(answer);
    const listed = unknown ? [] : answer.data?.item ?? [];
    const changed = [];
    for (const item of listed) {
      const translation = item.translation?.language ?? language ?? "";
      const modified = [item.modificationDate, item.translation?.modificationDate].join(" ");
      pass.done = [...new Set([...pass.done, translation])];
      pass.known = [...new Set([...pass.known, translation, ...item.availableTranslations ?? []])];
      const row = this.#row(item.id, translation);
      const same = row?.modified === modified;
      if (!full) {
        if (!same) changed.push({ item, language: translation, modified });
      } else if (row) {
        if (!same) this.#sql("UPDATE items SET stale = 1 WHERE id = ?", row.id);
        pass.seen.push(row.id);
      } else {
        pass.seen.push(this.#sql("INSERT INTO items (ki, language, stale) VALUES (?, ?, 1) RETURNING id", item.id, translation)[0].id);
      }
    }
    await this.#index(changed, embed);
    if (listed.length && (answer.data.next || listed.length >= size)) {
      pass.start += listed.length;
      return;
    }
    pass.done.push(language);
    pass.start = 0;
    pass.todo = [...new Set([...pass.todo, ...pass.known])].filter(name => !pass.done.includes(name));
    if (!pass.todo.length) this.#finish(state);
  }

  #finish(state) {
    const { kind, startedAt, seen } = state.pass;
    state.pass = null;
    if (kind === "content") return;
    state.checkedAt = startedAt;
    if (kind !== "full") return;
    state.fullAt = startedAt;
    const listed = new Set(seen);
    for (const { id } of this.#sql("SELECT id FROM items")) if (!listed.has(id)) this.#remove(id);
    // Without this, FTS5 only marks removed and replaced words as deleted and leaves them in storage.
    this.#sql("INSERT INTO words (words) VALUES ('optimize')");
    // One page of text costs as much as reading one item.
    if (this.#stale().length > Math.ceil(listed.size / contentPage)) state.pass = this.#pass("content");
  }

  /** Reads one stale item. */
  async #refresh(call, embed) {
    const [{ id, ki, language }] = this.#stale(1);
    const answer = await call({
      operation: knowledgeRead, path: { identifier: ki },
      query: { fields: contentFields + "," + modifiedFields, ...(language && { language }) }
    });
    if (!answer) {
      // The next full pass marks it as stale again, in case it got smaller.
      this.#sql("UPDATE items SET stale = 0 WHERE id = ?", id);
      return;
    }
    if ([403, 404].includes(answer.status)) {
      this.#remove(id);
      return;
    }
    checkAnswer(answer);
    const item = { ...answer.data, id: ki };
    await this.#index([{
      item, language, modified: [item.modificationDate, item.translation?.modificationDate].join(" ")
    }], embed);
  }

  /** Stores the embeddings and words of these items, unless their text is what it was. */
  async #index(entries, embed) {
    const changed = [];
    for (const { item: { id: ki, number = "", translation }, language, modified } of entries) {
      const content = translation?.content ?? {};
      const parts = textParts(content);
      const texts = embeddingTexts(content, parts);
      const title = words([content.title, content.keywords, number, number.replaceAll(" ", "")].filter(Boolean).join(" "));
      const hash = createHash("sha256").update(JSON.stringify([title, texts])).digest("base64url");
      const row = this.#row(ki, language);
      if (row?.hash === hash) {
        const known = this.#items?.get(row.id);
        if (known) known.updated = updateTime(modified);
        this.#sql("UPDATE items SET modified = ?, stale = 0 WHERE ki = ? AND language = ?", modified, ki, language);
      } else {
        changed.push({ ki, language, modified, hash, texts, title, body: words(parts.join("\n")) });
      }
    }
    const texts = changed.flatMap(entry => entry.texts);
    const vectors = [];
    for (let start = 0; start < texts.length; start += embeddingBatch) {
      vectors.push(...(await embed(texts.slice(start, start + embeddingBatch))).map(quantise));
    }
    for (const { ki, language, modified, hash, texts, title, body } of changed) {
      const bytes = new Int8Array(texts.length * dimensions);
      vectors.splice(0, texts.length).forEach((vector, part) => bytes.set(vector, part * dimensions));
      const [{ id }] = this.#sql(`INSERT INTO items (ki, language, modified, hash, vectors, stale) VALUES (?, ?, ?, ?, ?, 0)
        ON CONFLICT (ki, language) DO UPDATE SET modified = excluded.modified, hash = excluded.hash,
        vectors = excluded.vectors, stale = 0 RETURNING id`, ki, language, modified, hash, bytes.buffer);
      this.#sql("DELETE FROM words WHERE rowid = ?", id);
      this.#terms = null;
      // Sorted, so that nothing of the text's order remains.
      this.#sql("INSERT INTO words (rowid, title, body) VALUES (?, ?, ?)", id, title.sort().join(" "), body.sort().join(" "));
      this.#items?.set(id, searchable({ ki, language, modified }, bytes.buffer));
    }
  }

  #remove(id) {
    this.#terms = null;
    this.#sql("DELETE FROM words WHERE rowid = ?", id);
    this.#sql("DELETE FROM items WHERE id = ?", id);
    this.#items?.delete(id);
  }

  async #embed(text) {
    let data;
    let cause;
    try {
      ({ data } = await this.env.AI.run(model, { text }));
    } catch (error) {
      cause = error;
    }
    if (data?.length === text.length) return data;
    console.error(new Fault("Embedding failed", { cause, texts: text.length }));
    throw problem("The model that indexes knowledge items didn't answer.");
  }

  #load() {
    this.#items ??= new Map(this.#sql("SELECT id, ki, language, modified, vectors FROM items WHERE vectors IS NOT NULL")
      .map(row => [row.id, searchable(row, row.vectors)]));
    return this.#items;
  }

  #row(ki, language) {
    return this.#sql("SELECT id, modified, hash FROM items WHERE ki = ? AND language = ?", ki, language)[0];
  }

  /** Items that are new or changed in TOPdesk and not indexed since. */
  #stale(limit = -1) {
    return this.#sql("SELECT id, ki, language FROM items WHERE stale = 1 LIMIT ?", limit);
  }

  /**
   * Creates the tables on first use, because most objects of this class hold no index. `words` keeps no
   * text (`content=''`) and no word positions (`detail=column`).
   */
  #sql(query, ...values) {
    const { sql } = this.ctx.storage;
    sql.exec(`CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, ki TEXT NOT NULL, language TEXT NOT NULL,
      modified TEXT, hash TEXT, vectors BLOB, stale INTEGER NOT NULL, UNIQUE (ki, language))`);
    sql.exec("CREATE INDEX IF NOT EXISTS staleItems ON items (stale) WHERE stale = 1");
    sql.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(title, body, content='', contentless_delete=1,
      detail=column, tokenize='ascii')`);
    // A view of the words above, which stores nothing itself.
    sql.exec("CREATE VIRTUAL TABLE IF NOT EXISTS terms USING fts5vocab(words, col)");
    sql.exec(`CREATE TABLE IF NOT EXISTS found (ki TEXT NOT NULL, day INTEGER NOT NULL, count INTEGER NOT NULL,
      number TEXT NOT NULL, url TEXT, PRIMARY KEY (ki, day))`);
    return sql.exec(query, ...values).toArray();
  }
}
