<script lang="ts">
  import { page } from "$app/state";

  /** Title, description, canonical URL and link-preview tags for a public page. */
  let { title, description }: { title: string; description: string } = $props();
  let url = $derived(page.url.origin + page.url.pathname);
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={description} />
  <link rel="canonical" href={url} />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="TOPdesk MCP" />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={description} />
  <meta property="og:url" content={url} />
</svelte:head>
