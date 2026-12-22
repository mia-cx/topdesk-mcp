<script lang="ts">
  import PageHeader from "$lib/components/PageHeader.svelte";
  import * as AlertDialog from "$lib/components/ui/alert-dialog/index.js";
  import { Button, buttonVariants } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import { Input } from "$lib/components/ui/input/index.js";
  import { Label } from "$lib/components/ui/label/index.js";
  import * as Select from "$lib/components/ui/select/index.js";
  import { auditDayOptions } from "$lib/audit.js";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let days = $derived(String(data.auditDays));
  const period = (days: number) =>
    days === 365 ? "1 year" : days === 730 ? "2 years" : `${days} days`;
</script>

<PageHeader title="Settings" />

<div class="grid max-w-2xl gap-4 p-4 sm:p-6">
  <Card.Root>
    <Card.Header>
      <Card.Title>Name</Card.Title>
    </Card.Header>
    <Card.Content>
      <form method="POST" action="?/rename" class="flex gap-2">
        <Label for="organisation-name" class="sr-only">Name</Label>
        <Input
          id="organisation-name"
          name="name"
          value={data.organisation.name}
          maxlength={100}
          required
        />
        <Button type="submit" variant="outline">Save</Button>
      </form>
      {#if form?.message}
        <p role="alert" class="mt-2 text-sm text-destructive">
          {form.message}
        </p>
      {/if}
    </Card.Content>
  </Card.Root>

  <Card.Root>
    <Card.Header>
      <Card.Title>Audit log</Card.Title>
      <Card.Description>
        How long entries are kept. Older ones are deleted when you save, and
        can't be restored.
      </Card.Description>
    </Card.Header>
    <Card.Content>
      <form method="POST" action="?/auditDays" class="flex gap-2">
        <Label for="audit-days" class="sr-only">Keep entries for</Label>
        <Select.Root type="single" name="days" bind:value={days}>
          <Select.Trigger id="audit-days" class="w-full">
            {period(Number(days))}
          </Select.Trigger>
          <Select.Content>
            {#each auditDayOptions as option (option)}
              <Select.Item value={String(option)} label={period(option)} />
            {/each}
          </Select.Content>
        </Select.Root>
        <Button type="submit" variant="outline">Save</Button>
      </form>
      {#if form?.auditMessage}
        <p role="alert" class="mt-2 text-sm text-destructive">
          {form.auditMessage}
        </p>
      {/if}
    </Card.Content>
  </Card.Root>

  <Card.Root>
    <Card.Header>
      <Card.Title>Delete organisation</Card.Title>
      <Card.Description>
        Deletes its environments and MCP tokens, removes every member and
        disconnects all TOPdesk accounts.
      </Card.Description>
    </Card.Header>
    <Card.Footer>
      <AlertDialog.Root>
        <AlertDialog.Trigger class={buttonVariants({ variant: "destructive" })}>
          Delete organisation
        </AlertDialog.Trigger>
        <AlertDialog.Content>
          <AlertDialog.Header>
            <AlertDialog.Title>
              Delete {data.organisation.name}?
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
</div>
