<script lang="ts">
  import { Check, Copy } from "@lucide/svelte";
  import Button from "./ui/button.svelte";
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

<div class="config-block rounded-xl border border-border bg-surface">
  <div
    class="flex items-center justify-between border-b border-border px-4 py-1"
  >
    <span class="font-mono text-sm text-muted-foreground">mcpServers</span>
    <Button variant="ghost" onclick={copy} class="w-28">
      {#if copied}<Check size={16} aria-hidden="true" /> Copied{:else}<Copy
          size={16}
          aria-hidden="true"
        /> Copy JSON{/if}
    </Button>
  </div>
  <pre class="whitespace-pre-wrap break-all p-4 text-sm leading-7"><code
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
