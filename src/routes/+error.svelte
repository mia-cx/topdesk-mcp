<script lang="ts">
  import { page } from "$app/state";
  import { Button } from "$lib/components/ui/button/index.js";
</script>

<svelte:head><title>{page.status} · TOPdesk MCP</title></svelte:head>
<main class="flex min-h-svh flex-col items-center justify-center gap-4 p-4">
  <p class="text-sm text-muted-foreground">{page.status}</p>
  <h1 class="text-center text-xl font-semibold">{page.error?.message}</h1>
  {#if page.error?.code}
    <p class="max-w-sm text-center text-sm text-muted-foreground">
      If this keeps happening, email
      <a href="mailto:support@mia.cx" class="underline underline-offset-4">
        support@mia.cx
      </a>
      with this code:
      <code class="font-mono break-all text-foreground select-all">
        {page.error.code}
      </code>
    </p>
  {/if}
  <Button href="/orgs" variant="outline">Back to dashboard</Button>
</main>
