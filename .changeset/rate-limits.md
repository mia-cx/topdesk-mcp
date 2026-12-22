---
"topdesk-mcp": minor
---

The hosted server limits how many MCP and TOPdesk requests a connection makes per minute: 120 and 300 for a member, 300 and 1,000 for a header token. Signing in and registering clients is limited per IP address. A request over the limit gets a 429 that says how long to wait.
