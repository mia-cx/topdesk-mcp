<script lang="ts">
  import ScopeFields from "$lib/components/ScopeFields.svelte";
  import { Button } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import * as Dialog from "$lib/components/ui/dialog/index.js";
  import { Label } from "$lib/components/ui/label/index.js";
  import * as RadioGroup from "$lib/components/ui/radio-group/index.js";
  import * as Table from "$lib/components/ui/table/index.js";

  type Member = {
    userId: string;
    email: string;
    /** The scopes an admin chose for them, or null when they get the default. */
    scopes: string[] | null;
  };
  let {
    environment,
    members,
  }: {
    environment: { mode: string; scopes: string[]; everyone: boolean };
    members: Member[];
  } = $props();

  // The dialog edits one member, or the default while `editing` is null.
  let editing: Member | null = $state(null);
  let open = $state(false);
  let access = $state("default");

  const accessOf = (member: Member) =>
    !member.scopes ? "default" : member.scopes.length ? "custom" : "none";
  function edit(member: Member | null) {
    editing = member;
    access = member ? accessOf(member) : environment.everyone ? "all" : "none";
    open = true;
  }
  let defaultLabel = $derived(
    environment.everyone ? "All scopes" : "No access",
  );
  const summary = (member: Member) =>
    !member.scopes
      ? "Default"
      : member.scopes.length
        ? `${member.scopes.length} of ${environment.scopes.length} scopes`
        : "No access";
  let options = $derived(
    editing
      ? [
          {
            value: "default",
            label: `Default (${defaultLabel.toLowerCase()})`,
          },
          { value: "none", label: "No access" },
          { value: "custom", label: "Chosen scopes" },
        ]
      : [
          { value: "all", label: "All scopes" },
          { value: "none", label: "No access" },
        ],
  );
</script>

{#snippet row(name: string, value: string, member: Member | null)}
  <Table.Row>
    <Table.Cell class="font-medium break-all whitespace-normal">
      {name}
    </Table.Cell>
    <Table.Cell class="text-muted-foreground">{value}</Table.Cell>
    <Table.Cell class="text-right">
      <Button
        size="sm"
        variant="outline"
        aria-label={"Change access for " + name}
        onclick={() => edit(member)}
      >
        Change
      </Button>
    </Table.Cell>
  </Table.Row>
{/snippet}

<Card.Root>
  <Card.Header>
    <Card.Title>Access</Card.Title>
    <Card.Description>
      Which members can use this environment through MCP, and with which of its
      scopes. New members get the default.
      {#if environment.mode !== "delegated"}
        Anyone with the header token gets all its scopes.
      {/if}
    </Card.Description>
  </Card.Header>
  <Card.Content>
    <div class="rounded-lg border">
      <Table.Root>
        <Table.Header>
          <Table.Row>
            <Table.Head>Member</Table.Head>
            <Table.Head>Access</Table.Head>
            <Table.Head class="w-0">
              <span class="sr-only">Actions</span>
            </Table.Head>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {@render row("Default", defaultLabel, null)}
          {#each members as member (member.userId)}
            {@render row(member.email, summary(member), member)}
          {/each}
        </Table.Body>
      </Table.Root>
    </div>
  </Card.Content>
</Card.Root>

<Dialog.Root bind:open>
  <Dialog.Content class="max-h-[90svh] overflow-y-auto sm:max-w-xl">
    <Dialog.Header>
      <Dialog.Title class="break-all">
        {editing ? "Access for " + editing.email : "Default access"}
      </Dialog.Title>
      <Dialog.Description>
        {editing
          ? "Applies to their next request."
          : "For new members and everyone without access of their own."}
      </Dialog.Description>
    </Dialog.Header>
    <form method="POST" action="?/access" class="grid gap-4">
      {#if editing}
        <input type="hidden" name="userId" value={editing.userId} />
      {/if}
      <RadioGroup.Root name="access" bind:value={access} aria-label="Access">
        {#each options as option (option.value)}
          <Label class="flex items-center gap-3 font-normal">
            <RadioGroup.Item value={option.value} />
            {option.label}
          </Label>
        {/each}
      </RadioGroup.Root>
      {#if editing && access === "custom"}
        <ScopeFields
          mode={environment.mode}
          offered={environment.scopes}
          checked={editing.scopes?.length ? editing.scopes : environment.scopes}
        />
      {/if}
      <Dialog.Footer>
        <Button type="submit">Save access</Button>
      </Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>
