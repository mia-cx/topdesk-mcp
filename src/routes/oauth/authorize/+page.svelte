<script lang="ts">
  import { ArrowRight, KeyRound } from "@lucide/svelte";
  import Button from "$lib/components/ui/button.svelte";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let connectedCount = $derived(
    data.environments.filter((env) => env.connected).length,
  );
</script>

<svelte:head><title>Authorize · TOPdesk MCP</title></svelte:head>
<section class="site-width py-14 sm:py-20">
  <div class="mx-auto max-w-md">
    <span class="brand-mark"><KeyRound size={22} aria-hidden="true" /></span>
    <h1 class="display mt-5 text-4xl">Connect {data.clientName}</h1>
    <p class="mt-3 text-muted-foreground">
      {#if data.email}
        Signed in as <span class="font-medium text-foreground">
          {data.email}
        </span>.
      {/if}
      Choose which TOPdesk environment to grant read-only MCP access to.
    </p>
    {#if form?.message}
      <p role="alert" class="mt-4 text-sm text-destructive">{form.message}</p>
    {/if}

    {#if connectedCount > 0}
      <form method="POST" autocomplete="off" class="mt-6 grid gap-5">
        <input type="hidden" name="nonce" value={data.nonce} />
        <fieldset class="grid gap-2">
          <legend class="text-sm font-semibold">TOPdesk environment</legend>
          {#each data.environments as env (env.key)}
            <label
              class="flex items-center justify-between gap-3 rounded-md border border-border px-3.5 py-3 text-sm {env.connected
                ? 'cursor-pointer hover:bg-muted/40'
                : 'opacity-60'}"
            >
              <span class="flex items-center gap-3 min-w-0">
                <input
                  type="radio"
                  name="orgId"
                  value={env.key}
                  checked={env.key === data.selectedOrgId}
                  disabled={!env.connected}
                  required
                />
                <span class="font-medium break-all">{env.url}</span>
              </span>
              <span class="shrink-0 text-xs text-muted-foreground">
                {env.connected ? "TOPdesk connected" : "Not connected"}
              </span>
            </label>
          {/each}
        </fieldset>
        <div class="flex flex-wrap gap-2">
          <Button type="submit">
            Authorize <ArrowRight size={16} aria-hidden="true" />
          </Button>
          <Button
            type="submit"
            name="intent"
            value="cancel"
            variant="outline"
            formnovalidate
          >
            Cancel
          </Button>
        </div>
      </form>
    {:else}
      <div class="mt-6 rounded-md border border-border p-4 text-sm">
        <p class="font-medium">No connected TOPdesk environment yet</p>
        <p class="mt-1 text-muted-foreground">
          Sign in to your TOPdesk environment on the dashboard first, then
          return to your MCP client to connect.
        </p>
        <div class="mt-4 flex flex-wrap gap-2">
          <Button href="/admin">
            Open dashboard <ArrowRight size={16} aria-hidden="true" />
          </Button>
          <form method="POST">
            <input type="hidden" name="nonce" value={data.nonce} />
            <input type="hidden" name="intent" value="cancel" />
            <Button type="submit" variant="outline">Cancel</Button>
          </form>
        </div>
      </div>
    {/if}
  </div>
</section>
