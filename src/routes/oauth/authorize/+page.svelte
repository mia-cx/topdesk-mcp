<script lang="ts">
  import { ArrowRight, KeyRound } from "@lucide/svelte";
  import Button from "$lib/components/ui/button.svelte";
  import Input from "$lib/components/ui/input.svelte";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
</script>

<svelte:head><title>Sign in to TOPdesk · TOPdesk MCP</title></svelte:head>
<section class="site-width py-14 sm:py-20">
  <div class="mx-auto max-w-md">
    <span class="brand-mark"><KeyRound size={22} aria-hidden="true" /></span>
    <h1 class="display mt-5 text-4xl">Sign in to TOPdesk</h1>
    <p class="mt-4 text-muted-foreground">
      <strong class="font-semibold text-foreground">{data.clientName}</strong>
      wants read-only access to your TOPdesk environment.
    </p>
    {#if form?.message}
      <p role="alert" class="mt-4 text-sm text-destructive">{form.message}</p>
    {/if}
    <form method="POST" class="mt-6 grid gap-5">
      <input type="hidden" name="nonce" value={data.nonce} />
      <label class="grid gap-2 text-sm font-semibold">
        TOPdesk environment
        <Input
          name="tenant"
          placeholder="example.topdesk.net"
          value={form?.tenant ?? data.tenant}
          maxlength={128}
          required
        />
      </label>
      <div class="flex flex-wrap gap-2">
        <Button type="submit">
          Continue to TOPdesk <ArrowRight size={16} aria-hidden="true" />
        </Button>
        <Button
          type="submit"
          name="intent"
          value="cancel"
          formnovalidate
          variant="outline"
        >
          Cancel
        </Button>
      </div>
    </form>
  </div>
</section>
