<script lang="ts">
  import { page } from "$app/state";
  import { Button } from "$lib/components/ui/button/index.js";
</script>

<svelte:head><title>{page.status} · TOPdesk MCP</title></svelte:head>
<main class="flex min-h-svh flex-col items-center justify-center gap-4 p-4">
  <p class="text-sm text-muted-foreground">{page.status}</p>
  <h1 class="text-center text-xl font-semibold">{page.error?.message}</h1>
  <Button href="/orgs" variant="outline">Back to dashboard</Button>
</main>
