# TOPdesk MCP

## Language

**Operation**: One TOPdesk action identified by its HTTP method and path template. A single **tool** can call many operations.

**Tool**: An action advertised to an MCP client. This server offers search, direct calls and **code mode**.

**Code mode**: A single tool call in which JavaScript can look up and combine **operations** and return a selected result.

**Organisation**: A team in the hosted dashboard, backed by a WorkOS organisation. Members have the role admin or member; admins manage people and **environments**.

**Environment**: One set of TOPdesk credentials for a SaaS tenant inside an **organisation**, in one **mode**, with an optional name. An organisation can hold any number of them, including several for the same tenant.

**Mode**: How an **environment** signs in to TOPdesk: user-delegated integration, application integration or API account. The last two are **shared** modes.

**User-delegated integration**: A **mode** in which each member connects their own TOPdesk account through a TOPdesk user-delegated integration, and MCP acts as that operator.

**Personal API token**: An application token that a member creates for their own TOPdesk operator account and adds to a user-delegated **environment**. MCP uses it, for that member only, for **scopes** a user-delegated integration doesn't have. TOPdesk calls it an application token.

**Application integration**: A shared **mode** in which every member works through one TOPdesk integration client, which gets its token by OAuth client credentials.

**API account**: A shared **mode** in which every member works as one TOPdesk API account, signed in with its login name and application password.

**Scope**: A kind of access an admin turns on for an **environment**, such as reading incidents. Named after TOPdesk's scopes for a user-delegated integration, its permissions for an application integration, and its modules for an API account.

**Access**: The **scopes** of an **environment** that one member may use. Members get the environment's default, all or none, unless an admin chose theirs.

**Knowledge item**: An article in TOPdesk's knowledge base, with a number such as KI 0012 and a text per language.

**Title search**: Finding **knowledge items** by the words in their title, keywords and number, through the **tool** `find_knowledge_items`. Always available, and stores nothing.

**Semantic search**: Also finding **knowledge items** by the meaning and the words of their text, through the same **tool**. An admin turns it on for one **shared** **environment** per tenant, and it then works in all of the **organisation**'s environments for that tenant.

**Index**: What **semantic search** stores about a tenant's **knowledge items** to find them: embeddings, which are numbers that stand for what a text means, and which words occur in which item. It never holds the text.

**Zero data retention**: An **organisation**'s choice to keep no audit log and send nothing about it to Sentry. What MCP needs to work stays stored: **environments**, sign-ins, MCP clients and the **index** of **semantic search**.

**Shared**: Describes a **mode** where every member acts as the same TOPdesk identity. Shared environments also get a header token for MCP clients without OAuth.
