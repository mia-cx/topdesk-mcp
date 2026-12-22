<script lang="ts">
  import { Ellipsis, Plus } from "@lucide/svelte";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import * as Alert from "$lib/components/ui/alert/index.js";
  import { Badge } from "$lib/components/ui/badge/index.js";
  import { Button } from "$lib/components/ui/button/index.js";
  import * as DropdownMenu from "$lib/components/ui/dropdown-menu/index.js";
  import * as Table from "$lib/components/ui/table/index.js";
  import { modeLabels } from "$lib/modes";
  import ApiTokenDialog from "./ApiTokenDialog.svelte";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let base = $derived("/orgs/" + data.organisation.id);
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

<!-- A narrow screen breaks the host before its domain, not in the middle of a word. -->
{#snippet name(host: string)}
  {host.split(".")[0]}<wbr />{host.slice(host.indexOf("."))}
{/snippet}

<PageHeader title="Environments">
  {#if data.isAdmin}
    <Button href={base + "/environments/new"} size="sm">
      <Plus /> Add environment
    </Button>
  {/if}
</PageHeader>

<div class="grid grid-cols-1 gap-4 p-4 sm:p-6">
  {#if data.connectedHost}
    <Alert.Root role="status">
      <Alert.Title>
        Connected your TOPdesk account to {data.connectedHost}.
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
            <Table.Head class="hidden sm:table-cell">
              Sign-in methods
            </Table.Head>
            <Table.Head>TOPdesk account</Table.Head>
            <Table.Head class="w-0">
              <span class="sr-only">Actions</span>
            </Table.Head>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {#each data.environments as { host, modes, outdated, own, shared } (host)}
            {@const link = base + "/environments/" + host}
            <Table.Row>
              <Table.Cell class="font-medium break-words whitespace-normal">
                {#if data.isAdmin}
                  <a href={link} class="hover:underline">
                    {@render name(host)}
                  </a>
                {:else}
                  {@render name(host)}
                {/if}
                {#if outdated}
                  <a
                    href={link + "#outdated"}
                    class="mt-1 block font-normal break-normal underline underline-offset-4"
                  >
                    {outdated === 1
                      ? "1 knowledge item to check"
                      : outdated + " knowledge items to check"}
                  </a>
                {/if}
              </Table.Cell>
              <Table.Cell class="hidden sm:table-cell">
                <div class="flex flex-wrap gap-1">
                  {#each modes as mode (mode)}
                    <Badge variant="secondary">{modeLabels[mode]}</Badge>
                  {/each}
                </div>
              </Table.Cell>
              <Table.Cell class="whitespace-normal text-muted-foreground">
                {#each own as environment (environment.envId)}
                  {#if environment.name}
                    <span class="block text-foreground">
                      {environment.name}
                    </span>
                  {/if}
                  {#if !environment.usable}
                    No access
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
                {:else}
                  {#if shared.length}
                    Shared, no sign-in needed
                  {:else}
                    No access
                  {/if}
                {/each}
              </Table.Cell>
              <Table.Cell>
                {#each own as environment (environment.envId)}
                  <div class="flex items-center justify-end gap-1">
                    {#if environment.name}
                      <span class="text-muted-foreground">
                        {environment.name}
                      </span>
                    {/if}
                    {#if environment.usable && !environment.connected}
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
                {/each}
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
  environments={data.environments.flatMap(({ own }) => own)}
  refused={form?.apiToken}
/>
