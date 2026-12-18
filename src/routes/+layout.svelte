<script lang="ts">
  import "../app.css";
  import { ArrowUpRight, SquareTerminal } from "@lucide/svelte";
  import { page } from "$app/state";
  import Button from "$lib/components/ui/button.svelte";
  let { children } = $props();
  let admin = $derived(page.url.pathname !== "/");
</script>

<a class="skip-link" href="#main-content">Skip to content</a>
<header class="site-header">
  <nav
    class="site-width flex min-h-20 items-center justify-between gap-3"
    aria-label="Main"
  >
    <a class="brand" href="/">
      <span class="brand-mark">
        <SquareTerminal size={22} aria-hidden="true" />
      </span>
      TOPdesk<span class="brand-type">MCP</span>
    </a>
    <div class="flex items-center gap-2 sm:gap-5">
      {#if !admin}
        <a
          class="hidden min-h-11 items-center text-sm font-semibold hover:underline sm:inline-flex"
          href="#tools"
        >
          Tools
        </a>
        <Button href="/admin" variant="outline" data-sveltekit-reload>
          Open admin setup <ArrowUpRight size={15} aria-hidden="true" />
        </Button>
      {:else}
        <Button href="/" variant="ghost">Back to home</Button>
      {/if}
    </div>
  </nav>
</header>
<main id="main-content" tabindex="-1">
  {@render children()}
</main>
