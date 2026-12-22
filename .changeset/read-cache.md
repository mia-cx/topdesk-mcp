---
"topdesk-mcp": minor
---

The server sends fewer requests to TOPdesk. Repeated reads reuse an answer for up to 30 seconds, any write through the server refreshes what it may have changed for every user of the tenant, and incidents a script looks up together are fetched with one list request.
