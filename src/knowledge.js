import { z } from "zod";
import { excerpt, matchesInPart, scoreByWords, textParts, words, wordWeights } from "./knowledge-text.js";

export const knowledgeList = "GET /services/knowledge-base-v1/knowledgeItems";
export const knowledgeRead = knowledgeList + "/{identifier}";
/** The fields that the index is made from. Comments for operators aren't among them: not everyone may see those. */
export const contentFields = "language,title,description,content,keywords";

/** When an item and its translation were last changed. */
export const modifiedFields = "modificationDate,translation.modificationDate";

const maxResults = 5;
const isoDateLength = 10;
// How TOPdesk answers when this caller can't see an item, or not in this language.
const unseen = new Set([403, 404]);

// The titles of a page of 1,000 items are far below what the client accepts, and most tenants have a few pages.
const titlePage = 1000;
const maxTitlePages = 10;
const maxTitleMatches = 25;

export const knowledgeInput = z.strictObject({
  query: z.string().trim().min(1).max(1000)
    .describe("The problem in a few words, or part of a title, an error code, a product name or a number. Dutch or English."),
  dryRun: z.boolean().optional().describe("Only reads, so it runs as usual.")
});

export const knowledgeInstructions = "Before you help solve an incident, change or problem, look for relevant knowledge items " +
  "with find_knowledge_items, and name the numbers of the ones you use. It also finds items by title, which list_knowledge_items can't.";

/**
 * Finds knowledge items by the words in their title, keywords and number, without an index. TOPdesk's API
 * can't filter on those, so this reads the titles of all items in bulk, in every language, as the caller.
 * Returns matches like `searchKnowledge`, and `complete` is false when there were too many items to read.
 */
async function searchTitles(call, query, signal) {
  const titles = [];
  // TOPdesk's default language first. An item that isn't in it is probably in one of these.
  const languages = new Set([null, "nl", "en"]);
  const done = new Set();
  let pages = 0;
  let complete = true;
  for (const language of languages) {
    if (done.has(language)) continue;
    for (let start = 0, more = true; more; start += titlePage) {
      if (++pages > maxTitlePages) {
        complete = false;
        break;
      }
      const { ok, status, data } = await call({
        operation: knowledgeList,
        query: {
          start, page_size: titlePage, query: "archived==false",
          fields: "language,title,keywords,availableTranslations," + modifiedFields, ...(language && { language })
        }
      }, signal);
      // TOPdesk may refuse a language that it doesn't have.
      if (status === 400 && language) break;
      if (!ok) throw new Error("TOPdesk answered with an error (HTTP " + status + ").");
      for (const { id, number = "", modificationDate, availableTranslations = [], translation } of data?.item ?? []) {
        const { title = "", keywords = "" } = translation?.content ?? {};
        titles.push({
          id, language: translation?.language ?? language, updated: translation?.modificationDate ?? modificationDate ?? "",
          words: words([title, keywords, number, number.replaceAll(" ", "")].join(" "))
        });
        if (translation?.language) done.add(translation.language);
        for (const available of availableTranslations) languages.add(available);
      }
      more = Boolean(data?.next) || data?.item?.length === titlePage;
    }
  }
  const found = words(query).flatMap(word => {
    const whole = titles.filter(title => title.words.includes(word));
    const inPart = titles.filter(title => !title.words.includes(word) && title.words.some(term => matchesInPart(word, term)));
    return [new Map(whole.map(title => [title, wordWeights.title])), new Map(inPart.map(title => [title, wordWeights.titleInPart]))];
  });
  const ranked = [...scoreByWords(found, titles.length)]
    .sort(([a, scoreA], [b, scoreB]) => scoreB - scoreA || b.updated.localeCompare(a.updated));
  const best = new Map(ranked.reverse().map(([{ id, language }]) => [id, { id, language }]));
  return { matches: [...best.values()].reverse().slice(0, maxTitleMatches), complete };
}

/**
 * Finds knowledge items for a `query`. `search(query)`, if there is an index, asks it for matches, see
 * `searchKnowledge`. Without one, or while it's being built or can't answer, titles are searched instead.
 * Each match is then read with `call`, as the caller, and only what TOPdesk returns to them comes back, so
 * the index never shows that something they can't open exists. `count(items)` hears which ones those were.
 */
export async function findKnowledgeItems({ search, count, call, url }, { query }, signal) {
  const indexed = await search?.(query);
  const titles = indexed?.complete ? null : await searchTitles(call, query, signal);
  const matches = [...new Map([...indexed?.matches ?? [], ...titles?.matches ?? []].map(match => [match.id, match])).values()];
  const read = async ({ id, language, part }) => {
    try {
      const reply = await call({
        operation: knowledgeRead, path: { identifier: id },
        query: { fields: contentFields + "," + modifiedFields + ",urls", ...(language && { language }) }
      }, signal);
      return { ...reply, id, part };
    } catch (error) {
      return { ok: false, error };
    }
  };
  const visible = [];
  // The best matches may all be ones the caller can't open, so go on until there are enough.
  for (let start = 0; start < matches.length && visible.length < maxResults; start += maxResults) {
    const answers = await Promise.all(matches.slice(start, start + maxResults).map(read));
    visible.push(...answers.filter(({ ok, data }) => ok && data?.translation));
    if (answers.some(({ ok, status, error }) => !ok && !unseen.has(status) && !error?.tooLarge)) {
      if (!visible.length) throw new Error("TOPdesk didn't answer. Try again later.");
      break;
    }
  }
  const found = visible.slice(0, maxResults).map(({ id, part, data: { number, modificationDate, translation, urls } }) => ({
    id,
    number,
    title: translation.content?.title,
    excerpt: excerpt(textParts(translation.content ?? {}), query, part),
    language: translation.language,
    updated: (translation.modificationDate ?? modificationDate)?.slice(0, isoDateLength),
    ...(urls?.operator && { url: new URL(urls.operator, url).href })
  }));
  if (found.length) count?.(found.map(({ id, number, url }) => ({ id, number, url })));
  return {
    results: found.map(({ id, ...result }) => result),
    ...(indexed && !indexed.complete && { note: "The search index is still being built, so knowledge items may be missing." }),
    ...(titles && !titles.complete && { note: "There are too many knowledge items to search all titles, so some may be missing." })
  };
}
