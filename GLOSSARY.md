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

**Shared**: Describes a **mode** where every member acts as the same TOPdesk identity. Shared environments also get a header token for MCP clients without OAuth.
