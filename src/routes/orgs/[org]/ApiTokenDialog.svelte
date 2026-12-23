<script lang="ts">
  import { untrack } from "svelte";
  import { Button } from "$lib/components/ui/button/index.js";
  import * as Dialog from "$lib/components/ui/dialog/index.js";
  import { Input } from "$lib/components/ui/input/index.js";
  import { Label } from "$lib/components/ui/label/index.js";

  type Environment = {
    envId: string;
    label: string;
    url: string;
    hasApiToken: boolean;
    loginName: string;
  };
  let {
    environments,
    refused,
  }: {
    environments: Environment[];
    /** What was entered in a form the server refused, and why. */
    refused?: { envId: string; loginName: string; message: string };
  } = $props();

  // A refused form reopens for the environment it was about.
  let environment = $state(
    untrack(() => environments.find(({ envId }) => envId === refused?.envId)),
  );
  let loginName: HTMLInputElement | null = $state(null);
  let open = $state(untrack(() => environment !== undefined));
  let entered = $derived(
    refused?.envId === environment?.envId ? refused : undefined,
  );

  /** Opens the dialog to add or replace the member's token for an environment. */
  export function show(chosen: Environment) {
    environment = chosen;
    open = true;
  }
</script>

<Dialog.Root bind:open>
  <Dialog.Content
    class="max-h-[90svh] overflow-y-auto"
    onOpenAutoFocus={(event) => {
      event.preventDefault();
      loginName?.focus();
    }}
  >
    {#if environment}
      <Dialog.Header>
        <Dialog.Title class="break-all">
          {environment.hasApiToken ? "Change" : "Add"} API token for {environment.label}
        </Dialog.Title>
        <Dialog.Description>
          If you also do change management, or use other modules that your
          TOPdesk sign-in doesn't cover, add an API token of your own. MCP uses
          it only for those modules, and only for you.
        </Dialog.Description>
      </Dialog.Header>
      <p class="text-sm text-muted-foreground">
        Create one in
        <a
          href={environment.url}
          target="_blank"
          rel="noreferrer"
          class="break-all text-foreground underline underline-offset-4"
        >
          {new URL(environment.url).host}
        </a>: open the user menu at the top right, then My settings →
        Application tokens → Add. If you can't, ask a TOPdesk administrator for
        the permissions REST API (read) and Use application tokens (write).
      </p>
      <form
        method="POST"
        action="?/saveToken"
        autocomplete="off"
        class="grid gap-4"
      >
        <input type="hidden" name="envId" value={environment.envId} />
        <input type="hidden" name="url" value={environment.url} />
        {#if entered}
          <p role="alert" class="text-sm text-destructive">{entered.message}</p>
        {/if}
        <div class="grid gap-2">
          <Label for="token-login">TOPdesk login name</Label>
          <Input
            id="token-login"
            bind:ref={loginName}
            name="loginName"
            value={entered?.loginName ?? environment.loginName}
            data-1p-ignore
            data-lpignore="true"
            data-bwignore
            maxlength={1024}
            required
          />
        </div>
        <div class="grid gap-2">
          <Label for="token-value">API token</Label>
          <Input
            id="token-value"
            name="token"
            type="password"
            autocomplete="new-password"
            data-1p-ignore
            data-lpignore="true"
            data-bwignore
            maxlength={1024}
            placeholder={environment.hasApiToken
              ? "Leave empty to keep the saved one"
              : null}
            required={!environment.hasApiToken}
          />
        </div>
        <Dialog.Footer>
          <Button type="submit">Save token</Button>
        </Dialog.Footer>
      </form>
    {/if}
  </Dialog.Content>
</Dialog.Root>
