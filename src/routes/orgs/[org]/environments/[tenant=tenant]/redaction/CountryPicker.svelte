<script lang="ts">
  import ChevronsUpDown from "@lucide/svelte/icons/chevrons-up-down";
  import { Button } from "$lib/components/ui/button/index.js";
  import * as Command from "$lib/components/ui/command/index.js";
  import * as Popover from "$lib/components/ui/popover/index.js";

  let {
    id,
    countries,
    chosen = $bindable(),
  }: {
    id: string;
    countries: { code: string; label: string }[];
    /** The codes of the chosen countries. */
    chosen: string[];
  } = $props();

  let open = $state(false);
  // What was chosen when the list opened is at the top, and stays there while people click.
  let first: string[] = $state([]);
  let sorted = $derived([
    ...countries.filter(({ code }) => first.includes(code)),
    ...countries.filter(({ code }) => !first.includes(code)),
  ]);
  let summary = $derived(
    countries
      .filter(({ code }) => chosen.includes(code))
      .map(({ label }) => label)
      .join(", "),
  );

  function toggle(code: string) {
    chosen = chosen.includes(code)
      ? chosen.filter((other) => other !== code)
      : [...chosen, code];
  }
</script>

{#each chosen as code (code)}
  <input type="hidden" name="countries" value={code} />
{/each}
<Popover.Root
  bind:open
  onOpenChange={(opened) => {
    if (opened) first = chosen;
  }}
>
  <Popover.Trigger {id}>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="outline"
        role="combobox"
        aria-expanded={open}
        class="w-full justify-between font-normal"
      >
        <span class={["truncate", !summary && "text-muted-foreground"]}>
          {summary || "Choose countries"}
        </span>
        <ChevronsUpDown class="opacity-50" />
      </Button>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content class="w-(--bits-popover-anchor-width) p-0" align="start">
    <Command.Root>
      <Command.Input placeholder="Search countries" />
      <Command.List aria-multiselectable="true">
        <Command.Empty>No country found.</Command.Empty>
        {#each sorted as { code, label } (code)}
          <Command.Item
            value={label}
            keywords={[code]}
            onSelect={() => toggle(code)}
            aria-checked={chosen.includes(code)}
            data-checked={chosen.includes(code)}
          >
            {label}
          </Command.Item>
        {/each}
      </Command.List>
    </Command.Root>
  </Popover.Content>
</Popover.Root>
