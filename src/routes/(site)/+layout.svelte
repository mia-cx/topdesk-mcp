<script lang="ts">
  import { Button } from "$lib/components/ui/button/index.js";
  let { children } = $props();
</script>

<div class="mx-auto flex min-h-svh max-w-2xl flex-col px-4 sm:px-6">
  <header class="flex h-16 items-center justify-between">
    <a href="/" class="font-semibold">TOPdesk MCP</a>
    <Button href="/orgs" size="sm" data-sveltekit-reload>Dashboard</Button>
  </header>
  <main class="flex-1 py-10">
    {@render children()}
  </main>
  <footer
    class="flex flex-wrap gap-x-5 gap-y-2 border-t py-6 text-sm text-muted-foreground"
  >
    <a href="/privacy" class="hover:text-foreground">Privacy</a>
    <a href="/terms" class="hover:text-foreground">Terms</a>
    <a
      href="https://github.com/mia-cx/topdesk-mcp"
      class="hover:text-foreground"
    >
      Source
    </a>
    <span class="sm:ml-auto">Not affiliated with TOPdesk.</span>
  </footer>
</div>
