<script lang="ts">
  import { untrack } from "svelte";
  import HostName from "$lib/components/HostName.svelte";
  import { Button } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let chosen = $state(untrack(() => data.selected));
  let ready = $derived(
    data.environments.find(({ key }) => key === chosen)?.ready ?? true,
  );
  const access = (writes: boolean) => (writes ? "Read and write" : "Read only");
  let problem = $derived(
    form?.message ??
      (data.topdeskStatus === "denied"
        ? "TOPdesk sign-in was cancelled."
        : data.topdeskStatus === "error"
          ? "Couldn't finish TOPdesk sign-in. Try connecting again."
          : null),
  );
</script>

<svelte:head><title>Authorise · TOPdesk MCP</title></svelte:head>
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
              <div
                class="rounded-lg border text-sm has-[input[type=radio]:checked]:border-primary"
              >
                <label
                  class="flex cursor-pointer items-center gap-3 rounded-lg p-3 hover:bg-muted"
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
                    <span class="font-medium break-words">
                      <HostName host={env.host} />
                    </span>
                    <span class="break-words text-muted-foreground">
                      {env.organisation}{env.as ? " · as " + env.as : ""}
                    </span>
                  </span>
                  <span class="shrink-0 text-xs text-muted-foreground">
                    {#if !env.ready}
                      Not connected yet
                    {:else}
                      {access(env.writes)}
                    {/if}
                  </span>
                </label>
                {#if env.key === chosen && env.ready}
                  {#each env.also as other (other.key)}
                    <label
                      class="flex cursor-pointer items-center gap-3 rounded-lg p-3 pt-2 hover:bg-muted"
                    >
                      <input
                        type="checkbox"
                        name="also"
                        value={other.key}
                        class="accent-primary"
                      />
                      <span class="min-w-0 flex-1 break-words">
                        Also let {data.clientName} act as {other.name}
                      </span>
                      <span class="shrink-0 text-xs text-muted-foreground">
                        {access(other.writes)}
                      </span>
                    </label>
                  {/each}
                {/if}
              </div>
            {/each}
          </fieldset>
        </form>
      {:else if !data.blocked.length}
        <p class="text-sm text-muted-foreground">
          You don't have access to a TOPdesk environment yet. Add one on the
          dashboard or ask an admin, then connect again from your MCP client.
        </p>
      {/if}
      {#each data.blocked as organisation (organisation.id)}
        <p class="text-sm text-muted-foreground">
          {organisation.name} requires two-step sign-in.
          <a
            href="/orgs/account?required={organisation.id}"
            class="text-foreground underline"
          >
            Turn it on
          </a>, then connect again from your MCP client.
        </p>
      {/each}
    </Card.Content>
    <Card.Footer class="flex gap-2">
      {#if data.environments.length}
        <Button type="submit" form="authorize">
          {ready ? "Authorise" : "Connect TOPdesk account"}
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
