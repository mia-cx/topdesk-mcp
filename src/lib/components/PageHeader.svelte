<script lang="ts">
  import type { Snippet } from "svelte";
  import { Separator } from "$lib/components/ui/separator/index.js";
  import * as Sidebar from "$lib/components/ui/sidebar/index.js";

  /** The dashboard's top bar: sidebar toggle, page title and the page's actions on one row. */
  let { title, children }: { title: string; children?: Snippet } = $props();
</script>

<svelte:head><title>{title} · TOPdesk MCP</title></svelte:head>
<header class="flex h-14 shrink-0 items-center gap-2 border-b px-4">
  <Sidebar.Trigger class="-ml-1" />
  <Separator
    orientation="vertical"
    class="mr-2 data-vertical:h-4 data-vertical:self-center"
  />
  <h1 class="truncate font-medium">{title}</h1>
  <div class="ml-auto flex items-center gap-2">{@render children?.()}</div>
</header>
