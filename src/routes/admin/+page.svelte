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
      <h1 class="display mt-5 text-4xl">TOPdesk admin</h1>
      {#if data.ready}
        <p class="mt-4 max-w-sm text-muted-foreground">
          Manage OAuth credentials and issue MCP connection tokens for your
          environments.
        </p>
        <Button href="/auth/login" data-sveltekit-reload class="mt-6">
          Sign in with WorkOS <ArrowRight size={16} aria-hidden="true" />
        </Button>
      {:else}
        <p class="mt-4 max-w-sm text-muted-foreground">
          Admin sign-in is unavailable. Contact the server owner to configure
          WorkOS and storage.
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

    {#if form?.token}
      <div class="mt-9 max-w-2xl">
        <h2 class="display text-2xl">MCP connection for {form.environment}</h2>
        <p class="my-3 text-muted-foreground">
          Copy this configuration now. Share it privately with the operators who
          need read-only access to this environment.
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
            </code> as a redirect URI on this TOPdesk Connected Application so operators
            can sign in with OAuth.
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
          This removes its OAuth credentials and revokes its MCP token.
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
              Add a TOPdesk environment to issue its first MCP token.
            </p>
            <Button href="/admin?add">
              <Plus size={17} aria-hidden="true" /> Add environment
            </Button>
          {:else}
            <p class="my-3 text-muted-foreground">
              An environment owner can invite you to manage their environment.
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
                  {environment.isOwner ? "Owner" : "Member"}
                </p>
              </div>
              <div class="flex gap-1">
                <Button
                  href={"/admin?edit=" + environment.key}
                  variant="outline"
                  aria-label={"Edit " + environment.url}
                >
                  Edit
                </Button>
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
