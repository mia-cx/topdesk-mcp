<script lang="ts">
  import { Database, Plus } from "@lucide/svelte";
  import Button from "$lib/components/ui/button.svelte";
  import Input from "$lib/components/ui/input.svelte";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let base = $derived("/orgs/" + data.organisation.id);
  const selectClass =
    "h-11 rounded-md border border-input bg-background px-3 text-sm";
</script>

<svelte:head><title>{data.organisation.name} · TOPdesk MCP</title></svelte:head>
<section class="site-width py-14 sm:py-20">
  <a href="/orgs" class="text-sm font-semibold hover:underline">
    Organisations
  </a>
  <h1 class="display mt-3 text-4xl break-all sm:text-5xl">
    {data.organisation.name}
  </h1>
  <p class="mt-2 text-muted-foreground">
    You’re {data.isAdmin ? "an admin" : "a member"}.
  </p>

  {#if data.connectedUrl}
    <p role="status" class="mt-5 text-sm text-primary">
      Connected your TOPdesk account to {data.connectedUrl}.
    </p>
  {:else if data.topdeskStatus === "denied"}
    <p role="alert" class="mt-5 text-sm text-destructive">
      TOPdesk sign-in was cancelled.
    </p>
  {:else if data.topdeskStatus === "error"}
    <p role="alert" class="mt-5 text-sm text-destructive">
      Couldn’t complete TOPdesk sign-in. Try connecting again.
    </p>
  {/if}
  {#if form?.message}
    <p role="alert" class="mt-5 text-sm text-destructive">{form.message}</p>
  {/if}

  {#if data.confirmDelete}
    <div class="mt-9 max-w-xl">
      <h2 class="display text-2xl break-all">
        Delete {data.organisation.name}?
      </h2>
      <p class="mt-3 text-muted-foreground">
        This deletes its environments and MCP tokens, removes every member, and
        disconnects all TOPdesk accounts.
      </p>
      <form method="POST" action="?/delete" class="mt-5 flex flex-wrap gap-2">
        <Button href={base} variant="outline">Cancel</Button>
        <Button type="submit" variant="destructive">Delete organisation</Button>
      </form>
    </div>
  {:else}
    <div class="mt-10 flex flex-wrap items-center justify-between gap-3">
      <h2 class="display text-2xl">Environments</h2>
      {#if data.isAdmin}
        <Button href={base + "/environments/new"}>
          <Plus size={17} aria-hidden="true" /> Add environment
        </Button>
      {/if}
    </div>
    {#if data.environments.length === 0}
      <div class="mt-5 border-y border-border py-10">
        <Database size={25} class="text-muted-foreground" aria-hidden="true" />
        <p class="mt-3 text-muted-foreground">
          {data.isAdmin
            ? "Add a TOPdesk environment to give members MCP access."
            : "An admin hasn’t added a TOPdesk environment yet."}
        </p>
      </div>
    {:else}
      <ul class="mt-5 divide-y divide-border border-y border-border">
        {#each data.environments as environment (environment.envId)}
          <li class="flex flex-wrap items-center justify-between gap-3 py-4">
            <div class="min-w-0">
              <p class="font-semibold break-all">{environment.url}</p>
              <p class="mt-1 text-sm text-muted-foreground">
                {#if environment.mode === "standalone"}
                  Standalone · acts as {environment.id}
                {:else}
                  Operator-delegated · {environment.connected
                    ? "your TOPdesk account is connected"
                    : "your TOPdesk account isn’t connected"}
                {/if}
              </p>
            </div>
            <div class="flex flex-wrap gap-1">
              {#if environment.mode === "delegated"}
                <form method="POST" action="?/connect">
                  <input type="hidden" name="envId" value={environment.envId} />
                  <Button
                    type="submit"
                    variant={environment.connected ? "outline" : "default"}
                    aria-label={(environment.connected
                      ? "Reconnect TOPdesk for "
                      : "Connect TOPdesk for ") + environment.url}
                  >
                    {environment.connected ? "Reconnect" : "Connect TOPdesk"}
                  </Button>
                </form>
                {#if environment.connected}
                  <form method="POST" action="?/disconnect">
                    <input
                      type="hidden"
                      name="envId"
                      value={environment.envId}
                    />
                    <Button
                      type="submit"
                      variant="ghost"
                      aria-label={"Disconnect TOPdesk for " + environment.url}
                    >
                      Disconnect
                    </Button>
                  </form>
                {/if}
              {/if}
              {#if data.isAdmin}
                <Button
                  href={base + "/environments/" + environment.envId}
                  variant="outline"
                  aria-label={"Edit " + environment.url}
                >
                  Edit
                </Button>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    {/if}

    <h2 class="display mt-12 text-2xl">Members</h2>
    {#if form?.invited}
      <p role="status" class="mt-4">Invite sent to {form.invited}.</p>
    {/if}
    <ul class="mt-5 divide-y divide-border border-y border-border">
      {#each data.members as member (member.id)}
        <li class="flex flex-wrap items-center justify-between gap-3 py-3">
          <div class="min-w-0">
            <p class="font-semibold break-all">
              {member.email}{member.isYou ? " (you)" : ""}
            </p>
            {#if !data.isAdmin}
              <p class="text-sm text-muted-foreground">
                {member.role === "admin" ? "Admin" : "Member"}
              </p>
            {/if}
          </div>
          {#if data.isAdmin}
            <div class="flex flex-wrap gap-1">
              <form method="POST" action="?/role" class="flex gap-1">
                <input type="hidden" name="membershipId" value={member.id} />
                <select
                  name="role"
                  class={selectClass}
                  aria-label={"Role for " + member.email}
                  value={member.role}
                >
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </select>
                <Button type="submit" variant="outline">Save role</Button>
              </form>
              <form method="POST" action="?/remove">
                <input type="hidden" name="membershipId" value={member.id} />
                <Button
                  type="submit"
                  variant="ghost"
                  aria-label={"Remove " + member.email}
                >
                  Remove
                </Button>
              </form>
            </div>
          {/if}
        </li>
      {/each}
    </ul>

    {#if data.isAdmin}
      {#if data.invitations.length}
        <h3 class="display mt-7 text-xl">Pending invites</h3>
        <ul class="mt-3 divide-y divide-border border-y border-border">
          {#each data.invitations as invitation (invitation.id)}
            <li class="flex flex-wrap items-center justify-between gap-3 py-3">
              <p class="break-all">{invitation.email}</p>
              <form method="POST" action="?/revoke">
                <input type="hidden" name="inviteId" value={invitation.id} />
                <Button type="submit" variant="outline">Revoke</Button>
              </form>
            </li>
          {/each}
        </ul>
      {/if}

      <form method="POST" action="?/invite" class="mt-7 grid max-w-md gap-3">
        <label class="grid gap-2 text-sm font-semibold">
          Invite by email
          <Input
            name="email"
            type="email"
            autocomplete="off"
            maxlength={254}
            required
          />
        </label>
        <div class="flex flex-wrap gap-2">
          <select name="role" class={selectClass} aria-label="Role">
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </select>
          <Button type="submit">Send invite</Button>
        </div>
      </form>

      <h2 class="display mt-12 text-2xl">Settings</h2>
      <form method="POST" action="?/rename" class="mt-5 grid max-w-md gap-3">
        <label class="grid gap-2 text-sm font-semibold">
          Name
          <Input
            name="name"
            value={data.organisation.name}
            maxlength={100}
            required
          />
        </label>
        <Button type="submit" variant="outline" class="justify-self-start">
          Rename
        </Button>
      </form>
      <Button href={base + "?delete"} variant="ghost" class="mt-6">
        Delete organisation
      </Button>
    {/if}
  {/if}
</section>
