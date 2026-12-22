<script lang="ts">
  import PageHeader from "$lib/components/PageHeader.svelte";
  import { Button } from "$lib/components/ui/button/index.js";
  import * as Table from "$lib/components/ui/table/index.js";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
  let filter = $derived(data.reads ? "show=all" : "");
  // Swedish dates are ISO dates, in the reader's own time zone.
  const time = (at: number) =>
    new Date(at).toLocaleString("sv-SE", {
      dateStyle: "short",
      timeStyle: "short",
    });
</script>

<PageHeader title="Audit log" />

<div class="grid grid-cols-1 gap-4 p-4 sm:p-6">
  {#if !data.zeroRetention}
    <nav aria-label="Filter" class="flex gap-1">
      {#each [["Changes", "?", !data.reads], ["Everything", "?show=all", data.reads]] as const as [label, href, current] (label)}
        <Button
          {href}
          size="sm"
          variant={current ? "secondary" : "ghost"}
          aria-current={current ? "page" : undefined}
        >
          {label}
        </Button>
      {/each}
    </nav>
  {/if}
  {#if data.entries.length === 0}
    <div
      class="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground sm:p-10"
    >
      {#if data.zeroRetention}
        Zero data retention is on, so nothing is logged.
      {:else}
        Nothing logged in the last {data.days} days.
      {/if}
    </div>
  {:else}
    <div class="rounded-lg border">
      <Table.Root>
        <Table.Header>
          <Table.Row>
            <Table.Head class="hidden md:table-cell">When</Table.Head>
            <Table.Head>Who</Table.Head>
            <Table.Head>What</Table.Head>
            <Table.Head class="hidden md:table-cell">Environment</Table.Head>
            <Table.Head class="hidden md:table-cell">Result</Table.Head>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {#each data.entries as entry (entry.id)}
            <Table.Row class="align-top">
              <Table.Cell class="hidden text-muted-foreground md:table-cell">
                <time datetime={new Date(entry.at).toISOString()}>
                  {time(entry.at)}
                </time>
              </Table.Cell>
              <Table.Cell class="break-words whitespace-normal">
                <span class="[overflow-wrap:anywhere]">
                  {entry.who ?? entry.client}
                </span>
                {#if entry.who && entry.client}
                  <span class="block text-muted-foreground">
                    {entry.client}
                  </span>
                {/if}
                <span class="block text-muted-foreground md:hidden">
                  {time(entry.at)}
                </span>
              </Table.Cell>
              <Table.Cell class="[overflow-wrap:anywhere] whitespace-normal">
                <span class="font-medium" title={entry.operation}>
                  {entry.action}
                </span>
                {#if entry.target}
                  <span class="block">{entry.target}</span>
                {/if}
                {#if entry.detail}
                  <span class="block text-muted-foreground">
                    {entry.detail}
                  </span>
                {/if}
                <span class="block text-muted-foreground md:hidden">
                  {[entry.environment, entry.result.text]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </Table.Cell>
              <Table.Cell class="hidden whitespace-normal md:table-cell">
                {entry.environment}
              </Table.Cell>
              <Table.Cell
                class="hidden md:table-cell {entry.result.ok
                  ? 'text-muted-foreground'
                  : 'text-destructive'}"
              >
                {entry.result.text}
              </Table.Cell>
            </Table.Row>
          {/each}
        </Table.Body>
      </Table.Root>
    </div>
  {/if}
  {#if data.older || data.paged}
    <div class="flex gap-2">
      {#if data.paged}
        <Button href={"?" + filter} size="sm" variant="outline">Newest</Button>
      {/if}
      {#if data.older}
        <Button
          href={"?" +
            [filter, "before=" + data.older].filter(Boolean).join("&")}
          size="sm"
          variant="outline"
        >
          Older
        </Button>
      {/if}
    </div>
  {/if}
</div>
