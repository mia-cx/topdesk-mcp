<script lang="ts">
  import { ArrowRight, Building2, KeyRound } from "@lucide/svelte";
  import Button from "$lib/components/ui/button.svelte";
  import Input from "$lib/components/ui/input.svelte";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
</script>

<svelte:head><title>Organisations · TOPdesk MCP</title></svelte:head>
<section class="site-width py-14 sm:py-20">
  {#if !data.signedIn}
    <div class="admin-signin">
      <span class="brand-mark"><KeyRound size={22} aria-hidden="true" /></span>
      <h1 class="display mt-5 text-4xl">TOPdesk dashboard</h1>
      {#if data.ready}
        <p class="mt-4 max-w-sm text-muted-foreground">
          Sign in to set up TOPdesk environments for your organisation or to
          connect your TOPdesk account.
        </p>
        <Button href="/auth/login" data-sveltekit-reload class="mt-6">
          Sign in <ArrowRight size={16} aria-hidden="true" />
        </Button>
      {:else}
        <p class="mt-4 max-w-sm text-muted-foreground">
          Dashboard sign-in is unavailable. Contact the server owner to
          configure WorkOS and storage.
        </p>
      {/if}
    </div>
  {:else}
    <div class="flex flex-wrap items-center justify-between gap-4">
      <h1 class="display text-4xl sm:text-5xl">Organisations</h1>
      <form action="/auth/logout" method="POST" data-sveltekit-reload>
        <Button type="submit" variant="outline">Sign out</Button>
      </form>
    </div>

    {#if data.organisations.length === 0}
      <div class="mt-8 border-y border-border py-12">
        <Building2 size={25} class="text-muted-foreground" aria-hidden="true" />
        <h2 class="display mt-4 text-2xl">No organisations yet</h2>
        <p class="my-3 max-w-md text-muted-foreground">
          Create one for your team, or ask an organisation admin to invite you.
        </p>
      </div>
    {:else}
      <ul class="mt-7 divide-y divide-border border-y border-border">
        {#each data.organisations as organisation (organisation.id)}
          <li>
            <a
              href={"/orgs/" + organisation.id}
              class="flex items-center justify-between gap-3 py-4 hover:bg-muted/40"
            >
              <span class="min-w-0">
                <span class="block font-semibold break-all">
                  {organisation.name}
                </span>
                <span class="mt-1 block text-sm text-muted-foreground">
                  {organisation.role === "admin" ? "Admin" : "Member"}
                </span>
              </span>
              <ArrowRight
                size={16}
                class="shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </a>
          </li>
        {/each}
      </ul>
    {/if}

    <form method="POST" class="mt-9 grid max-w-sm gap-3">
      <label class="grid gap-2 text-sm font-semibold">
        New organisation
        <Input name="name" value={form?.name ?? ""} maxlength={100} required />
      </label>
      {#if form?.message}<p role="alert" class="text-sm text-destructive">
          {form.message}
        </p>{/if}
      <Button type="submit" class="justify-self-start">
        Create organisation
      </Button>
    </form>
  {/if}
</section>
