<script lang="ts">
  import Plus from "@lucide/svelte/icons/plus";
  import X from "@lucide/svelte/icons/x";
  import { tick } from "svelte";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import * as Alert from "$lib/components/ui/alert/index.js";
  import { Button } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import { Checkbox } from "$lib/components/ui/checkbox/index.js";
  import { Input } from "$lib/components/ui/input/index.js";
  import { Label } from "$lib/components/ui/label/index.js";
  import * as Table from "$lib/components/ui/table/index.js";
  import { Textarea } from "$lib/components/ui/textarea/index.js";
  import CountryPicker from "./CountryPicker.svelte";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let environment = $derived(
    "/orgs/" + data.organisation.id + "/environments/" + data.host,
  );
  let base = $derived(environment + "/redaction/");
  let texts: string[] = $derived(form?.values?.texts ?? data.texts);
  let patterns = $derived(form?.values?.patterns ?? data.patterns);
  let countries: string[] = $derived(form?.values?.countries ?? data.countries);

  const maxNamed = 3;
  /** The first few names, and how many more there are. */
  function summary(names: string[]) {
    if (!names.length) return "Nothing";
    const rest = names.length - maxNamed;
    return (
      names.slice(0, maxNamed).join(", ") +
      (rest > 0 ? " and " + rest + " more" : "")
    );
  }

  /** Whether a module needs a heading, because its records don't say which one it is. */
  const grouped = ({ label, records }: (typeof data.modules)[number]) =>
    !records.some((record) => record.label === label);

  /** Hides another kind of text instead of this one, or nothing. */
  function replaceText(kind: string, other: string | null) {
    const rest = texts.filter((text) => text !== kind);
    texts = other ? [...rest, other] : rest;
  }

  async function addPattern() {
    patterns = [...patterns, ""];
    await tick();
    document.getElementById("pattern-" + (patterns.length - 1))?.focus();
  }
</script>

<PageHeader title="Redaction" />

<div class="grid max-w-2xl gap-4 p-4 sm:p-6">
  {#if form?.message}
    <Alert.Root variant="destructive" role="alert">
      <Alert.Title class="[overflow-wrap:anywhere]">{form.message}</Alert.Title>
    </Alert.Root>
  {/if}
  <Card.Root>
    <Card.Header>
      <Card.Title id="fields-title">Fields</Card.Title>
      <Card.Description>
        What agents don't see in <span class="break-all">{data.host}</span>.
      </Card.Description>
    </Card.Header>
    <Card.Content class="grid gap-4">
      <div class="rounded-lg border">
        <Table.Root aria-labelledby="fields-title">
          <Table.Header>
            <Table.Row>
              <Table.Head class="w-2/5">Records</Table.Head>
              <Table.Head>Hidden</Table.Head>
            </Table.Row>
          </Table.Header>
          {#each data.modules as module (module.label)}
            <Table.Body class="border-b last:border-b-0">
              {#if grouped(module)}
                <Table.Row class="hover:bg-transparent">
                  <Table.Head
                    colspan={2}
                    scope="rowgroup"
                    class="h-9 text-muted-foreground"
                  >
                    {module.label}
                  </Table.Head>
                </Table.Row>
              {/if}
              {#each module.records as record (record.type)}
                <Table.Row>
                  <Table.Cell
                    class={["whitespace-normal", grouped(module) && "pl-6"]}
                  >
                    <a
                      href={base + record.type}
                      class="font-medium underline underline-offset-4"
                    >
                      {record.label}
                    </a>
                  </Table.Cell>
                  <Table.Cell
                    class={[
                      "[overflow-wrap:anywhere] whitespace-normal",
                      !record.hidden.length && "text-muted-foreground",
                    ]}
                  >
                    {summary(record.hidden)}
                  </Table.Cell>
                </Table.Row>
              {/each}
            </Table.Body>
          {/each}
        </Table.Root>
      </div>
      {#if data.missing.length}
        <p class="text-sm text-muted-foreground">
          Not available to agents here:
          {#each data.missing as record, index (record.type)}{index
              ? ", "
              : ""}<a href={base + record.type} class="underline">
              {record.label.toLowerCase()}
            </a>{/each}.
        </p>
      {/if}
    </Card.Content>
  </Card.Root>
  <Card.Root>
    <Card.Header>
      <Card.Title>Text in any field</Card.Title>
      <Card.Description>
        Hidden wherever somebody typed it, in every kind of record.
      </Card.Description>
    </Card.Header>
    <Card.Content>
      <form method="POST" autocomplete="off" class="grid gap-6">
        <div class="grid gap-2">
          <Label for="countries">Countries</Label>
          <CountryPicker
            id="countries"
            countries={data.countryList}
            bind:chosen={countries}
          />
        </div>
        <div class="grid gap-3 sm:grid-cols-2">
          {#each data.kinds.filter(({ insteadOf }) => !insteadOf) as { kind, label } (kind)}
            {@const option = data.kinds.find(
              ({ insteadOf }) => insteadOf === kind,
            )}
            {@const lengths = data.kinds.find(
              (other) => other.kind === kind,
            )?.lengths}
            {@const used =
              option && texts.includes(option.kind) ? option.kind : kind}
            <div class="grid content-start gap-3">
              <Label class="font-normal">
                <Checkbox
                  name="texts"
                  value={used}
                  bind:checked={
                    () => texts.includes(used),
                    (hide) => replaceText(used, hide ? kind : null)
                  }
                />
                {label}
              </Label>
              {#if option && texts.includes(used)}
                <Label class="ml-6 font-normal">
                  <Checkbox
                    bind:checked={
                      () => used === option.kind,
                      (show) => replaceText(used, show ? option.kind : kind)
                    }
                  />
                  {option.option}
                </Label>
              {/if}
              {#if lengths && texts.includes(kind)}
                <Label class="ml-6 font-normal">
                  From
                  <Input
                    type="number"
                    name="codeLength"
                    class="w-20"
                    value={form?.values?.codeLength ?? data.codeLength}
                    min={lengths.min}
                    max={lengths.max}
                    required
                  />
                  characters
                </Label>
              {/if}
            </div>
          {/each}
        </div>
        <div class="grid gap-2">
          <Label for="words">Words and names, one per line</Label>
          <Textarea
            id="words"
            name="words"
            rows={4}
            value={(form?.values?.words ?? data.words).join("\n")}
            autocapitalize="none"
            spellcheck={false}
          />
        </div>
        <div class="grid gap-2">
          <Label for="questions">
            Answers to these form questions, one per line
          </Label>
          <Textarea
            id="questions"
            name="questions"
            rows={3}
            value={(form?.values?.questions ?? data.questions).join("\n")}
            spellcheck={false}
          />
        </div>
        <div class="grid gap-3" role="group" aria-labelledby="patterns-title">
          <span id="patterns-title" class="text-sm font-medium">
            Your own patterns
          </span>
          {#each patterns, index}
            <div class="flex gap-2">
              <Input
                id={"pattern-" + index}
                name="patterns"
                class="font-mono"
                placeholder="(?i)dossier \d+"
                bind:value={
                  () => patterns[index],
                  (value) => (patterns = patterns.with(index, value))
                }
                maxlength={500}
                autocapitalize="none"
                spellcheck={false}
                aria-label={"Regular expression " + (index + 1)}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={"Remove pattern " + (index + 1)}
                onclick={() => (patterns = patterns.toSpliced(index, 1))}
              >
                <X />
              </Button>
            </div>
          {/each}
          <Button
            type="button"
            variant="outline"
            class="justify-self-start"
            onclick={addPattern}
          >
            <Plus /> Add regular expression
          </Button>
        </div>
        <div class="flex gap-2">
          <Button type="submit">Save changes</Button>
          <Button href={environment} variant="outline">Cancel</Button>
        </div>
      </form>
    </Card.Content>
  </Card.Root>
</div>
