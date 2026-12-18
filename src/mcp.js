import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { search, searchInput } from "./catalog.js";
import { createClient, callInput } from "./client.js";
import { workflows } from "./workflows.js";
import manifest from "../package.json" with { type: "json" };

export function createServer(env, execute) {
  const { version } = manifest;
  const server = new McpServer({ name: "topdesk", version }, env ? undefined : { capabilities: { tools: {} } });
  if (!env) return server;
  const call = createClient(env);
  const budget = Number(env.TOPDESK_OUTPUT_BYTES ?? 65536);
  if (!Number.isSafeInteger(budget) || budget < 1024 || budget > 16 * 1024 * 1024) {
    throw new Error("TOPDESK_OUTPUT_BYTES must be between 1024 and 16777216");
  }

  function tool(name, description, inputSchema, handler, { readOnlyHint = false, backedByCall = false } = {}) {
    server.registerTool(name, {
      description, inputSchema, annotations: { readOnlyHint }
    }, async (args, { signal }) => {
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
    const result = search(args);
    if (!result.hints || Buffer.byteLength(JSON.stringify(result)) <= budget) return result;
    const { hints, ...discovery } = result;
    return discovery;
  }

  tool("search", "Discover TOPdesk offline. Empty input lists families, workflow tools and FIQL syntax. Search by keywords or family, then pass operation for parameters, schemas and examples, plus ref to inspect a $ref.", searchInput, discover, { readOnlyHint: true });
  tool("call", "Run one TOPdesk operation. Returns {ok,status,headers,data}. Use search for the exact template and fields.", callInput, call, { backedByCall: true });
  tool("execute", "Run an async JavaScript body with await search(args) and await call(args) as above. Check response.ok. Return only needed JSON. 20 calls total, 30 seconds, no host access. Live writes are immediate.", z.strictObject({
    dryRun: z.boolean().optional().describe("Force all calls to dry run. Returns {dryRun,result,previews}."),
    code: z.string().min(1).max(32000)
  }), async ({ code, dryRun }, signal) => {
    if (!dryRun) return execute(code, call, signal, discover);
    const previews = [];
    const previewCall = async (args, callSignal) => {
      const response = await call({ ...args, dryRun: true }, callSignal);
      if (response.preview) previews.push(response.preview);
      return response;
    };
    const result = await execute(code, previewCall, signal, discover);
    return { dryRun: true, result, previews };
  });
  for (const { name, description, input, request, readOnlyHint } of workflows) {
    tool(name, description, input, (args, signal) => call(request(args), signal), { readOnlyHint, backedByCall: true });
  }
  return server;
}
