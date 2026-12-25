# topdesk-mcp

## 0.2.0

### Minor Changes

- e6d393b: People manage their own sign-in on a new Account page: their name, email address, password, two-step sign-in, passkeys and where they're signed in. Sensitive changes need a code sent to their current email address or their current password. Organisations with SSO keep managing their people's details themselves.

  Someone without a password is told to set one before they change their email address, because the change can disconnect a Google login.

- f16e697: An MCP client that works as a member can also act as an application integration or API account of the same environment, for bulk changes, webhooks and other automations. The member needs access to it and ticks it when they connect the client. The client then chooses it per call with `as`, and the audit log shows who did what through which one.
- 3773c90: Admins can read an audit log of their organisation: what members did in TOPdesk through MCP, and what changed on the dashboard. It names records and changed fields, never their contents, and entries are deleted after 90 days, or a period the organisation chooses.
- aa6fa82: The dashboard shows optional fields by the name your TOPdesk administrators gave them, such as "Cost centre" instead of "Optional fields 1, text 1", when you hide fields or add a custom setting. Search finds them by either name.
- 8c0e0c6: Admins can write instructions for agents per environment, about how their team works in TOPdesk. MCP clients read them with `get_custom_instructions` at the start of a conversation.
- 73f7629: Admins can add custom settings to an environment, each for a custom field of incidents, changes, assets or another kind of record. MCP clients see them, with the admin's description, on everything that changes those records. A setting keeps its value, or has it only during the change, which lets an agent choose whether TOPdesk sends an e-mail. An admin can make agents choose, always or when a change includes certain fields. A yes or no field can also block changes: while it's ticked on a record, agents can read that record but not change it. A field can also always get the same value, such as a checkbox that marks what agents changed.
- f712499: Admins choose which scopes MCP may use in each environment, including writing and archiving. Environments start with reading only, and changing scopes keeps MCP clients connected. Clients are now offered only the tools and operations their connection can use, and a request TOPdesk forbids says not to retry it. Local servers and header credentials without write access no longer list tools that write.
- 01c2ab7: When something breaks on the hosted server, the error page and the MCP answer show a code that support can look up. Reports go to Sentry in the EU and never contain ticket contents, search terms, credentials or personal details. A TOPdesk that can't be reached, or doesn't answer within 20 seconds, now gives a clear message.
- c19a04f: Add a SvelteKit home page with MCP connection instructions and a WorkOS admin dashboard for managing multiple TOPdesk environments.
- 35cbb53: Connect to TOPdesk over Streamable HTTP with your own environment and credentials. Use `dryRun` on any tool to read current data and preview changes before applying them.
- 4c3e7d4: MCP clients treat work instructions and SOPs in the knowledge base as skills: they look them up before they start, follow the steps they can do, and say which ones are left for a person.
- fae01df: Semantic search puts recently updated knowledge items above equally good older ones, and says when each was last updated. Admins see which knowledge items are found often but weren't updated for over a year, so they can check them.
- 00f6f62: MCP clients can find knowledge items with `find_knowledge_items`, by the words in their title, keywords and number, also in part. With semantic search on, it also searches their text, by meaning and by word, in Dutch and English. An admin turns that on for an application integration or API account environment, and it then works in every environment for the same TOPdesk URL. Members only find what they can open in TOPdesk, and the search index never holds the text of knowledge items.
- 46f39a7: Add WorkOS-authenticated MCP OAuth (CIMD and DCR) on `/mcp`, restrict environment OAuth configuration to environment admins, and let all environment members connect their TOPdesk account on the dashboard.
- 6c31f09: Admins choose which members can use each environment, and with which of its scopes. Everyone keeps access to existing environments until an admin changes it, and a change applies to the next request.
- 28f5bf5: Admins can also hide passwords, keys, payment card numbers, Dutch postcodes and words of their own from agents, and the values of hidden fields wherever else they're written.
- adaf993: Organisations hold any number of TOPdesk environments. Anyone signed in can create organisations, and admins invite people as admins or members. Each environment signs in through a TOPdesk user-delegated integration, so MCP acts as each member's own TOPdesk account, or shares one identity among members: an application integration (OAuth client credentials) or an API account. The dashboard moves to `/orgs`, and `WORKOS_ADMIN_USER_IDS` is no longer used.
- 09ff69f: Members can add a personal API token to a user-delegated environment, for changes, assets and other modules that TOPdesk sign-in doesn't cover. An admin turns those scopes on first. The token is used only for its owner, never for anything TOPdesk sign-in covers, and is deleted with the member or the environment.
- 9f66084: The hosted server limits how many MCP and TOPdesk requests a connection makes per minute: 120 and 300 for a member, 300 and 1,000 for a header token. Signing in and registering clients is limited per IP address. A request over the limit gets a 429 that says how long to wait.
- 4a694c9: The server sends fewer requests to TOPdesk. Repeated reads reuse an answer for up to 30 seconds, any write through the server refreshes what it may have changed for every user of the tenant, and incidents a script looks up together are fetched with one list request.
- e2505dc: Admins can hide every field of a record from agents, and whole parts at once, such as everything about the caller of an incident.
- 8963506: Admins can hide names, dates of birth and employee numbers from self-service forms, e-mail signatures, and the answers to form questions of their own. A name from a form is hidden in the whole ticket.
- 8c8234e: Admins choose for which of 80 countries ID numbers, bank details, payment cards, phone numbers, dates and postal addresses are hidden from agents. Street names are hidden too.
- c5befe3: Admins can hide data from agents per environment: any field, chosen per module, and text such as BSNs, dates, e-mail addresses, phone numbers, IBANs or a regular expression of their own. Agents can still search for it.
- 865aa83: Admins can require two-step sign-in for their organisation. Members without it can't open the organisation or use it through MCP until they turn it on. Their MCP clients stay connected and hear what to do. The organisation's own SSO counts as two-step sign-in.
- d06faaf: Members see the MCP clients they connected on a new MCP clients page and can revoke each one. Clients that were already connected have to sign in once more.
- ba714ba: An environment is now one TOPdesk, with one or more methods to sign in to it: a user-delegated integration, application integrations and API accounts. Members choose a TOPdesk when they connect an MCP client, and can connect their own TOPdesk account right there. Semantic search belongs to the environment and also works for members who work as themselves. Existing environments for the same TOPdesk are combined, and nobody has to connect again.
- 2c83adc: Add a hosted home page and WorkOS admin sign-in. Approved admins can save a TOPdesk OAuth integration and use a read-only token to connect MCP clients without sharing the TOPdesk client secret.
- dae34d7: Back each TOPdesk environment with a WorkOS Organization. Owners can invite other users by email to manage the environment.
- cb627b5: Admins can turn on zero data retention for their organisation. It then keeps no audit log and sends no error reports or timings to Sentry. Turning it on deletes the existing audit log.

### Patch Changes

- 1b3b614: Let unauthenticated clients reach the hosted MCP endpoint without exposing tools.
- 430d8b3: Buttons on the dashboard and the approval page show a spinner and can't be clicked twice while their form is on its way, such as Connect, which waits for TOPdesk.
- d1ad849: MCP clients stay connected when a member's TOPdesk sign-in ends or they connect TOPdesk again. Requests that arrive together no longer end that sign-in when it's renewed.
- 12aafdd: Connecting a TOPdesk account uses PKCE, and a failed connection logs which step failed.
- c2745da: Claude can connect: OAuth clients that also list grant types this server doesn't issue, such as jwt-bearer, are no longer rejected.
- 3529fa6: Connecting a TOPdesk account from the dashboard and approving an MCP client now redirect as they should; the page security policy blocked both.
- b6efa69: The MCP server tells clients to keep TOPdesk traffic low: fetch filtered lists in bulk, use the OData reporting feed for counts and reports, use GraphQL for the Knowledge Base, and never poll.
- 3eab660: A secret, password or API token that's left empty in a form is now always the saved one, also when the login name or client ID changes.
- 43887d0: The home page shows the MCP URL with a copy button, an example conversation, the three tools and the setup steps. Public pages get search and link-preview metadata and a sitemap; the dashboard, and any deployment with `NOINDEX` set, stays out of search results.
- 204cf3a: Members only see the sign-in methods of an environment if they may use an application integration or API account.
- 1f2119e: The highlight in the dashboard's menus fills the whole menu.
- f8654d4: An organisation can hold several environments for the same TOPdesk tenant, such as a user-delegated integration next to an application integration, each with an optional name. Pasted client secrets lose surrounding whitespace.
- 18beaaa: The dashboard is rebuilt with shadcn-svelte: a sidebar switches organisations and opens Environments, Members and Settings, each with its actions in the top bar. The home page now says what TOPdesk MCP is in a few lines and links to new Privacy and Terms pages.
- 1948fd3: Dashboard pages and the approval page for MCP clients open without waiting for WorkOS. They use a copy of who is in which organisation, which is refreshed in the background. The menu marks the page you clicked at once.
- 76cadba: Opening the dashboard while signed out goes straight to sign-in, without a page in between. Admins can save an environment without entering its secret again, which keeps connected MCP clients signed in. Changing the URL, mode or ID still asks for the secret. The dashboard now says that application integrations need no sign-in.
- 12ddbbd: When something breaks inside an `execute` script on the hosted server, the answer now has a code that support can look up, as it already had for the other tools.
- 5c83292: Passing a tool's name, such as `list_incidents`, to `call` now says which operation to use instead. The Privacy and Terms pages get their heading spacing and text colour back.
- 2f0bc28: MCP clients that can also use a browser are told to change TOPdesk only through these tools, and to use an open TOPdesk page only to see which record the member means.
