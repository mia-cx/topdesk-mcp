---
"topdesk-mcp": minor
---

Organisations hold any number of TOPdesk environments. Anyone signed in can create organisations, and admins invite people as admins or members. Each environment signs in through a TOPdesk user-delegated integration, so MCP acts as each member's own TOPdesk account, or shares one identity among members: an application integration (OAuth client credentials) or an API account. The dashboard moves to `/orgs`, and `WORKOS_ADMIN_USER_IDS` is no longer used.
