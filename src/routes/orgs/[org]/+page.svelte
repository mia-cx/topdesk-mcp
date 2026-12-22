<script lang="ts">
  import { Ellipsis, Plus } from "@lucide/svelte";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import * as Alert from "$lib/components/ui/alert/index.js";
  import { Badge } from "$lib/components/ui/badge/index.js";
  import { Button } from "$lib/components/ui/button/index.js";
  import * as DropdownMenu from "$lib/components/ui/dropdown-menu/index.js";
  import * as Table from "$lib/components/ui/table/index.js";
  import ApiTokenDialog from "./ApiTokenDialog.svelte";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let base = $derived("/orgs/" + data.organisation.id);
  const modeLabels: Record<string, string> = {
    delegated: "User-delegated",
    application: "Application integration",
    account: "API account",
  };
  let notice = $derived(
    form?.message ??
      (data.topdeskStatus === "denied"
        ? "TOPdesk sign-in was cancelled."
        : data.topdeskStatus === "error"
          ? "Couldn't finish TOPdesk sign-in. Try connecting again."
          : null),
  );
  let tokenDialog: ApiTokenDialog;
</script>

<PageHeader title="Environments">
  {#if data.isAdmin}
    <Button href={base + "/environments/new"} size="sm">
      <Plus /> Add environment
    </Button>
  {/if}
</PageHeader>

<div class="grid grid-cols-1 gap-4 p-4 sm:p-6">
  {#if data.connectedLabel}
    <Alert.Root role="status">
      <Alert.Title>
        Connected your TOPdesk account to {data.connectedLabel}.
      </Alert.Title>
    </Alert.Root>
  {/if}
  {#if notice}
    <Alert.Root variant="destructive" role="alert">
      <Alert.Title>{notice}</Alert.Title>
    </Alert.Root>
  {/if}

  {#if data.environments.length === 0}
    <div
      class="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground"
    >
      {data.isAdmin
        ? "Add a TOPdesk environment to give members MCP access."
        : "No admin has given you access to a TOPdesk environment yet."}
    </div>
  {:else}
    <div class="rounded-lg border">
      <Table.Root>
        <Table.Header>
          <Table.Row>
            <Table.Head>Environment</Table.Head>
            <Table.Head class="hidden sm:table-cell">Mode</Table.Head>
            <Table.Head>TOPdesk account</Table.Head>
            <Table.Head class="w-0">
              <span class="sr-only">Actions</span>
            </Table.Head>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {#each data.environments as environment (environment.envId)}
            {@const delegated = environment.mode === "delegated"}
            <Table.Row>
              <Table.Cell class="font-medium break-all whitespace-normal">
                {#if data.isAdmin}
                  <a
                    href={base + "/environments/" + environment.envId}
                    class="hover:underline"
                  >
                    {environment.label}
                  </a>
                {:else}
                  {environment.label}
                {/if}
                {#if environment.name}
                  <span class="block font-normal text-muted-foreground">
                    {environment.url}
                  </span>
                {/if}
                {#if environment.outdated}
                  <a
                    href={base +
                      "/environments/" +
                      environment.envId +
                      "#outdated"}
                    class="mt-1 block font-normal break-normal underline underline-offset-4"
                  >
                    {environment.outdated === 1
                      ? "1 knowledge item to check"
                      : environment.outdated + " knowledge items to check"}
                  </a>
                {/if}
              </Table.Cell>
              <Table.Cell class="hidden sm:table-cell">
                <Badge variant="secondary">
                  {modeLabels[environment.mode]}
                </Badge>
              </Table.Cell>
              <Table.Cell class="whitespace-normal text-muted-foreground">
                {#if !environment.usable}
                  No access
                {:else if environment.mode === "account"}
                  {environment.id}
                {:else if !delegated}
                  Shared, no sign-in needed
                {:else if environment.connected}
                  Yours
                {:else}
                  Not connected
                {/if}
                {#if environment.hasApiToken}
                  <span class="block">API token added</span>
                {:else if environment.takesApiToken}
                  <Button
                    size="sm"
                    variant="link"
                    class="flex px-0"
                    aria-label={"Add API token for " + environment.label}
                    onclick={() => tokenDialog.show(environment)}
                  >
                    Add API token
                  </Button>
                {/if}
              </Table.Cell>
              <Table.Cell>
                <div class="flex justify-end gap-1">
                  {#if delegated && environment.usable && !environment.connected}
                    <form method="POST" action="?/connect">
                      <input
                        type="hidden"
                        name="envId"
                        value={environment.envId}
                      />
                      <Button type="submit" size="sm" variant="outline">
                        Connect
                      </Button>
                    </form>
                  {/if}
                  {#if environment.connected || environment.hasApiToken}
                    <form
                      id={"reconnect-" + environment.envId}
                      method="POST"
                      action="?/connect"
                      hidden
                    >
                      <input
                        type="hidden"
                        name="envId"
                        value={environment.envId}
                      />
                    </form>
                    <form
                      id={"disconnect-" + environment.envId}
                      method="POST"
                      action="?/disconnect"
                      hidden
                    >
                      <input
                        type="hidden"
                        name="envId"
                        value={environment.envId}
                      />
                    </form>
                    <form
                      id={"remove-token-" + environment.envId}
                      method="POST"
                      action="?/removeToken"
                      hidden
                    >
                      <input
                        type="hidden"
                        name="envId"
                        value={environment.envId}
                      />
                    </form>
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger>
                        {#snippet child({ props })}
                          <Button
                            {...props}
                            size="icon-sm"
                            variant="ghost"
                            aria-label={"More for " + environment.label}
                          >
                            <Ellipsis />
                          </Button>
                        {/snippet}
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Content align="end" class="w-max">
                        {#if environment.connected && environment.usable}
                          <DropdownMenu.Item class="w-full">
                            {#snippet child({ props })}
                              <button
                                {...props}
                                type="submit"
                                form={"reconnect-" + environment.envId}
                              >
                                Reconnect
                              </button>
                            {/snippet}
                          </DropdownMenu.Item>
                        {/if}
                        {#if environment.connected}
                          <DropdownMenu.Item class="w-full">
                            {#snippet child({ props })}
                              <button
                                {...props}
                                type="submit"
                                form={"disconnect-" + environment.envId}
                              >
                                Disconnect
                              </button>
                            {/snippet}
                          </DropdownMenu.Item>
                        {/if}
                        {#if environment.hasApiToken}
                          {#if environment.takesApiToken}
                            <DropdownMenu.Item
                              onSelect={() => tokenDialog.show(environment)}
                            >
                              Replace API token
                            </DropdownMenu.Item>
                          {/if}
                          <DropdownMenu.Item class="w-full">
                            {#snippet child({ props })}
                              <button
                                {...props}
                                type="submit"
                                form={"remove-token-" + environment.envId}
                              >
                                Remove API token
                              </button>
                            {/snippet}
                          </DropdownMenu.Item>
                        {/if}
                      </DropdownMenu.Content>
                    </DropdownMenu.Root>
                  {/if}
                </div>
              </Table.Cell>
            </Table.Row>
          {/each}
        </Table.Body>
      </Table.Root>
    </div>
  {/if}
</div>

<ApiTokenDialog
  bind:this={tokenDialog}
  environments={data.environments}
  refused={form?.apiToken}
/>
