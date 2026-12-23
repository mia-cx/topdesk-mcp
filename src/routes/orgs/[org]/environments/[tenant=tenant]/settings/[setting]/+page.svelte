<script lang="ts">
  import PageHeader from "$lib/components/PageHeader.svelte";
  import * as Alert from "$lib/components/ui/alert/index.js";
  import * as AlertDialog from "$lib/components/ui/alert-dialog/index.js";
  import { Button, buttonVariants } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import { Input } from "$lib/components/ui/input/index.js";
  import { Label } from "$lib/components/ui/label/index.js";
  import * as RadioGroup from "$lib/components/ui/radio-group/index.js";
  import * as Select from "$lib/components/ui/select/index.js";
  import { Textarea } from "$lib/components/ui/textarea/index.js";
  import type { NamedField, OptionalField } from "$lib/server/dashboard";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let back = $derived(
    "/orgs/" + data.organisation.id + "/environments/" + data.host,
  );
  let saved = $derived(form?.values ?? data.setting);
  let type = $derived(saved?.type || "incident");
  let kind = $derived(saved?.kind || "boolean");
  let behaviour = $derived(saved?.behaviour || "keep");
  let choose = $derived(saved?.choose || "no");

  const kindLabels: Record<string, string> = {
    boolean: "Yes or no",
    number: "Number",
    text: "Text",
    memo: "Long text",
    date: "Date",
    searchlist: "Choice list",
  };
  const capital = (text: string) => text[0].toUpperCase() + text.slice(1);
  const numbered = (count: number, prefix = "") =>
    Array.from({ length: count }, (_, index) => ({
      value: String(index + 1),
      label: prefix + (index + 1),
    }));
  let types = $derived(
    data.types.map(({ type, label }) => ({
      value: type,
      label: capital(label),
    })),
  );
  // Not every record has every kind of field.
  let kinds = $derived(
    (data.types.find((option) => option.type === type)?.kinds ?? []).map(
      (kind) => ({ value: kind, label: kindLabels[kind] }),
    ),
  );
  let chosenKind = $derived(
    kinds.some(({ value }) => value === kind) ? kind : "boolean",
  );

  type Place = { type: string; kind: string; tab: number; number: number };
  let fetched: Record<string, (NamedField | OptionalField)[]> = $state({});
  let named = $derived(
    (type === data.named.type && data.named.fields) || fetched[type] || [],
  );
  $effect(() => {
    const wanted = type;
    if (fetched[wanted] || (wanted === data.named.type && data.named.fields))
      return;
    fetched[wanted] = [];
    fetch(back + "/fields/" + wanted)
      .then((response) => (response.ok ? response.json() : []))
      .then((fields) => (fetched[wanted] = fields))
      // Without names the fields go by their number.
      .catch(() => {});
  });
  let ofKind = $derived(
    named.filter(
      (field): field is OptionalField =>
        "kind" in field && field.kind === chosenKind,
    ),
  );
  let picked: Place | null = $derived(
    saved && {
      type: saved.type,
      kind: saved.kind,
      tab: saved.tab || 1,
      number: saved.number || 1,
    },
  );
  let place = $derived(
    picked?.type === type && picked.kind === chosenKind
      ? picked
      : (ofKind.find(({ name }) => name) ?? picked ?? { tab: 1, number: 1 }),
  );
  const pick = (tab: number, number: number) =>
    (picked = { type, kind: chosenKind, tab, number });
  const placeOptions = (fields: OptionalField[]) =>
    fields.map(({ tab, number, label }) => ({
      value: tab + "." + number,
      label,
    }));
  let namedOptions = $derived(placeOptions(ofKind.filter(({ name }) => name)));
  let otherOptions = $derived(placeOptions(ofKind.filter(({ name }) => !name)));
  let assetField = $derived(saved?.field ?? "");
  let assetFieldName = $derived(
    named.find(({ field }) => field === assetField)?.name,
  );

  const allBehaviours = [
    {
      value: "keep",
      label: "Keep the value",
      note: "Agents fill in the field.",
    },
    {
      value: "change",
      label: "Only during the change",
      note: "Agents choose a value, and the old one is put back afterwards.",
    },
    {
      value: "block",
      label: "Block changes when ticked",
      note: "Agents can read the record, but not change it.",
    },
    {
      value: "fill",
      label: "Always fill in",
      note: "Every change by an agent gets the same value.",
    },
  ];
  // Only a yes or no field can be ticked.
  let behaviours = $derived(
    allBehaviours.filter(
      ({ value }) =>
        value === "keep" ||
        (value === "block" ? chosenKind === "boolean" : chosenKind !== "memo"),
    ),
  );
  let chosenBehaviour = $derived(
    behaviours.some(({ value }) => value === behaviour) ? behaviour : "keep",
  );
  let blocks = $derived(chosenBehaviour === "block");
  let fills = $derived(chosenBehaviour === "fill");
  let value = $derived(saved?.value || "true");
</script>

{#snippet select(
  name: string,
  label: string,
  value: string,
  options: { value: string; label: string }[],
  choose: (value: string) => void,
)}
  <div class="grid gap-2">
    <Label for={"setting-" + name}>{label}</Label>
    <Select.Root type="single" {name} bind:value={() => value, choose}>
      <Select.Trigger id={"setting-" + name} class="w-full">
        {options.find((option) => option.value === value)?.label}
      </Select.Trigger>
      <Select.Content>
        {#each options as option (option.value)}
          <Select.Item {...option} />
        {/each}
      </Select.Content>
    </Select.Root>
  </div>
{/snippet}

{#snippet fieldSelect()}
  {@const value = place.tab + "." + place.number}
  <input type="hidden" name="tab" value={place.tab} />
  <input type="hidden" name="number" value={place.number} />
  <div class="grid min-w-0 gap-2 sm:col-span-2">
    <Label for="setting-place">Field</Label>
    <Select.Root
      type="single"
      bind:value={
        () => value,
        (value) => {
          const [tab, number] = value.split(".").map(Number);
          pick(tab, number);
        }
      }
    >
      <Select.Trigger id="setting-place" class="w-full">
        <span class="truncate">
          {[...namedOptions, ...otherOptions].find(
            (option) => option.value === value,
          )?.label}
        </span>
      </Select.Trigger>
      <Select.Content>
        <Select.Group>
          {#each namedOptions as option (option.value)}
            <Select.Item {...option} />
          {/each}
        </Select.Group>
        {#if otherOptions.length}
          <Select.Group>
            <Select.Label>Other fields</Select.Label>
            {#each otherOptions as option (option.value)}
              <Select.Item {...option} />
            {/each}
          </Select.Group>
        {/if}
      </Select.Content>
    </Select.Root>
  </div>
{/snippet}

<PageHeader title={data.setting ? data.setting.name : "Add setting"} />

<div class="grid max-w-2xl gap-4 p-4 sm:p-6">
  {#if form?.message}
    <Alert.Root variant="destructive" role="alert">
      <Alert.Title>{form.message}</Alert.Title>
    </Alert.Root>
  {/if}
  <Card.Root>
    <Card.Content>
      <form method="POST" action="?/save" autocomplete="off" class="grid gap-6">
        <p class="text-sm">
          For <span class="font-medium break-all">{data.host}</span>
        </p>
        {@render select("type", "Records", type, types, (value) => {
          type = value;
        })}
        <div class="grid gap-4 sm:grid-cols-3">
          {@render select(
            "kind",
            "Kind of field",
            chosenKind,
            kinds,
            (value) => {
              kind = value;
            },
          )}
          {#if type === "asset"}
            <div class="grid gap-2 sm:col-span-2">
              <Label for="setting-field">Field ID</Label>
              <Input
                id="setting-field"
                name="field"
                bind:value={assetField}
                list="setting-asset-fields"
                aria-describedby={assetFieldName
                  ? "setting-field-name"
                  : undefined}
                maxlength={100}
                required
              />
              <datalist id="setting-asset-fields">
                {#each named as { field, label } (field)}
                  <option value={field}>{label}</option>
                {/each}
              </datalist>
              {#if assetFieldName}
                <p
                  id="setting-field-name"
                  class="text-sm [overflow-wrap:anywhere] text-muted-foreground"
                >
                  {assetFieldName}
                </p>
              {/if}
            </div>
          {:else if namedOptions.length}
            {@render fieldSelect()}
          {:else}
            {@render select(
              "tab",
              "Tab",
              String(place.tab),
              numbered(2, "Optional fields "),
              (value) => {
                pick(Number(value), place.number);
              },
            )}
            {@render select(
              "number",
              "Number",
              String(place.number),
              numbered(5),
              (value) => {
                pick(place.tab, Number(value));
              },
            )}
          {/if}
        </div>
        <div class="grid gap-3">
          <Label id="setting-behaviour">What it does</Label>
          <RadioGroup.Root
            name="behaviour"
            bind:value={() => chosenBehaviour, (value) => (behaviour = value)}
            aria-labelledby="setting-behaviour"
          >
            {#each behaviours as option (option.value)}
              <Label class="flex items-start gap-3 leading-snug font-normal">
                <RadioGroup.Item value={option.value} class="mt-0.5" />
                <span class="grid gap-1">
                  {option.label}
                  <span class="text-muted-foreground">{option.note}</span>
                </span>
              </Label>
            {/each}
          </RadioGroup.Root>
        </div>
        {#if fills}
          {#if chosenKind === "boolean"}
            {@render select(
              "value",
              "Value",
              value === "false" ? "false" : "true",
              [
                { value: "true", label: "Yes" },
                { value: "false", label: "No" },
              ],
              (chosen) => {
                value = chosen;
              },
            )}
          {:else}
            <div class="grid gap-2">
              <Label for="setting-value">
                {chosenKind !== "searchlist"
                  ? "Value"
                  : data.types.find((option) => option.type === type)?.byName
                    ? "Value, by name or ID"
                    : "Value, by ID"}
              </Label>
              {#key chosenKind}
                <Input
                  id="setting-value"
                  name="value"
                  type={chosenKind === "number" || chosenKind === "date"
                    ? chosenKind
                    : "text"}
                  step={chosenKind === "number" ? "any" : undefined}
                  value={saved?.kind === chosenKind ? (saved.value ?? "") : ""}
                  required
                />
              {/key}
            </div>
          {/if}
        {/if}
        <div class="grid gap-2">
          <Label for="setting-name">Name</Label>
          <Input
            id="setting-name"
            name="name"
            placeholder={blocks
              ? "Handle by hand"
              : fills
                ? "Changed by AI"
                : "suppressMail"}
            value={saved?.name ?? ""}
            maxlength={64}
            required
          />
        </div>
        {#if !fills}
          <div class="grid gap-2">
            <Label for="setting-description">Description</Label>
            <Textarea
              id="setting-description"
              name="description"
              placeholder={blocks
                ? "Personal matters, such as a report to HR. A colleague handles these."
                : "True means the caller gets no e-mail about this change. Use it for bulk changes and corrections."}
              value={saved?.description ?? ""}
              maxlength={500}
              aria-describedby="setting-description-note"
              required
            />
            <p
              id="setting-description-note"
              class="text-sm text-muted-foreground"
            >
              {blocks
                ? "Agents read this when they can't change a record."
                : "Agents read this to decide on a value."}
            </p>
          </div>
        {/if}
        {#if !blocks && !fills}
          <div class="grid gap-3">
            <Label id="setting-choose">Must agents give a value?</Label>
            <RadioGroup.Root
              name="choose"
              bind:value={choose}
              aria-labelledby="setting-choose"
            >
              <Label class="flex items-center gap-3 leading-snug font-normal">
                <RadioGroup.Item value="no" />
                No
              </Label>
              <Label class="flex items-center gap-3 leading-snug font-normal">
                <RadioGroup.Item value="always" />
                Always
              </Label>
              <Label class="flex items-center gap-3 leading-snug font-normal">
                <RadioGroup.Item value="fields" />
                When the change includes one of these fields
              </Label>
            </RadioGroup.Root>
            {#if choose === "fields"}
              <Input
                name="fields"
                placeholder="processingStatus, completed, closed"
                value={saved?.fields?.join(", ") ?? ""}
                aria-label="Fields, as TOPdesk's API names them"
                required
              />
            {/if}
          </div>
        {/if}
        <div class="flex gap-2">
          <Button type="submit">
            {data.setting ? "Save changes" : "Add setting"}
          </Button>
          <Button href={back} variant="outline">Cancel</Button>
        </div>
      </form>
    </Card.Content>
  </Card.Root>

  {#if data.setting}
    <Card.Root>
      <Card.Header>
        <Card.Title>Delete setting</Card.Title>
        <Card.Description>
          MCP stops using it. The field in TOPdesk stays.
        </Card.Description>
      </Card.Header>
      <Card.Footer>
        <AlertDialog.Root>
          <AlertDialog.Trigger
            class={buttonVariants({ variant: "destructive" })}
          >
            Delete setting
          </AlertDialog.Trigger>
          <AlertDialog.Content>
            <AlertDialog.Header>
              <AlertDialog.Title class="break-all">
                Delete {data.setting.name}?
              </AlertDialog.Title>
              <AlertDialog.Description>
                This can't be undone.
              </AlertDialog.Description>
            </AlertDialog.Header>
            <form method="POST" action="?/delete">
              <AlertDialog.Footer>
                <AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
                <Button type="submit" variant="destructive">Delete</Button>
              </AlertDialog.Footer>
            </form>
          </AlertDialog.Content>
        </AlertDialog.Root>
      </Card.Footer>
    </Card.Root>
  {/if}
</div>
