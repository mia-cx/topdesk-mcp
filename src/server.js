#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./mcp.js";
import { execute } from "./execute.js";

const server = createServer(process.env, execute);

await server.connect(new StdioServerTransport());
