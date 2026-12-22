<script lang="ts">
  import { page } from "$app/state";
  import ConfigBlock from "$lib/components/ConfigBlock.svelte";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import * as Alert from "$lib/components/ui/alert/index.js";
  import * as AlertDialog from "$lib/components/ui/alert-dialog/index.js";
  import { Button, buttonVariants } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import { Checkbox } from "$lib/components/ui/checkbox/index.js";
  import { Input } from "$lib/components/ui/input/index.js";
  import { Label } from "$lib/components/ui/label/index.js";
  import * as RadioGroup from "$lib/components/ui/radio-group/index.js";
  import { clientConfig } from "$lib/config";
  import { readScopes, scopeGroups } from "../../../../../scopes.js";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let base = $derived("/orgs/" + data.organisation.id);
  let fields = $derived(form?.fields);
  let mode = $derived(fields?.mode ?? data.environment?.mode ?? "delegated");
  let url = $derived(fields?.url ?? data.environment?.url ?? "");
  let id = $derived(fields?.id ?? data.environment?.id ?? "");
  // A saved secret only works for the URL, mode and ID it was entered with.
  let saved = $derived(
    data.environment?.mode === mode &&
      data.environment.url === url.trim().replace(/\/$/, "") &&
      data.environment.id === id.trim(),
  );
  let groups = $derived(scopeGroups[mode as keyof typeof scopeGroups]);
  // Each mode has its own scopes. A mode picked just now starts with reading only.
  let scopes: string[] = $derived(
    fields?.mode === mode
      ? fields.scopes
      : data.environment?.mode === mode
        ? data.environment.scopes
        : readScopes(mode),
  );
  const modes = [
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
        "Every member works through one integration client with the permissions a TOPdesk administrator gives it.",
      setup:
        "In TOPdesk, create one under Connected applications → Application integrations and tick the permissions MCP may use. Nobody signs in: MCP connects with the client ID and secret alone.",
      id: "Client ID",
      secret: "Client secret",
    },
    {
      value: "account",
      label: "API account",
      description:
        "Every member works as one TOPdesk API account that a TOPdesk administrator creates.",
      setup:
        "In TOPdesk, create an API account under Supporting Files, then an application password for it.",
      id: "Login name",
      secret: "Application password",
    },
  ];
  let selected = $derived(
    modes.find(({ value }) => value === mode) ?? modes[0],
  );
</script>

<PageHeader
  title={data.environment ? data.environment.label : "Add environment"}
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
        <Button href={base}>Done</Button>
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
          action="?/save"
          autocomplete="off"
          class="grid gap-6"
        >
          <div class="grid gap-2">
            <Label for="env-name">Name</Label>
            <Input
              id="env-name"
              name="name"
              placeholder="Optional, such as Triage bot"
              value={fields?.name ?? data.environment?.name ?? ""}
              maxlength={100}
            />
          </div>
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
          <div class="grid gap-3">
            <Label id="env-mode">Mode</Label>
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
          <div class="grid gap-2">
            <Label for="env-id">{selected.id}</Label>
            <Input
              id="env-id"
              name="id"
              bind:value={id}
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
              maxlength={1024}
              placeholder={saved ? "Leave empty to keep the saved one" : null}
              aria-describedby={data.environment ? "env-secret-note" : null}
              required={!saved}
            />
            {#if data.environment}
              <p id="env-secret-note" class="text-sm text-muted-foreground">
                Entering a new one signs out MCP clients connected to this
                environment.
              </p>
            {/if}
          </div>
          <fieldset class="grid gap-3" aria-describedby="env-scopes-note">
            <legend class="mb-3 text-sm leading-none font-medium">
              Scopes
            </legend>
            {#key mode}
              <div class="grid gap-4 rounded-lg border p-3 sm:gap-3">
                {#each groups as group (group.label)}
                  <div
                    role="group"
                    aria-label={group.label}
                    class="grid gap-2 text-sm sm:grid-cols-[11rem_1fr]"
                  >
                    <span class="text-muted-foreground">{group.label}</span>
                    <div class="flex flex-wrap gap-x-5 gap-y-3">
                      {#each group.scopes as scope (scope.id)}
                        <Label class="font-normal">
                          <Checkbox
                            name="scopes"
                            value={scope.id}
                            checked={scopes.includes(scope.id)}
                          />
                          {scope.label}
                        </Label>
                      {/each}
                    </div>
                  </div>
                {/each}
              </div>
            {/key}
            <p id="env-scopes-note" class="text-sm text-muted-foreground">
              MCP can use the scopes you tick here, if TOPdesk allows them too.
            </p>
          </fieldset>
          <div class="flex gap-2">
            <Button type="submit">
              {data.environment ? "Save changes" : "Add environment"}
            </Button>
            <Button href={base} variant="outline">Cancel</Button>
          </div>
        </form>
      </Card.Content>
    </Card.Root>

    {#if data.environment}
      <Card.Root>
        <Card.Header>
          <Card.Title>Delete environment</Card.Title>
          <Card.Description>
            Removes its credentials, disconnects every member's TOPdesk account
            and revokes its MCP tokens.
          </Card.Description>
        </Card.Header>
        <Card.Footer>
          <AlertDialog.Root>
            <AlertDialog.Trigger
              class={buttonVariants({ variant: "destructive" })}
            >
              Delete environment
            </AlertDialog.Trigger>
            <AlertDialog.Content>
              <AlertDialog.Header>
                <AlertDialog.Title>
                  Delete {data.environment.label}?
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
