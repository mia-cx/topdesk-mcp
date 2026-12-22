<script lang="ts">
  import "../app.css";
  import { clearPending, showPending } from "$lib/pending";
  let { children } = $props();
</script>

<svelte:window onsubmit={showPending} onpageshow={clearPending} />

{@render children()}
