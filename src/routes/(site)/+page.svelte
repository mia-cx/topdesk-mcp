<script lang="ts">
  import { ArrowRight } from "@lucide/svelte";
  import CopyField from "$lib/components/CopyField.svelte";
  import PageMeta from "$lib/components/PageMeta.svelte";
  import { Button } from "$lib/components/ui/button/index.js";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
  let mcpUrl = $derived(data.origin + "/mcp");
  const description =
    "An MCP server for the TOPdesk API. Ask Claude, ChatGPT or another MCP client about your incidents, changes, assets and reports.";

  const tools = [
    {
      name: "search",
      does: "Finds the TOPdesk API operation for a question and returns its parameters, without contacting your TOPdesk.",
    },
    {
      name: "call",
      does: "Makes one request to your TOPdesk, such as listing incidents or looking up an asset.",
    },
    {
      name: "execute",
      does: "Runs a short script that combines several requests and returns only the fields you need.",
    },
  ];

  let jsonLd = $derived(
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "TOPdesk MCP",
      description,
      url: data.origin + "/",
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Any",
      offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
    }),
  );
</script>

<PageMeta
  title="TOPdesk MCP: connect TOPdesk to your AI assistant"
  {description}
/>
<svelte:head>
  {@html `<script type="application/ld+json">${jsonLd}</` + `script>`}
</svelte:head>

<section class="grid items-center gap-10 md:grid-cols-2">
  <div>
    <h1 class="text-4xl font-semibold tracking-tight text-balance">
      Connect TOPdesk to your AI assistant
    </h1>
    <p class="mt-4 text-lg text-muted-foreground">
      TOPdesk MCP is an MCP server for the TOPdesk API. Ask Claude, ChatGPT or
      another MCP client about your incidents, changes, assets and reports, and
      get answers from your own TOPdesk.
    </p>
    <div class="mt-6 grid gap-3">
      <CopyField value={mcpUrl} label="MCP server URL" />
      <Button href="/orgs" class="justify-self-start" data-sveltekit-reload>
        Open dashboard <ArrowRight />
      </Button>
    </div>
  </div>

  <figure
    class="rounded-xl border bg-card p-4 text-sm shadow-sm"
    aria-label="Example conversation"
  >
    <p class="text-xs text-muted-foreground">Example</p>
    <p
      class="mt-3 ml-auto w-fit max-w-[85%] rounded-lg bg-primary px-3 py-2 text-primary-foreground"
    >
      Which open incidents mention the printer?
    </p>
    <ol class="mt-3 grid gap-1 font-mono text-xs text-muted-foreground">
      <li><span class="text-foreground">search</span> "list incidents"</li>
      <li>
        <span class="text-foreground">call</span> GET /tas/api/incidents
      </li>
    </ol>
    <p class="mt-3 w-fit max-w-[85%] rounded-lg bg-muted px-3 py-2">
      Two open incidents mention the printer: I 2412 021, a paper jam on the
      third floor, and I 2412 034, which asks for new toner.
    </p>
  </figure>
</section>

<section class="mt-20">
  <h2 class="text-xl font-semibold">Three tools for the whole API</h2>
  <p class="mt-2 max-w-2xl text-muted-foreground">
    Between them they cover the 606 operations in the TOPdesk API Explorer and
    388 reporting tables. They only read unless you turn on writes.
  </p>
  <dl class="mt-6 grid gap-6 sm:grid-cols-3">
    {#each tools as tool (tool.name)}
      <div>
        <dt class="font-mono text-sm font-medium">{tool.name}</dt>
        <dd class="mt-1 text-sm text-muted-foreground">{tool.does}</dd>
      </div>
    {/each}
  </dl>
</section>

<section class="mt-20">
  <h2 class="text-xl font-semibold">Set it up</h2>
  <ol
    class="mt-4 grid list-decimal gap-3 pl-5 text-muted-foreground marker:text-foreground"
  >
    <li>
      Sign in to the <a
        href="/orgs"
        class="text-foreground underline underline-offset-4"
        data-sveltekit-reload
      >
        dashboard
      </a> and create an organisation for your team.
    </li>
    <li>
      Add your TOPdesk environment and how to sign in to it. Either each person
      connects their own TOPdesk account, or a TOPdesk administrator creates one
      integration that people share.
    </li>
    <li>
      Add <code class="font-mono text-sm text-foreground">{mcpUrl}</code> to your
      MCP client and sign in when it asks.
    </li>
  </ol>
</section>

<section class="mt-20">
  <h2 class="text-xl font-semibold">About</h2>
  <dl
    class="mt-4 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[8rem_1fr] sm:gap-y-4 [&_dt:not(:first-child)]:mt-4 sm:[&_dt:not(:first-child)]:mt-0"
  >
    <dt class="font-medium">Who it's for</dt>
    <dd class="text-muted-foreground">
      Teams that run their service desk on TOPdesk and use an MCP client.
    </dd>
    <dt class="font-medium">Why</dt>
    <dd class="text-muted-foreground">
      Finding something in TOPdesk takes a lot of clicking. Asking in plain
      language is faster.
    </dd>
    <dt class="font-medium">Where</dt>
    <dd class="text-muted-foreground">
      Hosted here, or run it yourself from the <a
        href="https://github.com/mia-cx/topdesk-mcp"
        class="text-foreground underline underline-offset-4"
      >
        source on GitHub
      </a>.
    </dd>
    <dt class="font-medium">When</dt>
    <dd class="text-muted-foreground">
      Available now and free while it's in development, so things may change.
    </dd>
  </dl>
</section>
