<script lang="ts">
  import { page } from "$app/state";
  import ConfigBlock from "$lib/components/ConfigBlock.svelte";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import ScopeFields from "$lib/components/ScopeFields.svelte";
  import * as Alert from "$lib/components/ui/alert/index.js";
  import * as AlertDialog from "$lib/components/ui/alert-dialog/index.js";
  import { Button, buttonVariants } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import { Checkbox } from "$lib/components/ui/checkbox/index.js";
  import { Input } from "$lib/components/ui/input/index.js";
  import { Label } from "$lib/components/ui/label/index.js";
  import * as RadioGroup from "$lib/components/ui/radio-group/index.js";
  import { clientConfig } from "$lib/config";
  import { readScopes } from "../../../../../scopes.js";
  import MethodAccess from "./MethodAccess.svelte";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let base = $derived("/orgs/" + data.organisation.id);
  let environment = $derived(data.environment ?? form?.environment ?? null);
  let back = $derived(
    environment ? base + "/environments/" + environment.host : base,
  );
  let fields = $derived(form?.fields);
  // An environment has one user-delegated integration at most.
  let hasDelegated = $derived(data.others.includes("delegated"));
  let mode = $derived(
    fields?.mode ??
      data.method?.mode ??
      (hasDelegated ? "application" : "delegated"),
  );
  let url = $derived(fields?.url ?? environment?.url ?? "");
  let id = $derived(fields?.id ?? data.method?.id ?? "");
  // The other kinds of sign-in method have a secret of their own.
  let saved = $derived(data.method?.mode === mode);
  // Each mode has its own scopes. A mode picked just now starts with reading only.
  let scopes: string[] = $derived(
    fields?.mode === mode
      ? fields.scopes
      : data.method?.mode === mode
        ? data.method.scopes
        : readScopes(mode),
  );
  const allModes = [
    {
      value: "delegated",
      label: "User-delegated integration",
      description:
        "Each member connects their own TOPdesk account, and MCP acts as them.",
      setup:
        "In TOPdesk, create one under Connected applications → User-delegated integrations, with this redirect URI:",
      id: "Client ID",
      secret: "Client secret",
    },
    {
      value: "application",
      label: "Application integration",
      description:
        "Members with access share one integration client with the permissions a TOPdesk administrator gives it. For background work, or for people without a TOPdesk account of their own.",
      setup:
        "In TOPdesk, create one under Connected applications → Application integrations and tick the permissions MCP may use. Nobody signs in: MCP connects with the client ID and secret alone.",
      id: "Client ID",
      secret: "Client secret",
    },
    {
      value: "account",
      label: "API account",
      description:
        "The same with one TOPdesk API account, which a TOPdesk administrator creates.",
      setup:
        "In TOPdesk, create an API account under Supporting Files, then an application password for it.",
      id: "Login name",
      secret: "Application password",
    },
  ];
  let modes = $derived(
    allModes.filter(
      ({ value }) =>
        value !== "delegated" ||
        !hasDelegated ||
        data.method?.mode === "delegated",
    ),
  );
  let selected = $derived(
    modes.find(({ value }) => value === mode) ?? modes[0],
  );
</script>

<PageHeader
  title={data.method
    ? data.method.label
    : environment
      ? "Add sign-in method"
      : "Add environment"}
/>

<div class="grid max-w-2xl gap-4 p-4 sm:p-6">
  {#if form?.token}
    <Card.Root>
      <Card.Header>
        <Card.Title>MCP token for {form.label}</Card.Title>
        <Card.Description>
          Members can sign in from an OAuth-capable MCP client. For clients
          without OAuth, copy this configuration now. It won't be shown again.
        </Card.Description>
      </Card.Header>
      <Card.Content>
        <ConfigBlock config={clientConfig(page.url.origin, form.token)} />
      </Card.Content>
      <Card.Footer>
        <Button href={base + "/environments/" + form.host}>Done</Button>
      </Card.Footer>
    </Card.Root>
  {:else}
    {#if form?.message}
      <Alert.Root variant="destructive" role="alert">
        <Alert.Title>{form.message}</Alert.Title>
      </Alert.Root>
    {/if}
    <Card.Root>
      <Card.Content>
        <form
          method="POST"
          action={"?/save" +
            (environment && !data.method
              ? "&environment=" + environment.host
              : "")}
          autocomplete="off"
          class="grid gap-6"
        >
          {#if environment}
            <input type="hidden" name="url" value={environment.url} />
            <p class="text-sm">
              For
              <span class="font-medium break-all">{environment.host}</span>
            </p>
          {:else}
            <div class="grid gap-2">
              <Label for="env-url">TOPdesk URL</Label>
              <Input
                id="env-url"
                type="url"
                name="url"
                placeholder="https://example.topdesk.net"
                bind:value={url}
                maxlength={128}
                required
              />
            </div>
          {/if}
          <div class="grid gap-3">
            <Label id="env-mode">Sign-in method</Label>
            <RadioGroup.Root
              name="mode"
              bind:value={mode}
              required
              aria-labelledby="env-mode"
            >
              {#each modes as option (option.value)}
                <Label
                  for={"mode-" + option.value}
                  class="flex items-start gap-3 rounded-lg border p-3 font-normal has-data-[state=checked]:border-primary"
                >
                  <RadioGroup.Item
                    id={"mode-" + option.value}
                    value={option.value}
                    class="mt-0.5"
                  />
                  <span class="grid gap-1">
                    <span class="font-medium">{option.label}</span>
                    <span class="text-muted-foreground">
                      {option.description}
                    </span>
                  </span>
                </Label>
              {/each}
            </RadioGroup.Root>
            <p class="text-sm text-muted-foreground">
              {selected.setup}
              {#if selected.value === "delegated"}
                <code class="font-mono break-all text-foreground">
                  {page.url.origin}/oauth/callback
                </code>
              {/if}
            </p>
          </div>
          {#if selected.value !== "delegated" || data.method?.name}
            <div class="grid gap-2">
              <Label for="env-name">Name</Label>
              <Input
                id="env-name"
                name="name"
                placeholder="Optional, such as Triage bot"
                value={fields?.name ?? data.method?.name ?? ""}
                maxlength={100}
              />
            </div>
          {/if}
          {#if data.method}
            <input type="hidden" name="shownId" value={data.method.id} />
          {/if}
          <div class="grid gap-2">
            <Label for="env-id">{selected.id}</Label>
            <Input
              id="env-id"
              name="id"
              bind:value={id}
              autocapitalize="none"
              spellcheck={false}
              data-1p-ignore
              data-lpignore="true"
              data-bwignore
              maxlength={1024}
              required
            />
          </div>
          <div class="grid gap-2">
            <Label for="env-secret">{selected.secret}</Label>
            <Input
              id="env-secret"
              name="secret"
              type="password"
              autocomplete="new-password"
              data-1p-ignore
              data-lpignore="true"
              data-bwignore
              maxlength={1024}
              placeholder={saved ? "Leave empty to keep the saved one" : null}
              aria-describedby={data.method ? "env-secret-note" : null}
              required={!saved}
            />
            {#if data.method}
              <p id="env-secret-note" class="text-sm text-muted-foreground">
                Entering a new one signs out MCP clients connected with this
                method.
              </p>
            {/if}
          </div>
          <fieldset class="grid gap-3" aria-describedby="env-scopes-note">
            <legend class="mb-3 text-sm leading-none font-medium">
              Scopes
            </legend>
            <ScopeFields {mode} checked={scopes} />
            <p id="env-scopes-note" class="text-sm text-muted-foreground">
              MCP can use the scopes you tick here, if TOPdesk allows them too.
            </p>
          </fieldset>
          {#if !data.method}
            <!-- Next to another method, a shared account is usually for a few people or for background work. -->
            {#key mode}
              <Label class="font-normal">
                <Checkbox
                  name="everyone"
                  checked={fields?.everyone ??
                    (mode === "delegated" || !data.others.length)}
                />
                Give all members access
              </Label>
            {/key}
          {/if}
          <div class="flex gap-2">
            <Button type="submit">
              {data.method
                ? "Save changes"
                : environment
                  ? "Add sign-in method"
                  : "Add environment"}
            </Button>
            <Button href={back} variant="outline">Cancel</Button>
          </div>
        </form>
      </Card.Content>
    </Card.Root>

    {#if data.method}
      <MethodAccess method={data.method} members={data.members} />
      <Card.Root>
        <Card.Header>
          <Card.Title>Delete sign-in method</Card.Title>
          <Card.Description>
            {#if data.method.mode === "delegated"}
              Removes its credentials, disconnects every member's TOPdesk
              account, deletes their API tokens and signs out their MCP clients.
            {:else}
              Removes its credentials, revokes its MCP tokens and signs out the
              MCP clients connected with it.
            {/if}
            {#if data.method.knowledge}Semantic search is turned off.{/if}
          </Card.Description>
        </Card.Header>
        <Card.Footer>
          <AlertDialog.Root>
            <AlertDialog.Trigger
              class={buttonVariants({ variant: "destructive" })}
            >
              Delete sign-in method
            </AlertDialog.Trigger>
            <AlertDialog.Content>
              <AlertDialog.Header>
                <AlertDialog.Title>
                  Delete {data.method.label}?
                </AlertDialog.Title>
                <AlertDialog.Description>
                  This can't be undone.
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
    {/if}
  {/if}
</div>
