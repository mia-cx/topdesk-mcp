<script lang="ts">
  import NewOrganisationForm from "$lib/components/NewOrganisationForm.svelte";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
</script>

<svelte:head>
  {#if !data.email}<title>TOPdesk MCP</title>{/if}
</svelte:head>

{#if !data.email}
  <p class="text-sm text-muted-foreground">
    Sign-in isn't set up on this server yet.
  </p>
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
