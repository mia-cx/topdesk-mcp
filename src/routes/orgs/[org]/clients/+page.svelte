<script lang="ts">
  import { page } from "$app/state";
  import CopyField from "$lib/components/CopyField.svelte";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import { Button } from "$lib/components/ui/button/index.js";
  import * as Table from "$lib/components/ui/table/index.js";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
</script>

<PageHeader title="MCP clients" />

<div class="grid grid-cols-1 gap-4 p-4 sm:p-6">
  {#if data.clients.length === 0}
    <div
      class="grid grid-cols-1 gap-4 rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground sm:p-10"
    >
      You haven't connected an MCP client yet. Add this URL to one:
      <div class="mx-auto w-full max-w-sm text-left">
        <CopyField value={page.url.origin + "/mcp"} label="MCP URL" />
      </div>
    </div>
  {:else}
    <div class="rounded-lg border">
      <Table.Root>
        <Table.Header>
          <Table.Row>
            <Table.Head>Client</Table.Head>
            <Table.Head>Environment</Table.Head>
            <Table.Head class="hidden sm:table-cell">Connected</Table.Head>
            <Table.Head class="hidden sm:table-cell">Last used</Table.Head>
            <Table.Head class="w-0">
              <span class="sr-only">Actions</span>
            </Table.Head>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {#each data.clients as client (client.grantId)}
            <Table.Row>
              <Table.Cell class="font-medium break-words whitespace-normal">
                {client.name}
                {#if client.host}
                  <span class="block font-normal text-muted-foreground">
                    {client.host}
                  </span>
                {/if}
                <span class="block font-normal text-muted-foreground sm:hidden">
                  Used {client.used}
                </span>
              </Table.Cell>
              <Table.Cell class="break-words whitespace-normal">
                {client.environment}
                <span class="block text-muted-foreground">
                  {client.access}
                </span>
                {#if client.also}
                  <span class="block text-muted-foreground">
                    Also as {client.also}
                  </span>
                {/if}
              </Table.Cell>
              <Table.Cell class="hidden text-muted-foreground sm:table-cell">
                {client.connected}
              </Table.Cell>
              <Table.Cell class="hidden text-muted-foreground sm:table-cell">
                {client.used}
              </Table.Cell>
              <Table.Cell>
                <form method="POST" action="?/revoke">
                  <input type="hidden" name="grantId" value={client.grantId} />
                  <Button
                    type="submit"
                    size="sm"
                    variant="outline"
                    aria-label={`Revoke ${client.name} for ${client.environment}`}
                  >
                    Revoke
                  </Button>
                </form>
              </Table.Cell>
            </Table.Row>
          {/each}
        </Table.Body>
      </Table.Root>
    </div>
  {/if}
</div>
