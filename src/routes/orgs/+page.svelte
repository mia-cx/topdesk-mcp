<script lang="ts">
  import NewOrganisationForm from "$lib/components/NewOrganisationForm.svelte";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import { Button } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
</script>

<svelte:head>
  {#if !data.email}<title>Sign in · TOPdesk MCP</title>{/if}
</svelte:head>

{#if !data.email}
  <Card.Root class="w-full max-w-sm">
    <Card.Header>
      <Card.Title>TOPdesk MCP</Card.Title>
      <Card.Description>
        {data.ready
          ? "Sign in to manage your organisations and TOPdesk environments."
          : "Sign-in isn't set up on this server yet."}
      </Card.Description>
    </Card.Header>
    {#if data.ready}
      <Card.Footer>
        <Button href="/auth/login" class="w-full" data-sveltekit-reload>
          Sign in
        </Button>
      </Card.Footer>
    {/if}
  </Card.Root>
{:else}
  <PageHeader title="New organisation" />
  <div class="max-w-md p-4 sm:p-6">
    <p class="mb-5 text-sm text-muted-foreground">
      Create an organisation for your team, or ask an admin to invite you to
      theirs.
    </p>
    <NewOrganisationForm name={form?.name} message={form?.message} />
  </div>
{/if}
