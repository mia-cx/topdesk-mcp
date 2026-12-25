# TOPdesk MCP

<a href="https://0rwx.com">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://0rwx.com/static/AI-W-dark.svg">
    <img alt="AI:W" src="https://0rwx.com/static/AI-W-light.svg" height="48">
  </picture>
</a>

Search TOPdesk, work with tickets and assets, and query reports from an MCP client. This server is developed with the [TOPdesk API](https://developers.topdesk.com/).

Three tools cover 606 distinct method and path combinations in the API Explorer and 388 reporting tables. The client loads operation schemas only when it asks for them.

## Connect

### Hosted MCP

Open the [TOPdesk MCP home page](https://topdesk.mcp.mia.cx/) for connection instructions.

**Set up an organisation.** Sign in on the [dashboard](https://topdesk.mcp.mia.cx/orgs) and create an organisation; you become its admin. Anyone can create as many organisations as they need. Admins invite people by email as admins or members, change roles, and add any number of TOPdesk environments. An environment is one TOPdesk, such as `example.topdesk.net`, with one or more methods to sign in to it:

- **User-delegated integration**, at most one per environment. Each member connects their own TOPdesk account, and MCP acts as them with their permissions. In TOPdesk, create one under **Connected applications → User-delegated integrations** with `https://topdesk.mcp.mia.cx/oauth/callback` (or `https://staging.topdesk.mcp.mia.cx/oauth/callback` for staging) as its redirect URI, and enter its client ID and secret.
- **Application integration.** Members with access work through one integration client, with the permissions a TOPdesk administrator ticks for it. Create it under **Connected applications → Application integrations** and enter its client ID and secret. MCP gets its token with the OAuth client credentials flow, so it needs no redirect URI.
- **API account.** Members with access work as one TOPdesk API account. A TOPdesk administrator creates the account under Supporting Files and an application password for it; enter its login name and application password.

With a user-delegated integration members work as themselves, and an application integration or API account next to it does the background work, such as [semantic search](#hosted-mcp). Give methods of the same kind a name to tell them apart.

**Manage your account.** Your email address at the bottom of the menu opens **Account**, where you change your name, email address and password, turn two-step sign-in on or off, remove passkeys, and sign out other browsers. A change to your email address, two-step sign-in or passkeys, and a first password, needs a code sent to your current address. Changing a password needs the current one. A new email address counts once you enter the code sent to it. If your organisation signs you in through SSO, it manages your details. You can then only sign out other browsers here, and turn on two-step sign-in when another organisation of yours requires it. Signing out other browsers doesn't disconnect MCP clients, which you revoke under **MCP clients**.

**Add a personal API token.** TOPdesk sign-in covers incidents, reading knowledge items and reading services. For changes, assets and other modules, an admin turns on their scopes for the user-delegated integration, and each member who needs them chooses **Add API token** on the dashboard and enters their TOPdesk login name and an application token. In TOPdesk, open the user menu at the top right, then **My settings → Application tokens → Add**. The operator needs the permissions **REST API** (read) and **Use application tokens** (write). MCP checks the token with TOPdesk once before saving it, refuses tokens of API accounts, and uses it only for that member and only for what TOPdesk sign-in doesn't cover. Without a token, everything else keeps working and those operations aren't offered.

**Choose scopes.** Each sign-in method has scopes that decide what MCP may do with it, named as TOPdesk names them: `incidents.write` for a user-delegated integration, **Write tasks** for an application integration, and read, write and archive per module for an API account. Sign-in methods start with reading only, and scopes that need a personal API token start off. MCP clients see only the tools and operations their scopes allow. A change applies to the next request, though a connected client may need to reconnect to list new tools. A scope works only if TOPdesk allows it too.

**Choose who has access.** Each sign-in method has a default for members, all of its scopes or no access, and an admin can give any member their own scopes or no access. This counts for admins too. An application integration or API account added next to another method starts without access for anyone. Members only see environments they can use, and a change applies to their next request. The header token of an application integration or API account isn't tied to a member, so whoever holds it gets all of its scopes.

Entering a new secret or deleting a sign-in method signs out every MCP client connected with it. Left empty, the saved secret or password stays and so does everyone's connection, also when you change the login name or client ID. Only another kind of sign-in method needs a secret of its own. A personal API token works the same way. Changing the URL, kind or client ID also deletes every member's TOPdesk sign-in and personal API token. Removing a member revokes their access and deletes theirs at once. Saving does not test credentials; TOPdesk checks them on the first live request.

**Find knowledge items.** The tool `find_knowledge_items` finds knowledge items by the words in their title, keywords and number, also in part: `reset` finds "Wachtwoordreset". TOPdesk's API can't filter on those, so for each search MCP reads the titles of all knowledge items in bulk, as the member who searches, usually with one request per language and per 1,000 items. Answers are reused for 30 seconds.

Clients are told to look for relevant knowledge items before they start, and to treat work instructions and SOPs as skills: they read the whole item, follow the steps they have tools for, and say which ones are left for a person. So a procedure that's written once works for operators and agents.

**Turn on semantic search.** TOPdesk's API can't search the text of knowledge items either, so for that MCP can keep a search index of them. On the environment's page an admin turns on **Semantic search**. It needs an application integration or API account that can read knowledge items, because the index is made in the background. MCP then reads the knowledge items with that one, in every language they have, and `find_knowledge_items` searches the index for everyone who may read knowledge items in the environment, also when they work as themselves. It finds them by meaning, also across Dutch and English, and by any word in the text, such as an error code or a product name. Of equally good matches, the one updated last comes first. Each match is read from TOPdesk as the member who searches, so nobody finds what they can't open.

Knowledge items that turned up at least 5 times in the last 30 days, but weren't updated for over a year, are listed on the environment's page, so an admin can check them. The **Environments** page says how many there are. Only what members got to see is counted, not who searched or for what, and nothing is counted with zero data retention.

The index follows changes within an hour, and new translations and removed items every night. It reads up to 50 items per request, one request at a time. When only a few items changed it reads those one by one, at most one per second. For 2,000 knowledge items in two languages that takes about 52 TOPdesk requests a day, plus a sign-in per update for an application integration. The page shows how many are indexed, when that was last updated, and what went wrong if it failed. Turning it off deletes the index, and so does deleting the environment, the organisation or the sign-in method it reads with, or removing that method's scope.

**Add custom settings.** On the environment's page, an admin can add settings for a custom field of incidents, changes, change activities, operational activities, reservations, visitors, persons, person groups, operators, operator groups, branches, locations or assets. Each has a name, a description that tells agents when to use it, and one of four behaviours:

- **Keep the value.** Agents fill in the field when they create or change a record.
- **Only during the change.** MCP fills in the field, makes the change, and puts the old value back, in three requests. TOPdesk events can look at the field in between. For example, a checkbox "No e-mail" that is a condition of the event that sends one lets an agent close incidents without mailing the callers. If the field has the value already, it stays that way. If the old value can't be put back, the agent hears that the change itself succeeded and the field is still set.
- **Block changes when ticked.** For records that only people may handle. While the field is ticked, every change to the record through MCP is refused: updates, but also actions, attachments, archiving and links to assets. That needs permission to read the record too, because a record that can't be checked can't be changed. Agents can still read it. Someone who ticks the field in TOPdesk at the very moment that an agent changes the record can be too late. What TOPdesk itself changes because of another record isn't checked, such as closing the partials of a major incident, and neither are webhooks that start an automation.
- **Always fill in.** The admin gives a fixed value, such as a ticked checkbox "Changed by AI", so that people can filter and report on what agents changed and use it in TOPdesk events. MCP adds it to every creation and update, in the same request, and it replaces what an agent put in that field. Agents don't see the setting. Changes that can't carry a custom field, such as attachments, time spent, escalating and archiving, go out without it.

A long text can only keep its value, because TOPdesk can add to it instead of replacing it. Agents pass settings by name in `settings`, next to `body`. An admin can require a value, always or only when the change includes certain fields, such as `processingStatus` and `closed`. The change is then refused until the agent chooses. Settings apply to every sign-in method of the environment and from the next request, though a connected client may need to reconnect to see them. They don't apply to clients that connect with their own TOPdesk headers or to the local server.

**Hide data from agents.** Under **Redaction** on the environment's page, an admin chooses what agents don't get to see. It shows as `[redacted]` in every answer, whichever tool, sign-in method or client asked:

- **Fields**, per type of record: incidents, changes, persons and so on. The page lists the ones that agents can read in this environment. TOPdesk doesn't say which modules somebody bought, so MCP asks each module that the sign-in methods have a scope for, with one small request, when an admin opens the page and at most once a day once every module answered. A module that refuses is under **Not available to agents here**, and one that didn't answer stays in the list. Everything in TOPdesk's answers can be hidden, one field at a time or a whole part at once, such as everything about the caller. With the ID of a ticket hidden, agents can still work with it by its number. For assets it shows the fields of your own TOPdesk. Optional fields have the name your TOPdesk administrators gave them, see [below](#names-of-optional-fields). A field that's hidden in persons still shows inside other records, such as the caller of an incident, so hide it there too. Reports and searches can contain any type of record, so every hidden field counts there. The text of a request or action is hidden in the lists of requests, actions and the progress trail too, and with any hidden field an asset's history doesn't show what changed.
- **Text in any field**: social security and ID numbers, including those of care professionals such as BIG numbers, dates, e-mail addresses, phone numbers, bank details, payment cards, postal addresses, passwords, keys, words of your own, or a regular expression in [RE2 syntax](https://github.com/google/re2/wiki/Syntax). It's also found when formatting splits it up. Of e-mail addresses you can keep the domain visible, as `[redacted]@example.com`, so that agents can tell which customer an unknown sender belongs to. That also works for e-mail fields, unless you hide the whole field. Dates that TOPdesk stores as a date and time, such as a target date, stay visible too, because agents plan with them. Hide those by field.
- **Countries**. What numbers, dates and addresses look like differs per country, so an admin chooses which of 80 countries to look for. Numbers with a check digit have to have the right one. IBANs, phone numbers with a country code and the large card networks are found whatever the country, and so is a number behind a word for it, such as "passport no." or "rekeningnummer", even with a typing error in it. Choose only the countries you need: in some of them many ordinary numbers look like an ID or a phone number. Of an address the street, house number and postcode are hidden, and the town stays. Not every country has rules for everything: for some there's no format that sets an ID number apart from other numbers.
- **Passwords and keys**. A password is what follows a word for it, such as "wachtwoord:", "ww", "pincode" or "password is", in some thirty languages. Without a colon it needs a digit, symbol or capital in it, so that "the password is expired" stays readable. A password without such a word near it stays visible. A key is a text without spaces of at least 24 characters, or the length you choose, in which letters and digits keep alternating. Keys with a known prefix, such as `ghp_` or `sk-`, can be shorter. Words, file names, and numbers without letters, such as personnel numbers, aren't keys, and neither are TOPdesk's own IDs. About 1 in 60 random keys of 24 characters looks too much like a word to be recognised, and fewer of the longer ones.
- **Names, dates of birth and employee numbers**. TOPdesk puts the answers of a self-service form in the text of the ticket, under or behind their question, such as "Voor- en achternaam", "Geboortedatum" or "Employee number". MCP knows many of those questions, in the larger European languages. **Names** also hides who wrote each message in a ticket's text, names behind a title or "my name is", and initials with a last name, such as "M.M. Mann". A name from a form is hidden in the whole ticket, also in the subject and the actions. A name in an ordinary sentence stays visible.
- **Signatures**. Everything below a closing such as "Met vriendelijke groet" or "Kind regards", up to the next message, at most 25 lines. Anything somebody writes below their signature goes with it.
- **Your own form questions**, one per line. MCP hides the answer on the same line or the line below.
- **Words and names**, one per line. Capitals and accents don't matter, and it has to be the whole word: "Jan" leaves "januari" alone.
- **Hidden values in other fields**, a choice per type of record. When the caller's name is hidden, it's then hidden in the text of the ticket too, in any order and also the first or last name by itself, if that has its capital. For the requests, actions and progress trail of a record, MCP also reads the record itself, and for a list without the hidden field it asks TOPdesk for that field too and leaves it out of the answer. In a list each record is checked for its own values. In reports and searches it only works with what's in the answer. A nickname or a typing error stays visible.

Agents can still search and filter on hidden data: TOPdesk compares the real values, and the records it finds come back redacted. So an agent that guesses can find out whether a record contains something. A change that contains `[redacted]` is refused, because it would replace the real text. With hidden text, files such as PDFs aren't shown either, because they can't be checked. With hidden fields, reports only come as JSON. It works from the next request, for every sign-in method of the environment, but not for clients that connect with their own TOPdesk headers or for the local server. What someone puts in a chat themselves, or an agent sees in a browser, isn't redacted.

<a id="names-of-optional-fields"></a>**See your own names for optional fields.** TOPdesk administrators name optional fields themselves, such as "Cost centre" for the first text field on the first tab. The redaction and custom settings pages and the audit log show that name. When two fields have the same one, their place is behind it. Search finds a field by either. Optional fields that aren't in use are left out of the redaction page until you search for them, except the ones you hid, and are under **Other fields** in a custom setting. MCP stores which field you chose and not its name, so a renamed field stays hidden.

The names come from TOPdesk's operation `GET /tas/api/optionalfields/{table}/fields/{type}`. It needs a sign-in method with **Everything else: Read**, which only an API account or a member's personal API token can have. MCP asks for one type of record when an admin opens a page that shows it, keeps the names, and asks again at most once a day, or when the sign-in methods change. Without an answer the fields have plain names, such as "Optional fields 1, text 1", and MCP tries again after ten minutes. TOPdesk's API has no operation for the names of the tabs, or for your own word for a branch or a caller.

**Connect with OAuth (CIMD or DCR).** Point an OAuth-capable MCP client (such as Claude) at `https://topdesk.mcp.mia.cx/mcp` using either Client ID Metadata Documents (CIMD) or Dynamic Client Registration (DCR). Sign in when prompted and choose an environment. If it has a user-delegated integration and you haven't connected your TOPdesk account yet, you do that right there. Otherwise you choose the application integration or API account to work through.

**Use a browser next to MCP.** Some clients can also see or control the member's browser. They're told to use an open TOPdesk page only to see which record the member means, and MCP for everything else. A change made in the page skips scopes, custom settings and the audit log. MCP can't enforce this in the browser.

**Act as the integration.** Some work is better done by an application integration or API account than by a person, such as bulk changes, triggering webhooks or other automations. Members who have access to one next to their own TOPdesk account can tick **Also let Claude act as …** when they connect a client. The tools then have an extra option, `as`, with the name of that sign-in method. Clients are told to use it only when you ask for it, and never because something was refused for you. Without the tick, the option isn't there. TOPdesk shows the integration as the one who made the change, and the audit log shows who asked for it.

**See and revoke MCP clients.** The **MCP clients** page lists the clients you connected with OAuth, with their environment and when you last used them. Revoking one signs it out at once. Clients drop off the list after 30 days without use. They don't depend on your TOPdesk sign-in: if that ends or you disconnect it, clients stay connected and hear where you can connect TOPdesk again, and then they carry on.

**Write instructions for agents.** On the environment's page, an admin can describe how the team works in TOPdesk, such as what each status means, which dates to trust and when to escalate. Markdown works. MCP clients then get the tool `get_custom_instructions`, and every other tool tells them to call it first, once per conversation. A change counts from the next conversation. The instructions guide agents but don't enforce anything: use scopes and custom settings for what must never happen.

**Read the audit log.** Admins see what members did through MCP and what changed on the dashboard: who, with which client, in which environment, the operation, the record's number or ID, the names of the fields that changed and the custom settings used, and the result. It also shows requests that were refused because of scopes or a custom setting. Ticket contents, search terms and credentials are never logged. A change is logged before it's sent to TOPdesk, and isn't sent if that fails. Requests with a header token are logged as **Header token**, because they aren't tied to a member. Entries are deleted after 90 days, or after the period an admin chooses under **Settings**, from 30 days to 2 years.

**Require two-step sign-in.** An admin turns it on under **Settings**, once they have it on for their own account. Members without it can't open the organisation or connect an MCP client to it until they turn it on under **Account**. MCP clients they connected before stay connected, but every TOPdesk request is refused with that explanation, and works again once they have it. Someone who signs in through the organisation's own SSO doesn't need it, because the identity provider takes care of that. WorkOS doesn't say whose SSO was used, so this only counts for people with one organisation that has SSO. An MCP client connected before this setting existed has to be connected again to count. Header tokens keep working, because they aren't tied to a member.

**Turn on zero data retention.** An admin turns it on under **Settings**. The organisation then has no audit log, the existing one is deleted, how often knowledge items are found isn't counted, and nothing about the organisation goes to Sentry, so faults show no code either. Its environments, sign-ins and MCP clients stay stored, because MCP can't work without them, and the index of [semantic search](#hosted-mcp) if an admin turned that on.

**Connect with a header token.** Entering the secret of an application integration or API account shows a configuration with an `X-Topdesk-Connection-Token` header once, for clients without OAuth. Put the token in your MCP client's secret store.

**Connect with your own headers.** This option does not require WorkOS.

Use a Streamable HTTP client that supports custom headers. For `https://example.topdesk.net`, the environment name is `example`. Supply the credentials from your client's secret store.

```json
{
  "mcpServers": {
    "topdesk": {
      "url": "https://topdesk.mcp.mia.cx/mcp",
      "headers": {
        "X-Topdesk-Environment": "example",
        "X-Topdesk-Username": "<API account or operator login name>",
        "X-Topdesk-Api-Key": "<application token>"
      }
    }
  }
}
```

For OAuth, replace the username and API key with `X-Topdesk-Bearer-Token` or the pair `X-Topdesk-Client-Id` and `X-Topdesk-Client-Secret`. Each HTTP request gets its own TOPdesk client. Credentials and session changes last for that request, including all calls in one script. Use stdio for other tenant domains or a session that spans multiple tool invocations.

Hosted tool discovery requires connection credentials. TOPdesk validates direct credentials on live requests, not during discovery. To opt into writes, set `X-Topdesk-Allow-Writes` to `true` in your client.

Each HTTP request runs independently. A separate MCP cancellation notification cannot stop a running script. If you cancel a write-enabled script, check the affected records before retrying.

### Local stdio

1. Install Node.js 22.15 or later for stdio. In the extracted project directory run `npm ci --omit=dev`. For Worker development and the full test suite, use Node.js 22.19 or later and run `npm ci`.
2. Add this entry to your MCP client's stdio configuration. Replace the path and supply credentials through the client's environment or secret store. Use the tenant origin, leaving off `/tas/api`. Choose an API account, operator or OAuth client under [Authentication options](#authentication-options).

```json
{
  "mcpServers": {
    "topdesk": {
      "command": "node",
      "args": ["/absolute/path/to/topdesk-mcp/src/server.js"],
      "env": {
        "TOPDESK_URL": "https://your-tenant.topdesk.net",
        "TOPDESK_USERNAME": "<API account or operator login name>",
        "TOPDESK_API_KEY": "<application token>"
      }
    }
  }
}
```

3. Restart your client and ask it to **find the incident list operation and show the numbers of five incidents**. Discovery also works offline with an empty environment.

The server starts **read-only**. It permits GET requests outside session management, the Knowledge Base GraphQL read endpoint and the asset filter. Set `TOPDESK_ALLOW_WRITES=true` to enable everything else, including authentication changes. Until then, tools that write aren't listed and `search` leaves write operations out. A dry run can still preview one. TOPdesk enforces the configured account's access rights.

## Choose a tool

| Tool | Example input | Result |
| --- | --- | --- |
| `list_incidents` | `{"pageSize":5,"fields":"number,briefDescription"}` | Five incident summaries. Typed workflow tools also cover changes, assets, people and Knowledge Base items. |
| `find_knowledge_items` | `{"query":"can't sign in after a password change"}` | At most five knowledge items with number, title, excerpt, language, date of the last update and link. Searches titles, keywords and numbers, and with [semantic search](#hosted-mcp) also the text and its meaning. |
| `search` | `{"query":"get incidents","limit":3}` | Ranked operation templates with TOPdesk examples and field notes. Use `{}` for families, FIQL syntax and the workflow tool list. |
| `call` | `{"operation":"GET /tas/api/incidents","query":{"pageSize":5}}` | One HTTP response with `ok`, `status`, selected `headers` and `data`. |
| `execute` | `{"code":"return (await search({family:'incident'})).total"}` | The JSON value returned by an async JavaScript body. |

### Preview a workflow

All tools accept an optional boolean `dryRun` (default `false`). Search always returns local results. Read-only operations return real TOPdesk data using the configured credentials. With `dryRun: true`, other operations including login, logout and explicit token exchanges stop before sending a request, even when writes are enabled.

For example, pass this to `execute` to inspect an incident and preview an update.

```json
{
  "dryRun": true,
  "code": "const path = {id:'<incident ID>'}; const current = await call({operation:'GET /tas/api/incidents/id/{id}',path}); if (!current.ok) throw Error('Read failed'); await call({operation:'PATCH /tas/api/incidents/id/{id}',path,body:{briefDescription:'Printer offline'}}); return current.data.briefDescription;"
}
```

The report contains the script's `result` and a `previews` list. The host enforces dry run even if a nested call sets `dryRun: false`. A direct write preview returns `dryRun: true`, `status: null`, `data: null` and a `preview` with the target path, documented query parameters for non-session operations, top-level body field names and documented success responses. With a custom setting that only applies during the change, `before` and `after` in the preview show the requests around it. Whether a record is blocked is checked in TOPdesk, also in a dry run. Use `search` to inspect any schema references. Here `ok: true` confirms local request preparation only. Permissions, server validation and generated values require a live request.

### Inspect an operation

Pass `{"operation":"POST /tas/api/incidents"}` to `search` for parameters, media types, request and success schemas. Follow a schema reference by adding `"ref":"#/components/schemas/IncidentCreateBody"` to the same input. For a shared Knowledge Base route, select a listed `family` in both tools. The default uses the post-migration layout.

### Compose calls in code mode

Pass this body as the `code` string to `execute`. Only the selected fields return to the MCP client.

```js
const incidents = [];
for (const pageStart of [0, 10]) {
  const page = await call({
    operation: "GET /tas/api/incidents",
    query: { pageStart, pageSize: 10 }
  });
  if (!page.ok) throw new Error("TOPdesk returned " + page.status);
  if (page.status === 204) break;
  incidents.push(...page.data.map(({ number, briefDescription }) => ({ number, briefDescription })));
  if (page.data.length < 10) break;
}
return incidents;
```

Each script runs in a fresh sandbox. The host supplies `search` and `call` through JSON messages and keeps credentials outside the sandbox. Await all requests. Each successful live write takes effect immediately, including when a later call fails.

Scripts have 20 combined calls and 30 seconds overall. The requests that a custom setting adds to a change don't count toward the 20. The hosted server runs each script in a Cloudflare Dynamic Worker with direct network access disabled and a 1.5 second CPU budget. The local server runs up to four QuickJS WebAssembly interpreters concurrently, with a 48 MiB heap and 1.5 seconds per uninterrupted turn each.

A tenant request has 20 seconds and an 8 MiB response limit. Tool output defaults to 64 KiB. Locally, adjust `TOPDESK_OUTPUT_BYTES` between 1 KiB and 16 MiB for larger results. Check the HTTP status before retrying a write whose response exceeded the output budget.

### Fewer TOPdesk requests

TOPdesk asks integrations to keep their traffic low, so the server saves requests where it can:

- **Reads are reused for 30 seconds.** A repeated read returns the earlier answer with an `age` header in seconds. Only the same TOPdesk credentials get it, and it stays in memory. If TOPdesk revokes those credentials, an earlier answer can still be repeated until its 30 seconds are up.
- **Writes refresh.** Any write through the server, by any user of the tenant, drops what it may have changed. A write to one incident keeps other incidents, unless they're linked as main, partial or major incidents. Changes made in TOPdesk itself show up within 30 seconds.
- **Incident lookups are combined.** Incidents that a script looks up together by ID or number, for example with `Promise.all`, are fetched with one list request. Each still counts toward the script's 20 calls.

Requests with If-Match or If-None-Match always go to TOPdesk.

### Rate limits

The hosted server limits each connection, so a runaway client can't flood TOPdesk or slow down others:

| Who | MCP requests per minute | TOPdesk requests per minute |
| --- | --- | --- |
| A member, per sign-in method | 120 | 300 |
| A header token, for integrations and other unattended work | 300 | 1,000 |
| Direct TOPdesk credentials, per IP address | 120 | 300 |

Answers from the cache don't count toward the TOPdesk limit. Over a limit, the server answers 429 and asks to wait a minute; a TOPdesk request over the limit isn't sent. Signing in and registering clients is limited to 30 requests per minute per IP address, and token requests to 300. Cloudflare counts per location and approximately, so treat these as safety limits rather than exact quotas. They are set in `wrangler.jsonc` and `src/rate-limits.js`. The local server has no limits.

### Request formats

- **Paths and queries** use raw values. Keep placeholders in the operation and pass `"path":{"id":"..."}` separately. Use arrays for repeated query values. Named headers support Accept, Accept-Language, If-Match and If-None-Match. The server returns redirects to the caller without following them.
- **Bodies** use the first advertised media type, with JSON for wildcards. Supply `contentType` to select another. Pass JSON Patch as an array and XML or plain text as a string.
- **Files** use multipart fields such as `"body":{"file":{"filename":"note.txt","type":"text/plain","base64":"SGk="}}`. Arrays repeat a part. Binary responses provide `data.base64`. Set `binary:true` to preserve exact bytes for any download.
- **GraphQL** uses `{"operation":"POST /tas/api/knowledgeBase/public","body":"{ languages { id name } }"}` with a Self-Service Portal account.
- **Reporting** uses `{"operation":"GET /services/reporting/v2/odata/Incidents","query":{"$top":5,"$select":"id,incidentNumber"}}`. Inspect `GET /services/reporting/v2/odata` and its `/$metadata` route for the tenant's tables. Use `GET /services/reporting/v2/odata/{resource}` for tenant-specific or nested paths. [OData access](https://docs.topdesk.com/en/connecting-a-bi-tool-to-the-topdesk-odata-feed.html)

## Authentication options

Each local server process serves one tenant and identity. Choose one configuration.

### API key for a service account or operator

TOPdesk uses HTTP Basic authentication with a login name and an **application token**. Set `TOPDESK_USERNAME` to the login name and `TOPDESK_API_KEY` to the token. Older configurations can use `TOPDESK_APPLICATION_PASSWORD` in place of the key.

- **Dedicated service account** — Open **New → Supporting Files → API account**. On the Dutch **Nieuw API-account** screen, enter **Naam**, **Vestiging** and **Inlognaam**, tick **Heeft toegang** and save. Under **Applicatietokens → Toevoegen**, create the token and save it when shown. Use **Inlognaam** for the username. [API account guide](https://docs.topdesk.com/nl/api-account.html)
- **Operator** — Open **My settings → Application tokens → Add** and create a token for the operator. [TOPdesk tutorial](https://developers.topdesk.com/tutorial.html)

Assign the account **REST API → Read**, **Use application tokens → Write** and the module permissions it needs. OData reporting also requires **Advanced reporting data access → Read**.

### OAuth 2.0

**Unattended application** — Create an application integration in **Connected applications** and grant the permissions it needs. Replace the username and API key in the example with the following environment entries. [TOPdesk OAuth setup](https://docs.topdesk.com/en/creating-a-new-application-integration.html)

```json
{
  "TOPDESK_URL": "https://your-tenant.topdesk.net",
  "TOPDESK_CLIENT_ID": "<integration client ID>",
  "TOPDESK_CLIENT_SECRET": "<integration client secret>"
}
```

The first authenticated request obtains a token with `client_credentials`. Concurrent calls share it. The server renews it on demand near expiry. This works with read-only access. Automatic exchange requires the client ID and secret as the only credentials.

**Existing access token** — Set `TOPDESK_BEARER_TOKEN` to the raw OAuth access token. It takes precedence over the username and application token. Your token provider handles renewal.

**User-delegated OAuth** — Set the client ID and secret, and enable `TOPDESK_ALLOW_WRITES=true` for explicit session operations. Call `GET /services/oauth/authorize` with `response_type=code`, the client ID, registered redirect URI and a fresh `state`. Open the returned browser URL and verify the callback state. Supply the returned code as `TOPDESK_AUTHORIZATION_CODE` in the server environment, restart and call `POST /oauth/token` with `{"grant_type":"authorization_code","redirect_uri":"<registered URI>"}` as the body.

To refresh, call `POST /oauth/token` with `{"grant_type":"refresh_token"}`. The server uses the latest refresh token in memory or an initial `TOPDESK_REFRESH_TOKEN` supplied at startup. Token exchanges return authentication status. Restarting clears the in-memory tokens.

## Coverage and maintenance

### Releases

Grant `mia-cx/topdesk-mcp` access to the organization Actions secret `CLOUDFLARE_API_TOKEN` for Worker deployments and custom domains. Enable Dynamic Workers on the Cloudflare account and allow GitHub Actions to create pull requests in repository settings.

Run `npx changeset` with each user-facing change. CI checks pull requests and pushes to main. In `mia-cx`, main deploys to `https://staging.topdesk.mcp.mia.cx/mcp` and opens or updates the Changesets release PR. A manual run on main also starts staging and Changesets. Merging the version bump consumes the changesets, deploys to `https://topdesk.mcp.mia.cx/mcp` after staging passes, then publishes the GitHub release. Each deploy verifies tool discovery with placeholder credentials, without contacting TOPdesk.

### Catalog

The bundled snapshot covers the latest versions selected in the [API Explorer](https://developers.topdesk.com/), the SaaS variants and both Knowledge Base layouts. Their 631 definitions share 25 routes. The [OData dictionary](https://developers.topdesk.com/odata_ui/) adds 2,592 fields. The feed root, metadata and resource template bring the searchable total to 997. Historical versions and tenant permissions vary.

Run `npm run test:stdio` to test the local server. For the full suite, use Node.js 22.19 or later and run `npm ci` followed by `npm test`. This builds the Worker and exercises the catalog, stdio and Streamable HTTP against synthetic responses. Use `npm run dev` for local HTTP development.

Run `npm run refresh` to regenerate the compressed snapshot from the public Explorer and reporting dictionary, then rerun the tests. A failed download or coverage check leaves the previous snapshot in place.

### Error reports

The hosted server and its dashboard report faults and server timings to [Sentry](https://sentry.io), in its EU region. A report holds what's needed to find the cause: the stack trace, the page or TOPdesk operation without its IDs, how long it took, what TOPdesk's answer looked like (status, type and size), the tool, the names of the query parameters, the operations before it in the same request, and the ID, mode and scopes of the environment, with the organisation's ID. For the search index, it says how far indexing was. Organisation, connection, mode, tool and operation are tags to filter by. To add something, put it in the `details` of a `Fault` and list its name in `src/lib/scrub.js`, which decides what may be sent; ticket contents, search terms, credentials, names, email addresses and IP addresses never are, and `test/monitoring.test.js` checks that. The error page and MCP answers show a code that finds the report in Sentry.

`PUBLIC_SENTRY_DSN` and `PUBLIC_SENTRY_ENVIRONMENT` are set per environment in `wrangler.jsonc`. Every request is timed on staging and one in ten in production. Leave out the DSN to send nothing. Each deploy labels its reports with the commit and gives Sentry the source maps for it, so a report shows the line in the source. That needs an organization token from Sentry as the `SENTRY_AUTH_TOKEN` secret in GitHub. In the Sentry project, keep **Prevent Storing of IP Addresses** on, with an advanced scrubbing rule that removes anything from `$user.geo.**`, because Sentry derives a location from the sender's IP address even when it doesn't store the address. The local server never reports anything, and neither does an organisation with zero data retention.

### Configure hosted sign-in

1. In the [WorkOS dashboard](https://dashboard.workos.com/), set up **AuthKit**. Register the Worker URL ending in `/auth/callback` as a redirect URI (for example, `https://staging.topdesk.mcp.mia.cx/auth/callback`). If WorkOS asks for a sign-in endpoint, use the same origin ending in `/auth/login`. Under **Roles**, keep the default `member` role and add an `admin` role. The **Account** page offers passwords and two-step sign-in only if they are on in the **Authentication** section of the WorkOS dashboard; for two-step sign-in, set **Features → Multi-factor auth** to **Optional** or **Required**. It needs no other setup, because the server calls the WorkOS Widgets API itself.
2. `WORKOS_CLIENT_ID` and `WORKOS_REDIRECT_URI` are set per environment under `vars` in `wrangler.jsonc`. Set the rest as Cloudflare Worker secrets for both the staging and production Workers. Generate each password separately with `openssl rand -hex 32`.

   | Secret | Value |
   | --- | --- |
   | `WORKOS_API_KEY` | WorkOS API key for the same WorkOS environment as the client ID |
   | `WORKOS_COOKIE_PASSWORD` | Random secret of at least 32 characters to protect dashboard sessions |
   | `TOPDESK_STORAGE_PASSWORD` | Separate random secret of at least 32 characters for TOPdesk credential encryption |

3. For local development, copy `.dev.vars.example` to `.dev.vars.staging`, fill in the values from a WorkOS test environment, and register `http://localhost:8787/auth/callback` with WorkOS. Open `http://localhost:8787/` after starting `npm run dev`.

Semantic search uses Workers AI through the `AI` binding in `wrangler.jsonc`, which needs no setup. With `npm run dev`, that binding still calls Workers AI on your Cloudflare account.

Each organisation's environments live in its own SQLite-backed Durable Object, and each semantic search index in one of its own. Credentials are encrypted with AES-GCM, and only a hash of each header token is stored. Changing the cookie password signs everyone out. Changing or losing the storage password makes stored credentials unreadable, and admins must save their environments again. Without these settings, the home page and direct-header MCP connections remain available.
