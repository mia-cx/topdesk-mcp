<script lang="ts">
  import { Button } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let readyCount = $derived(
    data.environments.filter((env) => env.ready).length,
  );
</script>

<svelte:head><title>Authorize · TOPdesk MCP</title></svelte:head>
<main class="flex min-h-svh items-center justify-center p-4">
  <Card.Root class="w-full max-w-md">
    <Card.Header>
      <Card.Title>Connect {data.clientName}</Card.Title>
      <Card.Description>
        {#if data.email}Signed in as {data.email}.{/if}
        Choose which TOPdesk environment it can use.
      </Card.Description>
    </Card.Header>
    <Card.Content class="grid gap-4">
      {#if form?.message}
        <p role="alert" class="text-sm text-destructive">{form.message}</p>
      {/if}
      {#if readyCount > 0}
        <form
          id="authorize"
          method="POST"
          autocomplete="off"
          class="grid gap-2"
        >
          <input type="hidden" name="nonce" value={data.nonce} />
          <fieldset class="grid gap-2">
            <legend class="sr-only">TOPdesk environment</legend>
            {#each data.environments as env (env.key)}
              <label
                class="flex items-center gap-3 rounded-lg border p-3 text-sm has-checked:border-primary {env.ready
                  ? 'cursor-pointer hover:bg-muted'
                  : 'opacity-60'}"
              >
                <input
                  type="radio"
                  name="environment"
                  value={env.key}
                  checked={env.key === data.selected}
                  disabled={!env.ready}
                  required
                  class="accent-primary"
                />
                <span class="grid min-w-0 flex-1">
                  <span class="font-medium break-all">{env.label}</span>
                  <span class="break-all text-muted-foreground">
                    {env.organisation} · {env.url}
                  </span>
                </span>
                <span class="shrink-0 text-xs text-muted-foreground">
                  {#if !env.ready}
                    TOPdesk not connected
                  {:else}
                    {env.writes ? "Read and write" : "Read only"}
                  {/if}
                </span>
              </label>
            {/each}
          </fieldset>
        </form>
      {:else}
        <p class="text-sm text-muted-foreground">
          No TOPdesk environment is ready yet. Add one or connect your TOPdesk
          account on the dashboard, then connect again from your MCP client.
        </p>
      {/if}
    </Card.Content>
    <Card.Footer class="flex gap-2">
      {#if readyCount > 0}
        <Button type="submit" form="authorize">Authorize</Button>
        <Button
          type="submit"
          form="authorize"
          name="intent"
          value="cancel"
          variant="outline"
          formnovalidate
        >
          Cancel
        </Button>
      {:else}
        <Button href="/orgs">Open dashboard</Button>
        <form method="POST">
          <input type="hidden" name="nonce" value={data.nonce} />
          <input type="hidden" name="intent" value="cancel" />
          <Button type="submit" variant="outline">Cancel</Button>
        </form>
      {/if}
    </Card.Footer>
  </Card.Root>
</main>
