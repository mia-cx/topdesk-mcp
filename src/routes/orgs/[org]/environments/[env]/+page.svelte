<script lang="ts">
  import Button from "$lib/components/ui/button.svelte";
  import Input from "$lib/components/ui/input.svelte";
  import ConfigBlock from "$lib/components/ConfigBlock.svelte";
  import { clientConfig } from "$lib/config";
  import { page } from "$app/state";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let base = $derived("/orgs/" + data.organisation.id);
  let fields = $derived(form?.fields);
  let initialMode = $derived(
    fields?.mode ?? data.environment?.mode ?? "delegated",
  );
  let mode = $state("");
  $effect.pre(() => {
    mode = initialMode;
  });
  let standalone = $derived(mode === "standalone");
  const modes = [
    {
      value: "delegated",
      label: "Operator-delegated",
      description:
        "Each member connects their own TOPdesk account, and MCP acts as that operator.",
    },
    {
      value: "standalone",
      label: "Standalone",
      description:
        "Every member works as one TOPdesk API account that a TOPdesk administrator creates.",
    },
  ];
</script>

<svelte:head>
  <title>
    {data.environment ? "Edit environment" : "Add environment"} · TOPdesk MCP
  </title>
</svelte:head>
<section class="site-width py-14 sm:py-20">
  <a href={base} class="text-sm font-semibold break-all hover:underline">
    {data.organisation.name}
  </a>

  {#if form?.token}
    <div class="mt-5 max-w-2xl">
      <h1 class="display text-3xl break-all">MCP token for {form.url}</h1>
      <p class="my-3 text-muted-foreground">
        Members can sign in from an OAuth-capable MCP client. For clients
        without OAuth, copy this configuration now. It won’t be shown again.
      </p>
      <ConfigBlock config={clientConfig(page.url.origin, form.token)} />
      <Button href={base} class="mt-5">Done</Button>
    </div>
  {:else if data.confirmDelete && data.environment}
    <div class="mt-5 max-w-xl">
      <h1 class="display text-3xl break-all">
        Delete {data.environment.url}?
      </h1>
      <p class="mt-3 text-muted-foreground">
        This removes its credentials, disconnects every member’s TOPdesk
        account, and revokes its MCP tokens.
      </p>
      <form method="POST" action="?/delete" class="mt-5 flex flex-wrap gap-2">
        <Button href={base} variant="outline">Cancel</Button>
        <Button type="submit" variant="destructive">Delete environment</Button>
      </form>
    </div>
  {:else}
    <div class="mt-5 max-w-xl">
      <h1 class="display text-3xl">
        {data.environment ? "Edit environment" : "Add environment"}
      </h1>
      {#if form?.message}<p role="alert" class="mt-4 text-destructive">
          {form.message}
        </p>{/if}
      <form
        method="POST"
        action="?/save"
        autocomplete="off"
        class="mt-5 grid gap-5"
      >
        <label class="grid gap-2 text-sm font-semibold">
          TOPdesk environment URL
          <Input
            type="url"
            name="url"
            placeholder="https://example.topdesk.net"
            value={fields?.url ?? data.environment?.url ?? ""}
            maxlength={128}
            required
          />
        </label>
        <fieldset class="grid gap-2">
          <legend class="mb-2 text-sm font-semibold">How TOPdesk acts</legend>
          {#each modes as option (option.value)}
            <label
              class="flex cursor-pointer gap-3 rounded-md border border-border px-3.5 py-3 text-sm hover:bg-muted/40"
            >
              <input
                type="radio"
                name="mode"
                value={option.value}
                bind:group={mode}
                required
              />
              <span>
                <span class="block font-semibold">{option.label}</span>
                <span class="block text-muted-foreground">
                  {option.description}
                </span>
              </span>
            </label>
          {/each}
        </fieldset>
        <label class="grid gap-2 text-sm font-semibold">
          {standalone ? "API account login name" : "OAuth client ID"}
          <Input
            name="id"
            value={fields?.id ?? data.environment?.id ?? ""}
            maxlength={1024}
            required
          />
        </label>
        <label class="grid gap-2 text-sm font-semibold">
          {standalone ? "Application password" : "OAuth client secret"}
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
        {#if !standalone}
          <p class="text-sm text-muted-foreground">
            Register <code class="font-mono text-foreground">
              {page.url.origin}/oauth/callback
            </code> as a redirect URI on this TOPdesk Connected Application.
          </p>
        {/if}
        {#if data.environment}
          <p class="text-sm text-muted-foreground">
            Saving signs out MCP clients connected to this environment.
          </p>
        {/if}
        <div class="flex flex-wrap gap-2">
          <Button type="submit">
            {data.environment ? "Save changes" : "Add environment"}
          </Button>
          <Button href={base} variant="outline">Cancel</Button>
        </div>
      </form>
      {#if data.environment}
        <Button href="?delete" variant="ghost" class="mt-8">
          Delete environment
        </Button>
      {/if}
    </div>
  {/if}
</section>
