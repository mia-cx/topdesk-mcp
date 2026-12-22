<script lang="ts">
  import { untrack } from "svelte";
  import { Button } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let chosen = $state(untrack(() => data.selected));
  let ready = $derived(
    data.environments.find(({ key }) => key === chosen)?.ready ?? true,
  );
  let problem = $derived(
    form?.message ??
      (data.topdeskStatus === "denied"
        ? "TOPdesk sign-in was cancelled."
        : data.topdeskStatus === "error"
          ? "Couldn't finish TOPdesk sign-in. Try connecting again."
          : null),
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
      {#if problem}
        <p role="alert" class="text-sm text-destructive">{problem}</p>
      {/if}
      {#if data.environments.length}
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
                class="flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm hover:bg-muted has-checked:border-primary"
              >
                <input
                  type="radio"
                  name="environment"
                  value={env.key}
                  checked={env.key === data.selected}
                  onchange={() => (chosen = env.key)}
                  required
                  class="accent-primary"
                />
                <span class="grid min-w-0 flex-1">
                  <span class="font-medium break-all">{env.host}</span>
                  <span class="break-words text-muted-foreground">
                    {env.organisation}{env.as ? " · as " + env.as : ""}
                  </span>
                </span>
                <span class="shrink-0 text-xs text-muted-foreground">
                  {#if !env.ready}
                    Not connected yet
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
          You don't have access to a TOPdesk environment yet. Add one on the
          dashboard or ask an admin, then connect again from your MCP client.
        </p>
      {/if}
    </Card.Content>
    <Card.Footer class="flex gap-2">
      {#if data.environments.length}
        <Button type="submit" form="authorize">
          {ready ? "Authorize" : "Connect TOPdesk account"}
        </Button>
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
