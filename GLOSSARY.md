# TOPdesk MCP

## Language

**Operation**: One TOPdesk action identified by its HTTP method and path template. A single **tool** can call many operations.

**Tool**: An action advertised to an MCP client. This server offers search, direct calls and **code mode**.

**Code mode**: A single tool call in which JavaScript can look up and combine **operations** and return a selected result.

**Organisation**: A team in the hosted dashboard, backed by a WorkOS organisation. Members have the role admin or member; admins manage people and **environments**.

**Environment**: One TOPdesk SaaS tenant inside an **organisation**, with credentials for one **mode**. An organisation can hold any number of them.

**Operator-delegated mode**: An **environment** mode in which each member connects their own TOPdesk account through a Connected Application, and MCP acts as that operator.

**Standalone mode**: An **environment** mode in which every member works as one TOPdesk API account that a TOPdesk administrator created.
