<script lang="ts">
  import { Checkbox } from "$lib/components/ui/checkbox/index.js";
  import { Label } from "$lib/components/ui/label/index.js";
  import { scopeGroups } from "../../scopes.js";

  let {
    mode,
    checked,
    offered = null,
  }: {
    mode: string;
    /** IDs of the ticked scopes. */
    checked: string[];
    /** IDs to choose from, by default every scope of the mode. */
    offered?: string[] | null;
  } = $props();
  const id = $props.id();
  type Scope = { id: string; label: string };
  type Group = { label: string; scopes: Scope[]; apiToken?: boolean };
  let groups = $derived(
    ((scopeGroups[mode as keyof typeof scopeGroups] ?? []) as Group[])
      .map((group) => ({
        ...group,
        scopes: group.scopes.filter(({ id }) => offered?.includes(id) ?? true),
      }))
      .filter(({ scopes }) => scopes.length),
  );
  let withToken = $derived(groups.filter(({ apiToken }) => apiToken));
</script>

{#snippet fields(group: Group)}
  <div
    role="group"
    aria-label={group.label}
    class="grid gap-2 text-sm sm:grid-cols-[11rem_1fr]"
  >
    <span class="text-muted-foreground">{group.label}</span>
    <div class="flex flex-wrap gap-x-5 gap-y-3">
      {#each group.scopes as scope (scope.id)}
        <Label class="font-normal">
          <Checkbox
            name="scopes"
            value={scope.id}
            checked={checked.includes(scope.id)}
          />
          {scope.label}
        </Label>
      {/each}
    </div>
  </div>
{/snippet}

{#key mode}
  <div class="grid gap-4 rounded-lg border p-3 sm:gap-3">
    {#each groups.filter(({ apiToken }) => !apiToken) as group (group.label)}
      {@render fields(group)}
    {/each}
    {#if withToken.length}
      <div
        role="group"
        aria-labelledby={id}
        class="grid gap-4 not-first:border-t not-first:pt-3 sm:gap-3"
      >
        <div class="grid gap-1 text-sm">
          <span {id} class="font-medium">With a personal API token</span>
          <span class="text-muted-foreground">
            TOPdesk sign-in doesn't cover these. They work for members who add
            an API token of their own.
          </span>
        </div>
        {#each withToken as group (group.label)}
          {@render fields(group)}
        {/each}
      </div>
    {/if}
  </div>
{/key}
