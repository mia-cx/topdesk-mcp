<script lang="ts">
  import {
    ArrowDown,
    ArrowRight,
    ArrowUpRight,
    Braces,
    ChevronRight,
    Search,
    SquareTerminal,
  } from "@lucide/svelte";
  import { Tabs } from "bits-ui";
  import Button from "$lib/components/ui/button.svelte";
  import ConfigBlock from "$lib/components/ConfigBlock.svelte";
  import { clientConfig } from "$lib/config";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
  let active = $state("search");
  const tools = [
    {
      name: "search",
      title: "Find an operation",
      details:
        "Look up TOPdesk endpoints and their schemas without sending a request to your tenant.",
      icon: Search,
      input: '{ "query": "list incidents", "limit": 3 }',
    },
    {
      name: "call",
      title: "Make one request",
      details:
        "Read incidents, look up assets, or fetch reporting data using the operation you found.",
      icon: ArrowUpRight,
      input:
        '{ "operation": "GET /tas/api/incidents", "query": { "pageSize": 5 } }',
    },
    {
      name: "execute",
      title: "Combine operations",
      details:
        "Run a JavaScript workflow that calls multiple operations and returns just the fields you need.",
      icon: Braces,
      input:
        'return (await call({ operation: "GET /tas/api/incidents" })).data.map(i => i.number);',
    },
  ];
  const nodes = [
    [33, 51],
    [140, 118],
    [329, 245],
    [493, 102],
    [499, 332],
    [264, 379],
    [64, 326],
  ];
</script>

<svelte:head>
  <title>TOPdesk MCP — Your service desk, in your MCP client</title>
  <meta
    name="description"
    content="Find TOPdesk tickets, assets and reports from your MCP client with a read-only connection from your administrator."
  />
</svelte:head>

<section class="hero site-width">
  <div class="hero-copy">
    <h1 class="display hero-heading">
      Your service desk, in your <em>MCP client.</em>
    </h1>
    <p class="hero-body">
      Find incident tickets, look up assets, and pull reports from TOPdesk
      without leaving your MCP client.
    </p>
    <div class="mt-8 flex flex-wrap gap-3">
      <Button href="#connect">
        Connect your client <ArrowDown size={17} aria-hidden="true" />
      </Button>
      <Button href="#tools" variant="ghost">
        Explore the tools <ArrowRight size={17} aria-hidden="true" />
      </Button>
    </div>
  </div>
  <div class="diagram" aria-hidden="true">
    <svg viewBox="0 0 580 420" fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <pattern id="grid" width="23" height="23" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="1" fill="currentColor" opacity=".24" />
        </pattern>
      </defs>
      <rect width="580" height="420" fill="url(#grid)" />
      <g class="diagram-wires">
        <path
          d="M33 51h59v67h48m0 0h103v127h86m0 0h77V102h87m-164 143h97v87h73m-170-87v134h-65m-22-134H116v81H64"
        />
        <path
          d="M140 118v-45h189v115M329 245v-25h185v-48h35M329 245H193v135h-77M329 245h55v134h80"
          opacity=".35"
        />
      </g>
      {#each nodes as [x, y]}
        <circle cx={x} cy={y} r="4" class="diagram-node" />
      {/each}
      <path
        d="M140 118h103v127h163V102h87"
        class="signal-path"
        pathLength="1"
      />
      <g class="diagram-label">
        <rect x="54" y="95" width="132" height="45" rx="7" />
        <path d="m68 112 6 5-6 5m10 0h8" />
        <text x="95" y="122">MCP client</text>
        <rect
          x="263"
          y="210"
          width="132"
          height="70"
          rx="8"
          class="diagram-center"
        />
        <text x="329" y="240" text-anchor="middle" class="diagram-center-title">
          TOPdesk
        </text>
        <text x="329" y="260" text-anchor="middle" class="diagram-center-sub">
          MCP
        </text>
        <rect x="450" y="80" width="90" height="44" rx="7" />
        <text x="495" y="108" text-anchor="middle">Tickets</text>
        <rect x="447" y="310" width="104" height="44" rx="7" />
        <text x="499" y="337" text-anchor="middle">Reports</text>
        <rect x="220" y="357" width="88" height="44" rx="7" />
        <text x="264" y="384" text-anchor="middle">Assets</text>
      </g>
    </svg>
  </div>
</section>

<section id="tools" class="tool-section border-y border-border bg-surface">
  <div class="site-width py-12 sm:py-18">
    <h2 class="display section-heading">Three ways to work with TOPdesk</h2>
    <Tabs.Root
      bind:value={active}
      orientation="vertical"
      class="tools-grid mt-8"
    >
      <Tabs.List aria-label="MCP tools" class="tool-list">
        {#each tools as tool (tool.name)}
          <Tabs.Trigger value={tool.name} class="tool-trigger">
            <span class="tool-icon">
              <tool.icon size={19} aria-hidden="true" />
            </span>
            <span class="min-w-0 text-left">
              <span class="block font-semibold">{tool.title}</span><code
                class="text-xs text-muted-foreground"
              >
                {tool.name}
              </code>
            </span>
            <ChevronRight
              class="ml-auto shrink-0"
              size={18}
              aria-hidden="true"
            />
          </Tabs.Trigger>
        {/each}
      </Tabs.List>
      {#each tools as tool (tool.name)}
        <Tabs.Content value={tool.name} class="tool-example mt-1 sm:mt-0">
          <div
            class="flex items-center gap-2 font-mono text-sm text-muted-foreground"
          >
            <SquareTerminal size={17} aria-hidden="true" />
            {tool.name}
          </div>
          <pre
            class="mt-4 whitespace-pre-wrap break-words text-sm leading-7"><code
              >{tool.input}</code
            ></pre>
          <p class="mt-4 text-muted-foreground">{tool.details}</p>
        </Tabs.Content>
      {/each}
    </Tabs.Root>
  </div>
</section>

<section id="connect" class="site-width connect-section py-14 sm:py-20">
  <div>
    <h2 class="display section-heading">Connect your client</h2>
    <ol class="connect-steps mt-6">
      <li>
        Sign in on the <a href="/orgs" class="underline underline-offset-4">
          dashboard
        </a>. Create an organisation and add your TOPdesk environment, or accept
        an invite. If the environment acts as each operator, connect your
        TOPdesk account there.
      </li>
      <li>
        In an OAuth-capable MCP client (such as Claude), add <code
          class="font-mono text-sm"
        >
          {data.origin}/mcp
        </code> and sign in.
      </li>
      <li>
        Or, for clients without OAuth, ask your organisation admin for the
        configuration of a standalone environment.
      </li>
    </ol>
  </div>
  <ConfigBlock config={clientConfig(data.origin)} />
</section>

<footer class="border-t border-border">
  <div
    class="site-width flex flex-wrap items-center justify-between gap-4 py-5"
  >
    <a class="brand" href="/">TOPdesk<span class="brand-type">MCP</span></a>
    <Button href="https://github.com/mia-cx/topdesk-mcp" variant="ghost">
      Source on GitHub <ArrowUpRight size={15} aria-hidden="true" />
    </Button>
  </div>
</footer>
