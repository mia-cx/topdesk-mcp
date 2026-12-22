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
  type Scope = { id: string; label: string };
  let groups = $derived(
    (scopeGroups[mode as keyof typeof scopeGroups] ?? [])
      .map(({ label, scopes }) => ({
        label,
        scopes: (scopes as Scope[]).filter(
          ({ id }) => offered?.includes(id) ?? true,
        ),
      }))
      .filter(({ scopes }) => scopes.length),
  );
</script>

{#key mode}
  <div class="grid gap-4 rounded-lg border p-3 sm:gap-3">
    {#each groups as group (group.label)}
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
    {/each}
  </div>
{/key}
