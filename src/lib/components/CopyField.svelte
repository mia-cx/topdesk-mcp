<script lang="ts">
  import { Check, Copy } from "@lucide/svelte";
  import { Button } from "$lib/components/ui/button/index.js";

  /** A read-only value with a copy button, for a URL or token the user pastes elsewhere. */
  let { value, label }: { value: string; label: string } = $props();
  let copied = $state(false);
  let failed = $state(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      failed = true;
      return;
    }
    failed = false;
    copied = true;
    setTimeout(() => (copied = false), 2000);
  }
</script>

<div class="flex items-center gap-2 rounded-lg border bg-muted/50 p-1 pl-3">
  <code
    class="min-w-0 flex-1 font-mono text-sm {failed
      ? 'break-all select-all'
      : 'truncate'}"
    title={value}
  >
    {value}
  </code>
  <Button
    variant="ghost"
    size="sm"
    class="w-24"
    onclick={copy}
    aria-label={(copied ? "Copied " : "Copy ") + label}
  >
    {#if copied}<Check /> Copied{:else}<Copy /> Copy{/if}
  </Button>
</div>
<p role="status" class={failed ? "mt-2 text-sm text-destructive" : "sr-only"}>
  {failed ? "Couldn't copy. Select the URL above and copy it yourself." : ""}
</p>
