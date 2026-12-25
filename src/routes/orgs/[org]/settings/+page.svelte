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
      <Card.Title>Require two-step sign-in</Card.Title>
      <Card.Description>
        Members without it can't open this organisation or use it through MCP
        until they turn it on. Your own SSO counts as two-step sign-in.
      </Card.Description>
    </Card.Header>
    {#if data.twoStepRequired}
      <Card.Content class="text-sm">Turned on.</Card.Content>
    {:else if form?.needsTwoStep}
      <Card.Content>
        <p role="alert" class="text-sm text-destructive">
          Turn on two-step sign-in for <a
            href="/orgs/account?required={data.organisation.id}"
            class="underline"
          >
            your own account
          </a> first.
        </p>
      </Card.Content>
    {/if}
    <Card.Footer>
      {#if data.twoStepRequired}
        <form method="POST" action="?/twoStep">
          <Button
            type="submit"
            variant="outline"
            aria-label="Stop requiring two-step sign-in"
          >
            Turn off
          </Button>
        </form>
      {:else}
        <AlertDialog.Root>
          <AlertDialog.Trigger
            class={buttonVariants({ variant: "outline" })}
            aria-label="Require two-step sign-in"
          >
            Turn on
          </AlertDialog.Trigger>
          <AlertDialog.Content>
            <AlertDialog.Header>
              <AlertDialog.Title>Require two-step sign-in?</AlertDialog.Title>
              <AlertDialog.Description>
                Members without it lose access right away, and their MCP clients
                stop working until they turn it on.
              </AlertDialog.Description>
            </AlertDialog.Header>
            <form method="POST" action="?/twoStep">
              <input type="hidden" name="required" value="yes" />
              <AlertDialog.Footer>
                <AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
                <Button type="submit">Require it</Button>
              </AlertDialog.Footer>
            </form>
          </AlertDialog.Content>
        </AlertDialog.Root>
      {/if}
    </Card.Footer>
  </Card.Root>

  {#if !data.zeroRetention}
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
  {/if}

  <Card.Root>
    <Card.Header>
      <Card.Title>Zero data retention</Card.Title>
      <Card.Description>
        Keeps no audit log of this organisation and sends nothing about it to
        Sentry, which otherwise receives error reports and timings.
      </Card.Description>
    </Card.Header>
    {#if data.zeroRetention}
      <Card.Content class="text-sm">Turned on.</Card.Content>
    {/if}
    <Card.Footer>
      {#if data.zeroRetention}
        <form method="POST" action="?/zeroRetention">
          <Button type="submit" variant="outline">Turn off</Button>
        </form>
      {:else}
        <AlertDialog.Root>
          <AlertDialog.Trigger class={buttonVariants({ variant: "outline" })}>
            Turn on
          </AlertDialog.Trigger>
          <AlertDialog.Content>
            <AlertDialog.Header>
              <AlertDialog.Title>
                Turn on zero data retention?
              </AlertDialog.Title>
              <AlertDialog.Description>
                This deletes the audit log. It can't be restored.
              </AlertDialog.Description>
            </AlertDialog.Header>
            <form method="POST" action="?/zeroRetention">
              <input type="hidden" name="retention" value="zero" />
              <AlertDialog.Footer>
                <AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
                <Button type="submit" variant="destructive">
                  Delete log and turn on
                </Button>
              </AlertDialog.Footer>
            </form>
          </AlertDialog.Content>
        </AlertDialog.Root>
      {/if}
    </Card.Footer>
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
