<script lang="ts">
  import { Ellipsis, UserPlus } from "@lucide/svelte";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import * as Alert from "$lib/components/ui/alert/index.js";
  import { Badge } from "$lib/components/ui/badge/index.js";
  import { Button } from "$lib/components/ui/button/index.js";
  import * as Dialog from "$lib/components/ui/dialog/index.js";
  import * as DropdownMenu from "$lib/components/ui/dropdown-menu/index.js";
  import { Input } from "$lib/components/ui/input/index.js";
  import { Label } from "$lib/components/ui/label/index.js";
  import * as Select from "$lib/components/ui/select/index.js";
  import * as Table from "$lib/components/ui/table/index.js";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  const roleLabels: Record<string, string> = {
    admin: "Admin",
    member: "Member",
  };
  let inviteRole = $state("member");
</script>

<PageHeader title="Members">
  {#if data.isAdmin}
    <Dialog.Root>
      <Dialog.Trigger>
        {#snippet child({ props })}
          <Button {...props} size="sm"><UserPlus /> Invite</Button>
        {/snippet}
      </Dialog.Trigger>
      <Dialog.Content class="sm:max-w-md">
        <Dialog.Header>
          <Dialog.Title>Invite to {data.organisation.name}</Dialog.Title>
          <Dialog.Description>
            They'll get an email with a link to join.
          </Dialog.Description>
        </Dialog.Header>
        <form method="POST" action="?/invite" class="grid gap-4">
          <div class="grid gap-2">
            <Label for="invite-email">Email</Label>
            <Input
              id="invite-email"
              name="email"
              type="email"
              autocomplete="off"
              maxlength={254}
              required
            />
          </div>
          <div class="grid gap-2">
            <Label for="invite-role">Role</Label>
            <Select.Root type="single" name="role" bind:value={inviteRole}>
              <Select.Trigger id="invite-role" class="w-full">
                {roleLabels[inviteRole]}
              </Select.Trigger>
              <Select.Content>
                <Select.Item value="member" label="Member" />
                <Select.Item value="admin" label="Admin" />
              </Select.Content>
            </Select.Root>
          </div>
          <Dialog.Footer>
            <Button type="submit">Send invite</Button>
          </Dialog.Footer>
        </form>
      </Dialog.Content>
    </Dialog.Root>
  {/if}
</PageHeader>

<div class="grid grid-cols-1 gap-4 p-4 sm:p-6">
  {#if form?.invited}
    <Alert.Root role="status">
      <Alert.Title>Invite sent to {form.invited}.</Alert.Title>
    </Alert.Root>
  {/if}
  {#if form?.message}
    <Alert.Root variant="destructive" role="alert">
      <Alert.Title>{form.message}</Alert.Title>
    </Alert.Root>
  {/if}

  <div class="rounded-lg border">
    <Table.Root>
      <Table.Header>
        <Table.Row>
          <Table.Head>Email</Table.Head>
          <Table.Head>Role</Table.Head>
          {#if data.isAdmin}
            <Table.Head class="w-0">
              <span class="sr-only">Actions</span>
            </Table.Head>
          {/if}
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {#each data.members as member (member.id)}
          {@const otherRole = member.role === "admin" ? "member" : "admin"}
          <Table.Row>
            <Table.Cell class="font-medium">
              {member.email}
              {#if member.isYou}
                <span class="text-muted-foreground">(you)</span>
              {/if}
            </Table.Cell>
            <Table.Cell>{roleLabels[member.role]}</Table.Cell>
            {#if data.isAdmin}
              <Table.Cell>
                <form
                  id={"role-" + member.id}
                  method="POST"
                  action="?/role"
                  hidden
                >
                  <input type="hidden" name="membershipId" value={member.id} />
                  <input type="hidden" name="role" value={otherRole} />
                </form>
                <form
                  id={"remove-" + member.id}
                  method="POST"
                  action="?/remove"
                  hidden
                >
                  <input type="hidden" name="membershipId" value={member.id} />
                </form>
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger>
                    {#snippet child({ props })}
                      <Button
                        {...props}
                        size="icon-sm"
                        variant="ghost"
                        aria-label={"More for " + member.email}
                      >
                        <Ellipsis />
                      </Button>
                    {/snippet}
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Content align="end">
                    <DropdownMenu.Item class="w-full">
                      {#snippet child({ props })}
                        <button
                          {...props}
                          type="submit"
                          form={"role-" + member.id}
                        >
                          Make {roleLabels[otherRole].toLowerCase()}
                        </button>
                      {/snippet}
                    </DropdownMenu.Item>
                    <DropdownMenu.Item variant="destructive" class="w-full">
                      {#snippet child({ props })}
                        <button
                          {...props}
                          type="submit"
                          form={"remove-" + member.id}
                        >
                          {member.isYou ? "Leave organisation" : "Remove"}
                        </button>
                      {/snippet}
                    </DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Root>
              </Table.Cell>
            {/if}
          </Table.Row>
        {/each}
        {#each data.invitations as invitation (invitation.id)}
          <Table.Row>
            <Table.Cell class="text-muted-foreground">
              {invitation.email}
            </Table.Cell>
            <Table.Cell><Badge variant="outline">Invited</Badge></Table.Cell>
            <Table.Cell>
              <form method="POST" action="?/revoke" class="flex justify-end">
                <input type="hidden" name="inviteId" value={invitation.id} />
                <Button type="submit" size="sm" variant="ghost">Revoke</Button>
              </form>
            </Table.Cell>
          </Table.Row>
        {/each}
      </Table.Body>
    </Table.Root>
  </div>
</div>
