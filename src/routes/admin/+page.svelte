<script lang="ts">
  import { ArrowRight, Database, KeyRound, Plus } from "@lucide/svelte";
  import Button from "$lib/components/ui/button.svelte";
  import Input from "$lib/components/ui/input.svelte";
  import ConfigBlock from "$lib/components/ConfigBlock.svelte";
  import { clientConfig } from "$lib/config";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let selected = $derived(data.selected);
  let fields = $derived(form?.fields);
</script>

<svelte:head><title>Environments · TOPdesk MCP</title></svelte:head>
<section class="site-width py-14 sm:py-20">
  {#if !data.ready || !data.signedIn}
    <div class="admin-signin">
      <span class="brand-mark"><KeyRound size={22} aria-hidden="true" /></span>
      <h1 class="display mt-5 text-4xl">TOPdesk dashboard</h1>
      {#if data.ready}
        <p class="mt-4 max-w-sm text-muted-foreground">
          Sign in with WorkOS to configure environment OAuth as an admin or
          connect your TOPdesk account for MCP access.
        </p>
        <Button href="/auth/login" data-sveltekit-reload class="mt-6">
          Sign in with WorkOS <ArrowRight size={16} aria-hidden="true" />
        </Button>
      {:else}
        <p class="mt-4 max-w-sm text-muted-foreground">
          Dashboard sign-in is unavailable. Contact the server owner to
          configure WorkOS and storage.
        </p>
      {/if}
    </div>
  {:else}
    <div class="flex flex-wrap items-center justify-between gap-4">
      <h1 class="display text-4xl sm:text-5xl">Environments</h1>
      <form action="/auth/logout" method="POST" data-sveltekit-reload>
        <Button type="submit" variant="outline">Sign out</Button>
      </form>
    </div>

    {#if data.connectedEnv}
      <p role="status" class="mt-5 text-sm text-primary">
        Connected your TOPdesk account to {data.connectedEnv}. You can now
        authorize your MCP client at
        <code class="font-mono">{data.origin}/mcp</code>.
      </p>
    {:else if data.topdeskStatus === "denied"}
      <p role="alert" class="mt-5 text-sm text-destructive">
        TOPdesk sign-in was cancelled.
      </p>
    {:else if data.topdeskStatus === "error"}
      <p role="alert" class="mt-5 text-sm text-destructive">
        Couldn't complete TOPdesk sign-in. Try connecting again.
      </p>
    {/if}

    {#if form?.token}
      <div class="mt-9 max-w-2xl">
        <h2 class="display text-2xl">MCP connection for {form.environment}</h2>
        <p class="my-3 text-muted-foreground">
          Environment members can now connect their TOPdesk account on the
          dashboard and sign in via OAuth from their MCP client. For clients
          that don’t support OAuth, copy this token now.
        </p>
        <ConfigBlock config={clientConfig(data.origin, form.token)} />
        <Button href="/admin" data-sveltekit-reload class="mt-5">Done</Button>
      </div>
    {:else if (data.view === "add" && data.canCreate) || (data.view === "edit" && selected)}
      <div class="mt-9 max-w-xl">
        <h2 class="display text-2xl">
          {selected ? "Edit environment" : "Add environment"}
        </h2>
        {#if form?.message}<p role="alert" class="mt-4 text-destructive">
            {form.message}
          </p>{/if}
        <form method="POST" autocomplete="off" class="mt-5 grid gap-5">
          {#if selected}<input
              type="hidden"
              name="key"
              value={selected.key}
            />{/if}
          <label class="grid gap-2 text-sm font-semibold">
            TOPdesk environment URL
            <Input
              type="url"
              name="url"
              placeholder="https://example.topdesk.net"
              value={fields?.url ?? selected?.url ?? ""}
              maxlength={128}
              required
            />
          </label>
          <label class="grid gap-2 text-sm font-semibold">
            OAuth client ID
            <Input
              name="id"
              value={fields?.id ?? selected?.id ?? ""}
              maxlength={1024}
              required
            />
          </label>
          <label class="grid gap-2 text-sm font-semibold">
            OAuth client secret
            <Input
              name="secret"
              type="password"
              autocomplete="new-password"
              data-1p-ignore
              data-lpignore="true"
              maxlength={1024}
              required
            />
          </label>
          <p class="text-sm text-muted-foreground">
            Register <code class="font-mono text-foreground">
              {data.origin}/oauth/callback
            </code> as a redirect URI on this TOPdesk Connected Application so environment
            members can sign in with TOPdesk on the dashboard.
          </p>
          {#if selected}<p class="text-sm text-muted-foreground">
              Saving changes replaces this environment’s MCP token. Clients
              using the old token will need the new one.
            </p>{/if}
          <div class="flex flex-wrap gap-2">
            <Button type="submit">
              {selected
                ? "Save changes and replace token"
                : "Save and create MCP token"}
            </Button>
            <Button href="/admin" variant="outline">Cancel</Button>
          </div>
        </form>
      </div>
    {:else if data.view === "delete" && selected}
      <div class="mt-9 max-w-xl overflow-wrap-anywhere">
        <h2 class="display text-2xl">Delete {selected.url}?</h2>
        <p class="mt-3 text-muted-foreground">
          This removes its OAuth credentials, disconnects all member TOPdesk
          sessions, and revokes its MCP token.
        </p>
        {#if form?.message}<p role="alert" class="mt-4 text-destructive">
            {form.message}
          </p>{/if}
        <form method="POST" class="mt-5 flex flex-wrap gap-2">
          <input type="hidden" name="intent" value="delete" />
          <input type="hidden" name="key" value={selected.key} />
          <Button href="/admin" variant="outline">Cancel</Button>
          <Button type="submit" variant="destructive">
            Delete environment
          </Button>
        </form>
      </div>
    {:else if data.view === "members" && selected}
      <div class="mt-9 max-w-2xl">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h2 class="display text-2xl break-all">Members · {selected.url}</h2>
          <Button href="/admin" variant="outline">Back</Button>
        </div>
        {#if form?.message}<p role="alert" class="mt-4 text-destructive">
            {form.message}
          </p>{/if}
        {#if form?.invited}<p role="status" class="mt-4">
            Invite sent to {form.invited}.
          </p>{/if}
        <ul class="mt-5 divide-y divide-border border-y border-border">
          {#each data.members as member (member.id)}
            <li class="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p class="font-semibold break-all">
                  {member.email ?? member.userId}
                </p>
                <p class="text-sm text-muted-foreground">
                  {member.isOwner ? "Owner" : "Member"}
                </p>
              </div>
              {#if selected.isOwner && !member.isOwner}
                <form method="POST">
                  <input type="hidden" name="intent" value="remove-member" />
                  <input type="hidden" name="key" value={selected.key} />
                  <input type="hidden" name="membershipId" value={member.id} />
                  <Button type="submit" variant="outline">Remove</Button>
                </form>
              {/if}
            </li>
          {/each}
        </ul>
        {#if data.invitations.length}
          <h3 class="display mt-7 text-xl">Pending invites</h3>
          <ul class="mt-3 divide-y divide-border border-y border-border">
            {#each data.invitations as invitation (invitation.id)}
              <li
                class="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <p class="break-all">{invitation.email}</p>
                {#if selected.isOwner}
                  <form method="POST">
                    <input type="hidden" name="intent" value="revoke-invite" />
                    <input type="hidden" name="key" value={selected.key} />
                    <input
                      type="hidden"
                      name="inviteId"
                      value={invitation.id}
                    />
                    <Button type="submit" variant="outline">Revoke</Button>
                  </form>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
        {#if selected.isOwner}
          <form method="POST" class="mt-7 grid max-w-sm gap-3">
            <input type="hidden" name="intent" value="invite" />
            <input type="hidden" name="key" value={selected.key} />
            <label class="grid gap-2 text-sm font-semibold">
              Invite user
              <Input
                name="email"
                type="email"
                autocomplete="email"
                maxlength={254}
                required
              />
            </label>
            <Button type="submit" class="justify-self-start">
              Send invite
            </Button>
          </form>
        {/if}
      </div>
    {:else}
      {#if data.view && data.view !== "add"}<p role="status" class="mt-5">
          This environment no longer exists.
        </p>{/if}
      {#if data.environments.length === 0}
        <div class="mt-8 border-y border-border py-12">
          <Database
            size={25}
            class="text-muted-foreground"
            aria-hidden="true"
          />
          <h2 class="display mt-4 text-2xl">No environments yet</h2>
          {#if data.canCreate}
            <p class="my-3 text-muted-foreground">
              Add a TOPdesk environment to configure OAuth for your team.
            </p>
            <Button href="/admin?add">
              <Plus size={17} aria-hidden="true" /> Add environment
            </Button>
          {:else}
            <p class="my-3 text-muted-foreground">
              An environment admin can invite you to connect your TOPdesk
              account.
            </p>
          {/if}
        </div>
      {:else}
        {#if data.canCreate}
          <div class="mt-7">
            <Button href="/admin?add">
              <Plus size={17} aria-hidden="true" /> Add environment
            </Button>
          </div>
        {/if}
        <ul class="mt-7 divide-y divide-border border-y border-border">
          {#each data.environments as environment (environment.key)}
            <li class="flex flex-wrap items-center justify-between gap-3 py-4">
              <div class="min-w-0">
                <p class="font-semibold break-all">{environment.url}</p>
                <p
                  class="mt-1 font-mono text-xs text-muted-foreground break-all"
                >
                  {environment.id}
                </p>
                <p class="mt-1 text-sm text-muted-foreground">
                  {environment.isOwner ? "Owner" : "Member"} · {environment.connected
                    ? "TOPdesk connected"
                    : "TOPdesk not connected"}
                </p>
              </div>
              <div class="flex flex-wrap gap-1">
                <form method="POST">
                  <input type="hidden" name="intent" value="connect-topdesk" />
                  <input type="hidden" name="key" value={environment.key} />
                  <Button
                    type="submit"
                    variant={environment.connected ? "outline" : "default"}
                    aria-label={(environment.connected
                      ? "Reconnect TOPdesk for "
                      : "Connect TOPdesk for ") + environment.url}
                  >
                    {environment.connected
                      ? "Reconnect TOPdesk"
                      : "Connect TOPdesk"}
                  </Button>
                </form>
                {#if environment.connected}
                  <form method="POST">
                    <input
                      type="hidden"
                      name="intent"
                      value="disconnect-topdesk"
                    />
                    <input type="hidden" name="key" value={environment.key} />
                    <Button
                      type="submit"
                      variant="ghost"
                      aria-label={"Disconnect TOPdesk for " + environment.url}
                    >
                      Disconnect
                    </Button>
                  </form>
                {/if}
                {#if environment.canManage}
                  <Button
                    href={"/admin?edit=" + environment.key}
                    variant="outline"
                    aria-label={"Edit " + environment.url}
                  >
                    Edit
                  </Button>
                {/if}
                <Button
                  href={"/admin?members=" + environment.key}
                  variant="ghost"
                  aria-label={"Members of " + environment.url}
                >
                  Members
                </Button>
                {#if environment.isOwner}
                  <Button
                    href={"/admin?delete=" + environment.key}
                    variant="ghost"
                    aria-label={"Delete " + environment.url}
                  >
                    Delete
                  </Button>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  {/if}
</section>
