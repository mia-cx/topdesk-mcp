# TOPdesk MCP design

The web UI is stock shadcn-svelte (vega style, olive base colour). Components live in `src/lib/components/ui` and come from the shadcn-svelte CLI; theme tokens live in `src/app.css`. Dark mode follows the system.

The home page says what TOPdesk MCP does in plain words, with no marketing voice. The opening pairs that sentence and the copyable MCP URL with an example conversation that shows the tools at work; below come the three tools, the setup steps, and who, why, where and when. Privacy and Terms sit in the footer.

Public pages carry a title, description, canonical URL and link-preview tags, and the home page describes the app in JSON-LD. `/sitemap.xml` lists the public pages. The dashboard and OAuth pages send `X-Robots-Tag: noindex`, and so does every page on a deployment with the `NOINDEX` variable set, such as staging.

The dashboard is a sidebar app. The sidebar switches organisations and opens Environments, Members and Settings, and the email address at the bottom opens the person's own Account page. Each page has one top bar with its title and its actions (Add environment, Invite), and the content below is a table or a form card. Row actions sit in a menu; destructive actions confirm in a dialog. Every action is an ordinary form post, so the server checks permissions on each one.
