<script lang="ts">
  import { page } from "$app/state";
  import Button from "$lib/components/ui/button.svelte";
</script>

<svelte:head><title>{page.status} · TOPdesk MCP</title></svelte:head>
<section class="site-width py-18">
  <h1 class="display text-4xl">{page.error?.message}</h1>
  <Button href="/orgs" variant="outline" class="mt-7">
    Return to dashboard
  </Button>
</section>
