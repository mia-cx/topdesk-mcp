<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";
  import { twMerge } from "tailwind-merge";
  let {
    class: className,
    ...props
  }: Omit<HTMLInputAttributes, "class"> & { class?: string } = $props();
</script>

<input
  {...props}
  class={twMerge(
    "min-h-11 w-full rounded-md border border-border bg-background px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring",
    className,
  )}
/>
