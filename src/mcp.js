import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { audited } from "./audited.js";
import { allowedTools, lookup, search, searchInput } from "./catalog.js";
import { bundleReads } from "./bundle.js";
import { createClient, callInput } from "./client.js";
import { findKnowledgeItems, knowledgeInput, knowledgeInstructions, knowledgeRead } from "./knowledge.js";
import { monitored } from "./monitored.js";
import { maxAgeSeconds } from "./read-cache.js";
import { connectionAccess } from "./scopes.js";
import manifest from "../package.json" with { type: "json" };

/**
 * TOPdesk has no rate limits, but asks integrations to keep their API traffic low, so clients are told
 * to fetch in bulk. The Knowledge Base is the only TOPdesk API with GraphQL.
 */
export const instructions = [
  "TOPdesk asks integrations to keep API traffic low and has no rate limits to slow a busy client, so fetch in bulk.",
  "Prefer one filtered list request (FIQL query, fields, a page size that covers what you need) over one request per record.",
  "For counts, reports and analysis across many records, query the OData reporting feed with $filter, $select and $top.",
  "Use GraphQL where TOPdesk offers it: the Knowledge Base.",
  "Combine related requests in one execute call and return only the fields you need. Start incident lookups together with Promise.all, so they reach TOPdesk as one request.",
  "Answers may be up to " + maxAgeSeconds + " seconds old, as their age header says, and refresh after any write made here. Never poll or repeat a request to wait for a change."
].join(" ");

/**
 * Offers only what the connection's scopes allow. `cache` is where reads for this tenant are shared, a
 * `ReadCache` or a remote one. The hosted server also passes `log`, the audit log (see `audited`), `send`,
 * which replaces `fetch` for TOPdesk, `monitor` for timings and faults (see `monitored`), and
 * `knowledgeSearch` when semantic search is on: the index's `search(query)` and `count(items)`, see
 * `findKnowledgeItems`.
 */
export function createServer(env, execute, { cache, log, send = fetch, monitor, knowledgeSearch } = {}) {
  const { version } = manifest;
  const access = env && connectionAccess(env);
  const knowledge = Boolean(access?.allows(knowledgeRead, lookup(knowledgeRead).family));
  const server = new McpServer({ name: "topdesk", version }, {
    instructions: [instructions, knowledge && knowledgeInstructions, access?.summary].filter(Boolean).join(" "), ...(env ? {} : { capabilities: { tools: {} } })
  });
  if (!env) return server;
  const client = createClient(env, send, cache);
  const call = monitor ? monitored(client, monitor) : client;
  const logged = send => log ? audited(send, access, log) : send;
  const loggedCall = logged(call);
  const budget = Number(env.TOPDESK_OUTPUT_BYTES ?? 65536);
  if (!Number.isSafeInteger(budget) || budget < 1024 || budget > 16 * 1024 * 1024) {
    throw new Error("TOPDESK_OUTPUT_BYTES must be between 1024 and 16777216");
  }

  function tool(name, description, inputSchema, handler, { readOnlyHint = false, backedByCall = false } = {}) {
    server.registerTool(name, {
      description, inputSchema, annotations: { readOnlyHint }
    }, async (args, { signal }) => {
      monitor?.tool(name);
      try {
        const result = await handler(args, signal);
        const text = JSON.stringify(result);
        if (Buffer.byteLength(text) > budget) {
          if (args.dryRun) throw new Error("Dry run exceeded the output budget. Use smaller pages or return fewer fields.");
          const status = backedByCall ? "HTTP " + result.status + ". " : "";
          throw new Error(status + "Result exceeded the output budget. Use smaller pages or return selected fields in execute. Check completed writes before retrying.");
        }
        return { content: [{ type: "text", text }], isError: backedByCall && !result.ok };
      } catch (error) {
        return { content: [{ type: "text", text: String(error.message ?? error).slice(0, 1000) }], isError: true };
      }
    });
  }

  function discover(args) {
    const result = search(args, access.allows);
    if (!result.hints || Buffer.byteLength(JSON.stringify(result)) <= budget) return result;
    const { hints, ...discovery } = result;
    return discovery;
  }

  tool("search", "Discover TOPdesk offline. Empty input lists families, workflow tools and FIQL syntax. Search by keywords or family, then pass operation for parameters, schemas and examples, plus ref to inspect a $ref.", searchInput, discover, { readOnlyHint: true });
  tool("call", "Run one TOPdesk operation. Returns {ok,status,headers,data}. Use search for the exact template and fields. Prefer one filtered list or OData query over many single-record calls.", callInput, loggedCall, { backedByCall: true });
  tool("execute", "Run an async JavaScript body with await search(args) and await call(args) as above. Check response.ok. Return only needed JSON. 20 calls total, 30 seconds, no host access. Live writes are immediate.", z.strictObject({
    dryRun: z.boolean().optional().describe("Force all calls to dry run. Returns {dryRun,result,previews}."),
    code: z.string().min(1).max(32000)
  }), async ({ code, dryRun }, signal) => {
    if (!dryRun) return execute(code, logged(bundleReads(call)), signal, discover);
    const previews = [];
    const previewCall = async (args, callSignal) => {
      const response = await call({ ...args, dryRun: true }, callSignal);
      if (response.preview) previews.push(response.preview);
      return response;
    };
    previewCall.recall = call.recall;
    const preview = logged(bundleReads(previewCall));
    const result = await execute(code, (args, callSignal) => preview({ ...args, dryRun: true }, callSignal), signal, discover);
    return { dryRun: true, result, previews };
  });
  if (knowledge) {
    const looksIn = knowledgeSearch ? "meaning, by the words in their text, and by the words in their title, keywords and number, also in part"
      : "the words in their title, keywords and number, also in part";
    tool("find_knowledge_items", "Find knowledge items by " + looksIn + ". Returns at most 5 with number, title, an excerpt, the date of the last update and a link. Read the whole item with get_knowledge_item.", knowledgeInput, async (args, signal) => {
      let target = null;
      try {
        const found = await findKnowledgeItems({ ...knowledgeSearch, call, url: env.TOPDESK_URL }, args, signal);
        target = found.results.map(({ number }) => number).join(", ") || null;
        return found;
      } finally {
        // Only what the member got to see. The log's readers may not know that the other matches exist.
        log?.add({ action: "Searched knowledge items", target, read: true });
      }
    }, { readOnlyHint: true });
  }
  for (const { name, description, input, request, readOnlyHint } of allowedTools(access.allows)) {
    tool(name, description, input, (args, signal) => loggedCall(request(args), signal), { readOnlyHint, backedByCall: true });
  }
  return server;
}
