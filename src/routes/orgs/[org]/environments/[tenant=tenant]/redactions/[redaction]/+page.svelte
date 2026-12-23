<script lang="ts">
  import PageHeader from "$lib/components/PageHeader.svelte";
  import * as Alert from "$lib/components/ui/alert/index.js";
  import * as AlertDialog from "$lib/components/ui/alert-dialog/index.js";
  import { Button, buttonVariants } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import { Input } from "$lib/components/ui/input/index.js";
  import { Label } from "$lib/components/ui/label/index.js";
  import * as Select from "$lib/components/ui/select/index.js";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let back = $derived(
    "/orgs/" + data.organisation.id + "/environments/" + data.host,
  );
  let saved = $derived(form?.values ?? data.redaction);
  let kind = $derived(saved?.kind || "field");
  let type = $derived(saved?.type || "all");

  let kinds = $derived(
    data.kinds.map(({ kind, label }) => ({ value: kind, label })),
  );
  let types = $derived([
    { value: "all", label: "Everywhere" },
    ...data.types.map(({ type, label }) => ({
      value: type,
      label: "Only in " + label,
    })),
  ]);
</script>

{#snippet select(
  name: string,
  label: string,
  value: string,
  options: { value: string; label: string }[],
  choose: (value: string) => void,
)}
  <div class="grid gap-2">
    <Label for={"redaction-" + name}>{label}</Label>
    <Select.Root type="single" {name} bind:value={() => value, choose}>
      <Select.Trigger id={"redaction-" + name} class="w-full">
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

<PageHeader title={data.redaction ? data.redaction.name : "Add redaction"} />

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
        {@render select("kind", "What to hide", kind, kinds, (value) => {
          kind = value;
        })}
        {#if kind === "field"}
          <div class="grid gap-2">
            <Label for="redaction-field">Field</Label>
            <Input
              id="redaction-field"
              name="field"
              list="redaction-fields"
              placeholder="caller.email"
              value={saved?.field ?? ""}
              maxlength={200}
              autocapitalize="none"
              spellcheck={false}
              required
            />
            <datalist id="redaction-fields">
              {#each data.fieldNames as name (name)}
                <option value={name}></option>
              {/each}
            </datalist>
          </div>
          {@render select("type", "Where", type, types, (value) => {
            type = value;
          })}
        {:else if kind === "pattern"}
          <div class="grid gap-2">
            <Label for="redaction-pattern">Regular expression</Label>
            <Input
              id="redaction-pattern"
              name="pattern"
              class="font-mono"
              placeholder="(?i)dossier \d+"
              value={saved?.pattern ?? ""}
              maxlength={500}
              autocapitalize="none"
              spellcheck={false}
              required
            />
          </div>
        {/if}
        <div class="flex gap-2">
          <Button type="submit">
            {data.redaction ? "Save changes" : "Add redaction"}
          </Button>
          <Button href={back} variant="outline">Cancel</Button>
        </div>
      </form>
    </Card.Content>
  </Card.Root>

  {#if data.redaction}
    <Card.Root>
      <Card.Header>
        <Card.Title>Delete redaction</Card.Title>
        <Card.Description>Agents can see this data again.</Card.Description>
      </Card.Header>
      <Card.Footer>
        <AlertDialog.Root>
          <AlertDialog.Trigger
            class={buttonVariants({ variant: "destructive" })}
          >
            Delete redaction
          </AlertDialog.Trigger>
          <AlertDialog.Content>
            <AlertDialog.Header>
              <AlertDialog.Title class="break-all">
                Show {data.redaction.name} to agents?
              </AlertDialog.Title>
              <AlertDialog.Description>
                This deletes the redaction.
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
