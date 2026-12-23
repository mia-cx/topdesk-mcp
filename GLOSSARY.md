# TOPdesk MCP

## Language

**Operation**: One TOPdesk action identified by its HTTP method and path template. A single **tool** can call many operations.

**Tool**: An action advertised to an MCP client. This server offers search, direct calls and **code mode**.

**Code mode**: A single tool call in which JavaScript can look up and combine **operations** and return a selected result.

**Organisation**: A team in the hosted dashboard, backed by a WorkOS organisation. Members have the role admin or member; admins manage people and **environments**.

**Environment**: One TOPdesk SaaS tenant inside an **organisation**, known by its host, such as `example.topdesk.net`. It has one or more **sign-in methods**.

**Sign-in method**: One set of TOPdesk credentials for an **environment**, in one **mode**, with **scopes**, **access** and an optional name. An environment has one user-delegated integration at most, and any number of the others. In code and stored records its ID starts with `env_`.

**Mode**: How a **sign-in method** signs in to TOPdesk: user-delegated integration, application integration or API account. The last two are **shared** modes.

**User-delegated integration**: A **mode** in which each member connects their own TOPdesk account through a TOPdesk user-delegated integration, and MCP acts as that operator.

**Personal API token**: An application token that a member creates for their own TOPdesk operator account and adds to a user-delegated **sign-in method**. MCP uses it, for that member only, for **scopes** a user-delegated integration doesn't have. TOPdesk calls it an application token.

**Application integration**: A shared **mode** in which members work through one TOPdesk integration client, which gets its token by OAuth client credentials.

**API account**: A shared **mode** in which members work as one TOPdesk API account, signed in with its login name and application password.

**Scope**: A kind of access an admin turns on for a **sign-in method**, such as reading incidents. Named after TOPdesk's scopes for a user-delegated integration, its permissions for an application integration, and its modules for an API account.

**Access**: The **scopes** of a **sign-in method** that one member may use. Members get the method's default, all or none, unless an admin chose theirs.

**Custom setting**: A custom field of one kind of record that an admin offers to agents in an **environment**, with a name and a description. It keeps the value an agent gives, or has it only during the change. An admin can also make it a **block**, or give it a fixed value that's added to every creation and update without agents seeing it.

**Block**: A **custom setting** that agents can't set, for a yes or no field. While the field is ticked on a record, agents can read the record but not change it.

**Redaction**: Fields of a type of record, kinds of text such as ID numbers, or words, that the admins of an **environment** hide from agents. They show as `[redacted]`, and agents can still search for them.

**Custom instructions**: What the admins of an **environment** wrote for agents about how their team works. Agents get it from a **tool** of its own, once per conversation.

**Knowledge item**: An article in TOPdesk's knowledge base, with a number such as KI 0012 and a text per language.

**Title search**: Finding **knowledge items** by the words in their title, keywords and number, through the **tool** `find_knowledge_items`. Always available, and stores nothing.

**Semantic search**: Also finding **knowledge items** by the meaning and the words of their text, through the same **tool**. An admin turns it on for an **environment**. It reads with one of the environment's **shared** **sign-in methods** and works for everyone there.

**Index**: What **semantic search** stores about an **environment**'s **knowledge items** to find them: embeddings, which are numbers that stand for what a text means, and which words occur in which item. It never holds the text.

**Zero data retention**: An **organisation**'s choice to keep no audit log and send nothing about it to Sentry. What MCP needs to work stays stored: **environments**, sign-ins, MCP clients and the **index** of **semantic search**.

**Shared**: Describes a **mode** where every member acts as the same TOPdesk identity. Shared **sign-in methods** also get a header token for MCP clients without OAuth.
