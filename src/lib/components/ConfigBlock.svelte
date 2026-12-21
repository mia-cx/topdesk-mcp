<script lang="ts">
  import { Check, Copy } from "@lucide/svelte";
  import { Button } from "$lib/components/ui/button/index.js";
  let { config }: { config: string } = $props();
  let feedback = $state("");
  let copiedConfig = $state("");
  let copied = $derived(feedback === "Copied" && copiedConfig === config);

  async function copy() {
    try {
      await navigator.clipboard.writeText(config);
      copiedConfig = config;
      feedback = "Copied";
    } catch {
      feedback =
        "Could not copy. Select the configuration and copy it manually.";
    }
  }
</script>

<div class="relative rounded-lg border bg-muted">
  <Button
    variant="ghost"
    size="sm"
    onclick={copy}
    class="absolute top-2 right-2"
  >
    {#if copied}<Check /> Copied{:else}<Copy /> Copy{/if}
  </Button>
  <pre class="p-4 pr-24 text-sm break-all whitespace-pre-wrap"><code
      >{config}</code
    ></pre>
  <span
    role="status"
    class={feedback === "Copied" || !feedback
      ? "sr-only"
      : "block px-4 pb-3 text-sm"}
  >
    {feedback}
  </span>
</div>
