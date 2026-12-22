# Direction

## Purpose

Give MCP clients full access to the TOPdesk API, through three tools and code mode. Run it locally over stdio, or use the hosted Worker at `topdesk.mcp.mia.cx` without managing credentials in each client.

## Heading

The hosted Worker is a self-service product: any team signs in, sets up its TOPdesk environments, and invites its people, without the server owner's help.

## Current state

- The hosted dashboard is at `/orgs`. Sign-in goes through a WorkOS environment dedicated to this app, so any number of WorkOS organisations is fine.
- Organisations have `admin` and `member` roles and hold any number of TOPdesk environments.
- An environment is one TOPdesk with one or more sign-in methods: each member's own TOPdesk account (user-delegated integration), and shared identities (application integrations and API accounts).
- MCP clients connect with OAuth (CIMD or DCR), a shared method's header token, or their own TOPdesk headers.

## Decisions

- An environment is a TOPdesk, not a set of credentials, because that's what people think of when they choose one. People work as themselves where they can, and shared methods serve background work and people without an account of their own. Members choose a TOPdesk when they connect an MCP client, and connect their own account there if they haven't yet.
- A client can also act as a shared method next to the member's own account, for one-off jobs, bulk changes and automations. That takes three steps, so it never happens unnoticed: an admin gives the member access to the method, the member ticks it for that client, and each call names it with `as`. The server never falls back to it by itself, because that would get around the member's own permissions in TOPdesk.
- An organisation, not an environment, is the WorkOS organisation. Membership and roles come from WorkOS; environments live in the organisation's Durable Object.
- Opening a dashboard page never waits for WorkOS. Pages use a copy of who is in which organisation, which is refreshed in the background once it's half a minute old. A change made in WorkOS itself can therefore show up one page late. Everything that changes something, and every sign-in of an MCP client, asks WorkOS itself.
- The modes follow TOPdesk's own: user-delegated integrations, application integrations and API accounts. Shared credentials prove TOPdesk admin involvement, because only a TOPdesk administrator can create an application integration or an API account. The dashboard doesn't check TOPdesk permission groups.
- Admins choose each sign-in method's scopes, named as TOPdesk names them for that mode, and methods start with reading only. MCP clients see only the tools and operations their connection can use. The server checks scopes on every request rather than asking TOPdesk to narrow its tokens, so changing them needs no new sign-in. A user-delegated token's own scopes narrow this further; TOPdesk doesn't say what an application integration or API account may do.
- TOPdesk has no user-delegated scopes for changes, assets and most other modules, so a member can add a personal API token for those. It's never shared: it belongs to one member in one environment, and tokens of API accounts are refused. Whatever TOPdesk sign-in has a scope for never uses the API token, so what a member consented to in TOPdesk stays the limit.
- Access is set per sign-in method and per member: a default for everyone, and scopes of their own for the exceptions, never more than the method has. A shared method next to another one starts without access for anyone, because it often can do more than the members themselves. Admins are subject to it too, so being able to manage an environment doesn't mean MCP can use it for you.
- MCP grants are bound to the sign-in method's credential version and to the member, so entering new credentials or removing a member revokes access at once. Saving without a new secret keeps everyone connected.
- Every client connected with OAuth has a record that is checked on each request, so members can revoke their own. Admins cut someone off by changing their access or removing them.
- The audit log exists because TOPdesk can't tell members who share a sign-in method apart. It names records and changed fields but never their contents, covers reads too, and is kept for 90 days unless the organisation chooses otherwise. Changes fail closed: without a log entry, nothing is sent to TOPdesk.
- A shared method's header token isn't tied to a member. Removing a member doesn't rotate it; an admin rotates it by entering the method's secret again.
- The server keeps TOPdesk traffic low, because TOPdesk has no rate limits and asks integrations to be sparing. Reads are reused for 30 seconds per TOPdesk identity, writes by anyone refresh them for the whole tenant, and incident lookups in a script share one list request. Cached answers stay in memory, never in storage.
- Admins describe custom fields per environment, because only they know what a field means and TOPdesk's own list of field names is deprecated. The settings apply to every sign-in method, and they're enforced below all tools, so that no tool gets around them.
- How a team works belongs in instructions per environment, written by its admins, so members don't have to explain it in every conversation. Agents get them from a tool rather than in the server's instructions, because clients cut those off. They guide and don't enforce; scopes and custom settings do that.
- TOPdesk has no parameters for its actions, so a custom field that an event looks at takes that role. MCP sets it, makes the change and puts it back, in separate requests. It can't tell either that a change came through the API, so an admin can also give a field a fixed value that goes along with every creation and update.
- A record is blocked for agents while an admin's chosen field is ticked on it, and also when that can't be checked. Reading stays possible for now; hiding records comes later ([#82](https://github.com/mia-cx/topdesk-mcp/issues/82)).
- Rate limits use Cloudflare's own rate limiter: per member and sign-in method for normal use, with a larger allowance for header tokens, because integrations, imports and triage bots run on those. The server's own background work doesn't count toward anyone's limit.
- Knowledge items can always be found by title, keywords and number, for everyone and without storing anything: the titles are read in bulk for each search, because TOPdesk's API can't filter on them. Semantic search is separate and opt-in, because it keeps an index. It searches the text as well, by meaning and by word. The index holds embeddings and which words occur in which item, never the text, and only finds candidates: each one is read from TOPdesk as the member who searches, so TOPdesk's permissions decide what they see. It lives in one Durable Object per organisation and tenant instead of a vector database, because a tenant has a few thousand items at most. It reads with a shared method, so a member's own sign-in never fills it. Age weighs a little in matches by meaning and only breaks ties in matches by word, so an old item with the exact error code still comes first. Old items that keep turning up are shown to admins instead of hidden, because the knowledge manager has to fix them in TOPdesk.
- Faults and timings go to Sentry in the EU, through an allowlist rather than a blocklist, so that ticket contents never leave through an error report. There are no logs, recordings or browser timings. Instead, each report carries what a structured log would have said: names and numbers about the request and what came before it. Any claim about not retaining data has to stay true for Sentry too.
- Zero data retention is a choice per organisation, because the audit log is worth having by default. It turns off the audit log and Sentry. Semantic search stays separate: an admin turns it on knowing that it keeps an index.
- The web UI uses stock shadcn-svelte components rather than a custom design. TOPdesk MCP isn't a commercial product yet, so the home page only says what it is and links to the dashboard, privacy and terms.
