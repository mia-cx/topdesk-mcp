<script lang="ts">
  import { Button } from "$lib/components/ui/button/index.js";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
  let mcpUrl = $derived(data.origin + "/mcp");
</script>

<svelte:head>
  <title>TOPdesk MCP</title>
  <meta
    name="description"
    content="An MCP server that lets AI assistants read TOPdesk: incidents, assets, reports and the rest of the TOPdesk API."
  />
</svelte:head>

<h1 class="text-3xl font-semibold tracking-tight">TOPdesk MCP</h1>
<p class="mt-3 text-lg text-muted-foreground">
  Ask your AI assistant about your TOPdesk tickets, assets and reports.
</p>

<dl
  class="mt-10 grid gap-x-6 gap-y-1 sm:grid-cols-[6rem_1fr] sm:gap-y-6 [&>dt:not(:first-child)]:mt-5 sm:[&>dt:not(:first-child)]:mt-0"
>
  <dt class="font-medium">What</dt>
  <dd class="text-muted-foreground">
    An MCP server for the TOPdesk API. It finds the right API call, makes it,
    and can combine several calls in a short script. It only reads unless you
    turn on writes.
  </dd>
  <dt class="font-medium">Who</dt>
  <dd class="text-muted-foreground">
    Teams that run their service desk on TOPdesk and use an MCP client such as
    Claude.
  </dd>
  <dt class="font-medium">Why</dt>
  <dd class="text-muted-foreground">
    Looking something up in TOPdesk takes a lot of clicking. Here you ask in
    plain language and get the answer where you're already working.
  </dd>
  <dt class="font-medium">Where</dt>
  <dd class="text-muted-foreground">
    Hosted at <code class="font-mono text-sm text-foreground">{mcpUrl}</code>.
    You can also run it yourself from the
    <a
      href="https://github.com/mia-cx/topdesk-mcp"
      class="text-foreground underline underline-offset-4"
    >
      source
    </a>.
  </dd>
  <dt class="font-medium">When</dt>
  <dd class="text-muted-foreground">
    Now. It's free and still in development, so things may change.
  </dd>
</dl>

<h2 class="mt-12 font-semibold">Get started</h2>
<ol class="mt-3 list-decimal space-y-2 pl-5 text-muted-foreground">
  <li>
    Sign in to the dashboard, create an organisation and add your TOPdesk
    environment.
  </li>
  <li>
    Add <code class="font-mono text-sm text-foreground">{mcpUrl}</code> to your MCP
    client and sign in when it asks.
  </li>
</ol>
<Button href="/orgs" class="mt-6" data-sveltekit-reload>Open dashboard</Button>
