<script lang="ts">
  import * as AlertDialog from "$lib/components/ui/alert-dialog/index.js";
  import { Button, buttonVariants } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import * as Table from "$lib/components/ui/table/index.js";

  let {
    on,
    source,
    status,
  }: {
    on: boolean;
    /** The label of the environment it's turned on for, this one or another for the same tenant. */
    source: string | null;
    status: {
      items: number;
      updatedAt: number | null;
      updating: boolean;
      failure: string | null;
      retryAt: number | null;
      /** Found often in the last 30 days, but not updated for over a year. */
      outdated: {
        number: string;
        url: string | null;
        updatedAt: number;
        found: number;
      }[];
    } | null;
  } = $props();

  // Swedish dates are ISO dates, in the reader's own time zone.
  const time = (at: number) =>
    new Date(at).toLocaleString("sv-SE", {
      dateStyle: "short",
      timeStyle: "short",
    });
</script>

<Card.Root>
  <Card.Header>
    <Card.Title>Semantic search</Card.Title>
    <Card.Description>
      MCP clients can always find knowledge items by title, keywords and number.
      This also searches their text, by meaning and by word, in every
      environment for this TOPdesk URL. Members only find what they can open in
      TOPdesk.
    </Card.Description>
  </Card.Header>
  {#if on}
    <Card.Content>
      <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        <dt class="text-muted-foreground">Knowledge items indexed</dt>
        <dd>{(status?.items ?? 0).toLocaleString("en")}</dd>
        <dt class="text-muted-foreground">Last updated</dt>
        <dd>
          {#if status?.updating}
            Updating now
          {:else if status?.updatedAt}
            <time datetime={new Date(status.updatedAt).toISOString()}>
              {time(status.updatedAt)}
            </time>
          {:else}
            Not yet
          {/if}
        </dd>
      </dl>
      {#if status?.failure}
        <p role="alert" class="mt-4 text-sm text-destructive">
          {status.failure}
          {#if status.retryAt}
            Trying again at {time(status.retryAt)}.
          {:else}
            Correct it in TOPdesk or enter a new secret, then choose Update now.
          {/if}
        </p>
      {/if}
      {#if status?.outdated.length}
        <section id="outdated" class="mt-6 text-sm">
          <h3 class="font-medium">Check if these are still correct</h3>
          <p class="mt-1 text-muted-foreground">
            MCP clients found these knowledge items often in the last 30 days,
            but nobody has updated them for over a year.
          </p>
          <Table.Root class="mt-2">
            <Table.Header>
              <Table.Row>
                <Table.Head class="pl-0">Knowledge item</Table.Head>
                <Table.Head>Last updated</Table.Head>
                <Table.Head class="pr-0 text-right">Found</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {#each status.outdated as item (item.number)}
                <Table.Row>
                  <Table.Cell class="pl-0">
                    {#if item.url}
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        class="underline underline-offset-4"
                      >
                        {item.number}
                      </a>
                    {:else}
                      {item.number}
                    {/if}
                  </Table.Cell>
                  <Table.Cell>
                    <time datetime={new Date(item.updatedAt).toISOString()}>
                      {time(item.updatedAt).slice(0, 10)}
                    </time>
                  </Table.Cell>
                  <Table.Cell class="pr-0 text-right tabular-nums">
                    {item.found}×
                  </Table.Cell>
                </Table.Row>
              {/each}
            </Table.Body>
          </Table.Root>
        </section>
      {/if}
    </Card.Content>
    <Card.Footer class="gap-2">
      {#if !status?.updating}
        <form method="POST" action="?/knowledge">
          <input type="hidden" name="search" value="on" />
          <Button type="submit" variant="outline">Update now</Button>
        </form>
      {/if}
      <AlertDialog.Root>
        <AlertDialog.Trigger class={buttonVariants({ variant: "outline" })}>
          Turn off
        </AlertDialog.Trigger>
        <AlertDialog.Content>
          <AlertDialog.Header>
            <AlertDialog.Title>Turn off semantic search?</AlertDialog.Title>
            <AlertDialog.Description>
              This deletes the search index. Turning it on again rebuilds it.
            </AlertDialog.Description>
          </AlertDialog.Header>
          <form method="POST" action="?/knowledge">
            <input type="hidden" name="search" value="off" />
            <AlertDialog.Footer>
              <AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
              <Button type="submit" variant="destructive">Turn off</Button>
            </AlertDialog.Footer>
          </form>
        </AlertDialog.Content>
      </AlertDialog.Root>
    </Card.Footer>
  {:else if source}
    <Card.Content class="text-sm">Turned on in {source}.</Card.Content>
  {:else}
    <Card.Footer>
      <form method="POST" action="?/knowledge">
        <input type="hidden" name="search" value="on" />
        <Button type="submit" variant="outline">Turn on</Button>
      </form>
    </Card.Footer>
  {/if}
</Card.Root>
