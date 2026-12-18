# topdesk-mcp

## 0.2.0

### Minor Changes

- c19a04f: Add a SvelteKit home page with MCP connection instructions and a WorkOS admin dashboard for managing multiple TOPdesk environments.
- 35cbb53: Connect to TOPdesk over Streamable HTTP with your own environment and credentials. Use `dryRun` on any tool to read current data and preview changes before applying them.
- 46f39a7: Add WorkOS-authenticated MCP OAuth (CIMD and DCR) on `/mcp`, restrict environment OAuth configuration to environment admins, and let all environment members connect their TOPdesk account on the dashboard.
- 2c83adc: Add a hosted home page and WorkOS admin sign-in. Approved admins can save a TOPdesk OAuth integration and use a read-only token to connect MCP clients without sharing the TOPdesk client secret.
- dae34d7: Back each TOPdesk environment with a WorkOS Organization. Owners can invite other users by email to manage the environment.

### Patch Changes

- 1b3b614: Let unauthenticated clients reach the hosted MCP endpoint without exposing tools.
