<script lang="ts">
  import PageHeader from "$lib/components/PageHeader.svelte";
  import * as Accordion from "$lib/components/ui/accordion/index.js";
  import * as Alert from "$lib/components/ui/alert/index.js";
  import { Button } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import { Checkbox } from "$lib/components/ui/checkbox/index.js";
  import { Input } from "$lib/components/ui/input/index.js";
  import { Label } from "$lib/components/ui/label/index.js";
  import { findFields, searchWords } from "$lib/field-search.js";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let back = $derived(
    "/orgs/" +
      data.organisation.id +
      "/environments/" +
      data.host +
      "/redaction",
  );
  let chosen: string[] = $derived(form?.fields ?? data.hidden);
  let search = $state("");

  type Field = { field: string; label: string; plain?: string };
  type Tab = (typeof data.tabs)[number];
  const maxResults = 30;
  const plainGroups = [
    "Names and contact details",
    "Text",
    "Dates",
    "Numbers",
    "Yes or no",
    "Choices",
    "Other",
    "Fields",
    "IDs and links",
  ];

  const fieldsOf = (tab: Tab) => tab.kinds.flatMap(({ fields }) => fields);
  let optional = $derived(data.tabs.flatMap(fieldsOf));
  // What TOPdesk says isn't in use is only found by searching, unless it's hidden.
  const inSight = ({ field, used }: (typeof optional)[number]) =>
    used !== false || data.hidden.includes(field) || chosen.includes(field);
  let tabs = $derived(
    data.tabs
      .map((tab) => ({
        ...tab,
        kinds: tab.kinds
          .map((kind) => ({ ...kind, fields: kind.fields.filter(inSight) }))
          .filter(({ fields }) => fields.length),
      }))
      .filter(
        ({ field, kinds }) =>
          kinds.length || data.hidden.includes(field) || chosen.includes(field),
      ),
  );

  /** Every field with a name that also says enough outside its group. */
  let all: Field[] = $derived([
    ...data.groups.flatMap((group) => [
      ...(group.whole
        ? [{ field: group.whole, label: group.label + ": everything" }]
        : []),
      ...group.fields.map(({ field, label }) => ({
        field,
        label: plainGroups.includes(group.label)
          ? label
          : group.label + ": " + label.toLowerCase(),
      })),
    ]),
    ...data.tabs.map((tab) => ({
      field: tab.field,
      label: tab.label + ": everything",
    })),
    ...optional.filter(({ used }) => used !== false),
    ...optional.filter(({ used }) => used === false),
  ]);
  let words = $derived(searchWords(search));
  let results = $derived(findFields(all, words));
  // Some asset registers have hundreds of fields, so then only what's hidden is shown until someone searches.
  let long = $derived(data.type === "asset" && all.length > maxResults);
  let listed = $derived(all.filter(({ field }) => chosen.includes(field)));

  const maxExtra = 3;
  let main = $derived(data.groups.filter((group) => group.main));
  let extra = $derived(data.groups.filter((group) => !group.main));
  let showExtra = $state(false);
  // What was hidden already is never out of sight.
  let shownExtra = $derived(
    showExtra || extra.length <= maxExtra
      ? extra
      : extra.filter(({ fields }) =>
          fields.some(({ field }) => covered(field, data.hidden)),
        ),
  );

  /** Whether a field is hidden because all of the part it's in is. */
  const inWhole = (field: string, hidden: string[]) =>
    hidden.some((other) => field.startsWith(other + "."));
  const covered = (field: string, hidden: string[]) =>
    hidden.includes(field) || inWhole(field, hidden);

  /** Hides or shows fields. What's in a part that's hidden as a whole needs no choice of its own. */
  function toggle(fields: string[], hide: boolean) {
    const rest = chosen.filter(
      (other) =>
        !fields.includes(other) &&
        !fields.some((field) => other.startsWith(field + ".")),
    );
    chosen = hide ? [...rest, ...fields] : rest;
  }
  function hiddenText(fields: string[]) {
    const count = fields.filter((field) => covered(field, chosen)).length;
    if (!count) return "";
    return count === fields.length ? "All hidden" : count + " hidden";
  }
  const tabFields = (tab: Tab) => fieldsOf(tab).map(({ field }) => field);
</script>

{#snippet option({ field, label }: Field)}
  <Label class="font-normal">
    <Checkbox
      disabled={inWhole(field, chosen)}
      bind:checked={
        () => covered(field, chosen), (hide) => toggle([field], hide)
      }
    />
    <span class="[overflow-wrap:anywhere]">{label}</span>
  </Label>
{/snippet}

{#snippet everything(fields: string[], whole: string | null)}
  <Label class="mb-3 border-b pb-3">
    <Checkbox
      bind:checked={
        () =>
          whole
            ? chosen.includes(whole)
            : fields.every((field) => covered(field, chosen)),
        (hide) => toggle(whole ? [whole] : fields, hide)
      }
    />
    Everything
  </Label>
{/snippet}

{#snippet options(fields: Field[])}
  <div class="grid gap-3 sm:grid-cols-2">
    {#each fields as field (field.field)}
      {@render option(field)}
    {/each}
  </div>
{/snippet}

{#snippet trigger(label: string, hidden: string)}
  <Accordion.Trigger class="py-3">
    <span class="flex-1">{label}</span>
    <span class="mr-2 font-normal text-muted-foreground">
      {hidden}
    </span>
  </Accordion.Trigger>
{/snippet}

{#snippet groups(list: typeof data.groups)}
  {#each list as group (group.label)}
    <Accordion.Item value={group.label}>
      {@render trigger(
        group.label,
        hiddenText(group.fields.map(({ field }) => field)),
      )}
      <Accordion.Content>
        {@render everything(
          group.fields.map(({ field }) => field),
          group.whole,
        )}
        {@render options(group.fields)}
      </Accordion.Content>
    </Accordion.Item>
  {/each}
{/snippet}

<PageHeader title={data.label} />

<div class="grid max-w-2xl gap-4 p-4 sm:p-6">
  {#if form?.message}
    <Alert.Root variant="destructive" role="alert">
      <Alert.Title class="[overflow-wrap:anywhere]">{form.message}</Alert.Title>
    </Alert.Root>
  {/if}
  <Card.Root>
    <Card.Header>
      <Card.Title>Hidden fields</Card.Title>
      <Card.Description>
        Tick what agents may not see in <span class="break-all">
          {data.host}
        </span>.
      </Card.Description>
    </Card.Header>
    <Card.Content>
      <form method="POST" autocomplete="off" class="grid gap-4">
        {#each chosen as field (field)}
          <input type="hidden" name="fields" value={field} />
        {/each}
        {#if all.length}
          <Input
            type="search"
            bind:value={search}
            placeholder={"Search " + all.length + " fields"}
            aria-label="Search fields"
            onkeydown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
          />
        {/if}
        {#if words.length}
          <div class="grid gap-3" aria-live="polite">
            {@render options(results.slice(0, maxResults))}
            {#if !results.length}
              <p class="text-sm text-muted-foreground">
                No field matches “{search.trim()}”.
              </p>
            {:else if results.length > maxResults}
              <p class="text-sm text-muted-foreground">
                {results.length - maxResults} more. Search for something longer.
              </p>
            {/if}
          </div>
        {:else if data.type === "asset"}
          {@render options(long ? listed : all)}
          {#if !all.length}
            <p class="text-sm text-muted-foreground">
              Add a sign-in method that can read assets first. Your asset fields
              come from TOPdesk.
            </p>
          {/if}
        {:else}
          <Accordion.Root
            type="multiple"
            value={data.groups.slice(0, 1).map(({ label }) => label)}
          >
            {@render groups(main)}
            {#each tabs as tab (tab.field)}
              <Accordion.Item value={tab.field}>
                {@render trigger(
                  tab.label,
                  chosen.includes(tab.field)
                    ? "All hidden"
                    : hiddenText(tabFields(tab)),
                )}
                <Accordion.Content>
                  {@render everything(tabFields(tab), tab.field)}
                  <div class="grid gap-4 sm:gap-3">
                    {#each tab.kinds as { kind, label, fields } (kind)}
                      <div
                        role="group"
                        aria-label={label}
                        class="grid gap-2 sm:grid-cols-[8rem_1fr]"
                      >
                        <span class="text-muted-foreground">{label}</span>
                        <div class="flex flex-wrap gap-x-5 gap-y-3">
                          {#each fields as field (field.field)}
                            {@render option({
                              field: field.field,
                              label:
                                field.used === null
                                  ? String(field.number)
                                  : field.name
                                    ? field.label
                                    : label + " " + field.number,
                            })}
                          {/each}
                        </div>
                      </div>
                    {/each}
                  </div>
                </Accordion.Content>
              </Accordion.Item>
            {/each}
            {@render groups(shownExtra)}
          </Accordion.Root>
          {#if shownExtra.length < extra.length}
            <Button
              type="button"
              variant="outline"
              class="justify-self-start"
              onclick={() => (showExtra = true)}
            >
              Show {extra.length - shownExtra.length} more groups
            </Button>
          {/if}
        {/if}
        {#if all.length}
          <Label class="border-t pt-4 font-normal">
            <Checkbox
              name="everywhere"
              checked={form?.everywhere ?? data.everywhere}
            />
            Also hide these values in other fields
          </Label>
        {/if}
        <div class="flex gap-2">
          {#if all.length}
            <Button type="submit">Save changes</Button>
          {/if}
          <Button href={back} variant="outline">
            {all.length ? "Cancel" : "Back"}
          </Button>
        </div>
      </form>
    </Card.Content>
  </Card.Root>
</div>
