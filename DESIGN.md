# TOPdesk MCP design

The web UI is stock shadcn-svelte (vega style, olive base colour). Components live in `src/lib/components/ui` and come from the shadcn-svelte CLI; theme tokens live in `src/app.css`. Dark mode follows the system.

The home page is plain text: what TOPdesk MCP is, who it's for, why, where it runs and when it's available, then a link to the dashboard. Privacy and Terms sit in the footer.

The dashboard is a sidebar app. The sidebar switches organisations and opens Environments, Members and Settings. Each page has one top bar with its title and its actions (Add environment, Invite), and the content below is a table or a form card. Row actions sit in a menu; destructive actions confirm in a dialog. Every action is an ordinary form post, so the server checks permissions on each one.
