<script lang="ts">
  import { Plus } from "@lucide/svelte";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import * as Alert from "$lib/components/ui/alert/index.js";
  import * as AlertDialog from "$lib/components/ui/alert-dialog/index.js";
  import { Button, buttonVariants } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import { Textarea } from "$lib/components/ui/textarea/index.js";
  import * as Table from "$lib/components/ui/table/index.js";
  import { modeLabels } from "$lib/modes";
  import SemanticSearch from "./SemanticSearch.svelte";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let base = $derived("/orgs/" + data.organisation.id + "/environments/");
  let add = $derived(base + "new?environment=" + data.host);
</script>

<PageHeader title={data.host} />

<div class="grid max-w-2xl gap-4 p-4 sm:p-6">
  {#if form?.message}
    <Alert.Root variant="destructive" role="alert">
      <Alert.Title>{form.message}</Alert.Title>
    </Alert.Root>
  {/if}
  <Card.Root>
    <Card.Header>
      <Card.Title>Sign-in methods</Card.Title>
      <Card.Description>
        How MCP signs in to this TOPdesk. With a user-delegated integration,
        members work as themselves.
      </Card.Description>
    </Card.Header>
    <Card.Content>
      <div class="rounded-lg border">
        <Table.Root>
          <Table.Header>
            <Table.Row>
              <Table.Head>Method</Table.Head>
              <Table.Head>Access</Table.Head>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {#each data.methods as method (method.envId)}
              <Table.Row>
                <Table.Cell class="font-medium break-words whitespace-normal">
                  <a
                    href={base + method.envId}
                    class="underline underline-offset-4"
                  >
                    {method.label}
                  </a>
                  {#if !method.label.startsWith(modeLabels[method.mode])}
                    <span class="block font-normal text-muted-foreground">
                      {modeLabels[method.mode]}
                    </span>
                  {/if}
                </Table.Cell>
                <Table.Cell class="whitespace-normal text-muted-foreground">
                  {method.access}
                </Table.Cell>
              </Table.Row>
            {/each}
          </Table.Body>
        </Table.Root>
      </div>
    </Card.Content>
    <Card.Footer>
      <Button href={add} variant="outline"><Plus /> Add sign-in method</Button>
    </Card.Footer>
  </Card.Root>

  <SemanticSearch {...data.search} {add} />

  <Card.Root>
    <Card.Header>
      <Card.Title>Custom settings</Card.Title>
      <Card.Description>
        Let agents fill in custom fields, choose whether TOPdesk sends an
        e-mail, or keep them from changing some records. Or mark everything they
        change.
      </Card.Description>
    </Card.Header>
    {#if data.settings.length}
      <Card.Content>
        <div class="rounded-lg border">
          <Table.Root>
            <Table.Header>
              <Table.Row>
                <Table.Head>Setting</Table.Head>
                <Table.Head>Records</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {#each data.settings as setting (setting.id)}
                <Table.Row>
                  <Table.Cell
                    class="[overflow-wrap:anywhere] whitespace-normal"
                  >
                    <a
                      href={base + data.host + "/settings/" + setting.id}
                      class="font-medium underline underline-offset-4"
                    >
                      {setting.name}
                    </a>
                    <span class="block text-muted-foreground">
                      {setting.description}
                    </span>
                  </Table.Cell>
                  <Table.Cell
                    class="whitespace-normal text-muted-foreground first-letter:uppercase"
                  >
                    {setting.records}
                  </Table.Cell>
                </Table.Row>
              {/each}
            </Table.Body>
          </Table.Root>
        </div>
      </Card.Content>
    {/if}
    <Card.Footer>
      <Button href={base + data.host + "/settings/new"} variant="outline">
        <Plus /> Add setting
      </Button>
    </Card.Footer>
  </Card.Root>

  <Card.Root>
    <Card.Header>
      <Card.Title>Redaction</Card.Title>
      <Card.Description>
        Hide fields, or text such as BSNs and dates, from agents. They can still
        search for it.
      </Card.Description>
    </Card.Header>
    {#if data.redactions.length}
      <Card.Content>
        <div class="rounded-lg border">
          <Table.Root>
            <Table.Header>
              <Table.Row>
                <Table.Head>Hidden</Table.Head>
                <Table.Head>Where</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {#each data.redactions as redaction (redaction.id)}
                <Table.Row>
                  <Table.Cell
                    class="[overflow-wrap:anywhere] whitespace-normal"
                  >
                    <a
                      href={base + data.host + "/redactions/" + redaction.id}
                      class="font-medium underline underline-offset-4"
                    >
                      {redaction.name}
                    </a>
                  </Table.Cell>
                  <Table.Cell class="whitespace-normal text-muted-foreground">
                    {redaction.where}
                  </Table.Cell>
                </Table.Row>
              {/each}
            </Table.Body>
          </Table.Root>
        </div>
      </Card.Content>
    {/if}
    <Card.Footer>
      <Button href={base + data.host + "/redactions/new"} variant="outline">
        <Plus /> Add redaction
      </Button>
    </Card.Footer>
  </Card.Root>

  <Card.Root>
    <Card.Header>
      <Card.Title id="instructions-title">Instructions for agents</Card.Title>
      <Card.Description id="instructions-description">
        How your team works in TOPdesk, such as what your statuses mean and
        which dates to trust. Agents read this at the start of a conversation.
      </Card.Description>
    </Card.Header>
    <Card.Content>
      <form id="instructions" method="POST" action="?/instructions">
        <Textarea
          name="instructions"
          rows={6}
          aria-labelledby="instructions-title"
          aria-describedby="instructions-description"
          value={form?.instructions ?? data.instructions}
        />
      </form>
    </Card.Content>
    <Card.Footer>
      <Button type="submit" form="instructions">Save instructions</Button>
    </Card.Footer>
  </Card.Root>

  <Card.Root>
    <Card.Header>
      <Card.Title>Delete environment</Card.Title>
      <Card.Description>
        Deletes all its sign-in methods, custom settings, redactions and
        instructions, disconnects every member's TOPdesk account, deletes their
        API tokens and signs out all MCP clients.
      </Card.Description>
    </Card.Header>
    <Card.Footer>
      <AlertDialog.Root>
        <AlertDialog.Trigger class={buttonVariants({ variant: "destructive" })}>
          Delete environment
        </AlertDialog.Trigger>
        <AlertDialog.Content>
          <AlertDialog.Header>
            <AlertDialog.Title class="break-all">
              Delete {data.host}?
            </AlertDialog.Title>
            <AlertDialog.Description>
              This can't be undone. Nothing is deleted in TOPdesk itself.
            </AlertDialog.Description>
          </AlertDialog.Header>
          <form method="POST" action="?/delete">
            <AlertDialog.Footer>
              <AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
              <Button type="submit" variant="destructive">Delete</Button>
            </AlertDialog.Footer>
          </form>
        </AlertDialog.Content>
      </AlertDialog.Root>
    </Card.Footer>
  </Card.Root>
</div>
