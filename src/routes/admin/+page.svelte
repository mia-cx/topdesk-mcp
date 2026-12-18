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
    {:else if data.view === "add" || (data.view === "edit" && selected)}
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
    {:else}
      {#if data.view}<p role="status" class="mt-5">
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
          <p class="my-3 text-muted-foreground">
            Add a TOPdesk environment to issue its first MCP token.
          </p>
          <Button href="/admin?add">
            <Plus size={17} aria-hidden="true" /> Add environment
          </Button>
        </div>
      {:else}
        <div class="mt-7">
          <Button href="/admin?add">
            <Plus size={17} aria-hidden="true" /> Add environment
          </Button>
        </div>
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
                  href={"/admin?delete=" + environment.key}
                  variant="ghost"
                  aria-label={"Delete " + environment.url}
                >
                  Delete
                </Button>
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  {/if}
</section>
