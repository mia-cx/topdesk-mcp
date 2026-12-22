import { z } from "zod";
import { excerpt, textParts } from "./knowledge-text.js";

export const knowledgeList = "GET /services/knowledge-base-v1/knowledgeItems";
export const knowledgeRead = knowledgeList + "/{identifier}";
/** The fields that knowledge search looks in. Comments for operators aren't among them: not everyone may see those. */
export const contentFields = "language,title,description,content,keywords";

/** When an item and its translation were last changed. */
export const modifiedFields = "modificationDate,translation.modificationDate";

const maxResults = 5;
const isoDateLength = 10;
// How TOPdesk answers when this caller can't see an item, or not in this language.
const unseen = new Set([403, 404]);

export const knowledgeInput = z.strictObject({
  query: z.string().trim().min(1).max(1000)
    .describe("The problem in a sentence, or exact words such as an error code, product name or number. Dutch or English."),
  dryRun: z.boolean().optional().describe("Only reads, so it runs as usual.")
});

export const knowledgeInstructions = "Before you help solve an incident, change or problem, look for relevant knowledge items " +
  "with find_knowledge_items, and name the numbers of the ones you use.";

/**
 * Finds knowledge items for a `query`. `search(query)` asks the index for matches, see `searchKnowledge`.
 * Each match is then read with `call`, as the caller, and only what TOPdesk returns to them comes back, so
 * the index never shows that something they can't open exists. `count(items)` hears which ones those were.
 */
export async function findKnowledgeItems({ search, count, call, url }, { query }, signal) {
  const answer = await search(query);
  if (!answer) throw new Error("Knowledge search is turned off for this TOPdesk environment.");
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
  for (let start = 0; start < answer.matches.length && visible.length < maxResults; start += maxResults) {
    const answers = await Promise.all(answer.matches.slice(start, start + maxResults).map(read));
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
  if (found.length) count(found.map(({ id, number, url }) => ({ id, number, url })));
  return {
    results: found.map(({ id, ...result }) => result),
    ...(!answer.complete && { note: "The search index is still being built, so knowledge items may be missing." })
  };
}
