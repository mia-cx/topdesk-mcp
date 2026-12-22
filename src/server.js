#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./mcp.js";
import { execute } from "./execute.js";
import { ReadCache } from "./read-cache.js";

const server = createServer(process.env, execute, { cache: new ReadCache() });

await server.connect(new StdioServerTransport());
