<script lang="ts">
  import PageHeader from "$lib/components/PageHeader.svelte";
  import * as Alert from "$lib/components/ui/alert/index.js";
  import * as AlertDialog from "$lib/components/ui/alert-dialog/index.js";
  import { Button, buttonVariants } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import { Input } from "$lib/components/ui/input/index.js";
  import { Label } from "$lib/components/ui/label/index.js";
  import { Skeleton } from "$lib/components/ui/skeleton/index.js";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  const time = (at: string) =>
    new Date(at).toLocaleString("sv-SE", {
      dateStyle: "short",
      timeStyle: "short",
    });
</script>

{#snippet problem(about: string)}
  {#if form?.about === about}
    <p role="alert" class="text-sm text-destructive">{form.message}</p>
  {/if}
{/snippet}

<PageHeader title="Account" />

<div class="grid max-w-2xl grid-cols-1 gap-4 p-4 sm:p-6">
  {#if data.done}
    <Alert.Root role="status">
      <Alert.Title>{data.done}</Alert.Title>
    </Alert.Root>
  {/if}

  {#if data.requiredBy}
    <Alert.Root>
      <Alert.Title>{data.requiredBy} requires two-step sign-in</Alert.Title>
      <Alert.Description>
        <p>Turn it on to open this organisation and use it through MCP.</p>
        <form method="POST" action="?/start" class="mt-2">
          <input type="hidden" name="change" value="two-step" />
          <Button type="submit">Turn on two-step sign-in</Button>
        </form>
      </Alert.Description>
    </Alert.Root>
  {/if}

  <Card.Root>
    <Card.Header>
      <Card.Title>Email</Card.Title>
      {#if data.managed}
        <Card.Description>
          Your organisation manages your details and how you sign in.
        </Card.Description>
      {:else}
        {#await data.details then { password }}
          {#if password === false}
            <!-- WorkOS drops a Google login whose address no longer matches. -->
            <Card.Description>
              If you sign in with Google, set a password before you change your
              email. Changing it can disconnect Google.
            </Card.Description>
          {/if}
        {:catch}{/await}
      {/if}
    </Card.Header>
    <Card.Content class="grid gap-2">
      <div class="flex items-center justify-between gap-4">
        <span class="min-w-0 text-sm break-words">{data.email}</span>
        {#if !data.managed}
          <form method="POST" action="?/start">
            <input type="hidden" name="change" value="email" />
            <Button type="submit" variant="outline" aria-label="Change email">
              Change
            </Button>
          </form>
        {/if}
      </div>
      {@render problem("email")}
    </Card.Content>
  </Card.Root>

  {#await data.details}
    <Skeleton class="h-36 rounded-xl" />
    <Skeleton class="h-36 rounded-xl" />
    <Skeleton class="h-36 rounded-xl" />
  {:then details}
    <Card.Root>
      <Card.Header>
        <Card.Title>Name</Card.Title>
      </Card.Header>
      <Card.Content class="grid gap-2">
        {#if data.managed}
          <span class="text-sm">
            {[details.firstName, details.lastName].filter(Boolean).join(" ") ||
              "None"}
          </span>
        {:else}
          <form
            method="POST"
            action="?/name"
            class="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          >
            <div class="grid gap-2">
              <Label for="first-name">First name</Label>
              <Input
                id="first-name"
                name="firstName"
                value={details.firstName}
                autocomplete="given-name"
                maxlength={100}
              />
            </div>
            <div class="grid gap-2">
              <Label for="last-name">Last name</Label>
              <Input
                id="last-name"
                name="lastName"
                value={details.lastName}
                autocomplete="family-name"
                maxlength={100}
              />
            </div>
            <Button
              type="submit"
              variant="outline"
              class="justify-self-start"
              aria-label="Save name"
            >
              Save
            </Button>
          </form>
          {@render problem("name")}
        {/if}
      </Card.Content>
    </Card.Root>

    {#if !data.managed && details.password !== null}
      <Card.Root>
        <Card.Header>
          <Card.Title>Password</Card.Title>
        </Card.Header>
        <Card.Content class="grid gap-2">
          {#if details.password}
            <form
              method="POST"
              action="?/password"
              class="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
            >
              <input
                type="text"
                autocomplete="username"
                value={data.email}
                readonly
                hidden
              />
              <div class="grid gap-2">
                <Label for="current-password">Current password</Label>
                <Input
                  id="current-password"
                  name="currentPassword"
                  type="password"
                  autocomplete="current-password"
                  required
                />
              </div>
              <div class="grid gap-2">
                <Label for="new-password">New password</Label>
                <Input
                  id="new-password"
                  name="newPassword"
                  type="password"
                  autocomplete="new-password"
                  required
                />
              </div>
              <Button
                type="submit"
                variant="outline"
                class="justify-self-start"
                aria-label="Save password"
              >
                Save
              </Button>
            </form>
          {:else}
            <form method="POST" action="?/start">
              <input type="hidden" name="change" value="password" />
              <Button type="submit" variant="outline">Set a password</Button>
            </form>
          {/if}
          {@render problem("password")}
        </Card.Content>
      </Card.Root>
    {/if}

    {#if details.twoStep || (details.twoStep === false && (!data.managed || data.requiredBy))}
      <Card.Root>
        <Card.Header>
          <Card.Title>Two-step sign-in</Card.Title>
          <Card.Description>
            Asks for a code from an authenticator app when you sign in.
          </Card.Description>
        </Card.Header>
        <Card.Content class="grid gap-2">
          <div class="flex items-center justify-between gap-4 text-sm">
            {details.twoStep ? "On" : "Off"}
            {#if details.twoStep}
              <AlertDialog.Root>
                <AlertDialog.Trigger
                  class={buttonVariants({ variant: "outline" })}
                  aria-label="Turn off two-step sign-in"
                >
                  Turn off
                </AlertDialog.Trigger>
                <AlertDialog.Content>
                  <AlertDialog.Header>
                    <AlertDialog.Title>
                      Turn off two-step sign-in?
                    </AlertDialog.Title>
                  </AlertDialog.Header>
                  <form method="POST" action="?/start">
                    <input type="hidden" name="change" value="no-two-step" />
                    <AlertDialog.Footer>
                      <AlertDialog.Cancel type="button">
                        Cancel
                      </AlertDialog.Cancel>
                      <Button type="submit" variant="destructive">
                        Turn off
                      </Button>
                    </AlertDialog.Footer>
                  </form>
                </AlertDialog.Content>
              </AlertDialog.Root>
            {:else}
              <form method="POST" action="?/start">
                <input type="hidden" name="change" value="two-step" />
                <Button
                  type="submit"
                  variant="outline"
                  aria-label="Turn on two-step sign-in"
                >
                  Turn on
                </Button>
              </form>
            {/if}
          </div>
          {@render problem(details.twoStep ? "no-two-step" : "two-step")}
        </Card.Content>
      </Card.Root>
    {/if}

    {#if !data.managed && details.passkeys.length}
      <Card.Root>
        <Card.Header>
          <Card.Title>Passkeys</Card.Title>
        </Card.Header>
        <Card.Content class="grid gap-4">
          {#each details.passkeys as passkey (passkey.id)}
            <div class="flex items-center justify-between gap-4 text-sm">
              <div class="min-w-0">
                Added {time(passkey.added)}
                {#if passkey.used}
                  <span class="block text-muted-foreground">
                    Last used {time(passkey.used)}
                  </span>
                {/if}
              </div>
              <AlertDialog.Root>
                <AlertDialog.Trigger
                  class={buttonVariants({ variant: "outline" })}
                  aria-label={"Remove the passkey added " + time(passkey.added)}
                >
                  Remove
                </AlertDialog.Trigger>
                <AlertDialog.Content>
                  <AlertDialog.Header>
                    <AlertDialog.Title>Remove this passkey?</AlertDialog.Title>
                  </AlertDialog.Header>
                  <form method="POST" action="?/start">
                    <input type="hidden" name="change" value="passkey" />
                    <input type="hidden" name="passkeyId" value={passkey.id} />
                    <AlertDialog.Footer>
                      <AlertDialog.Cancel type="button">
                        Cancel
                      </AlertDialog.Cancel>
                      <Button type="submit" variant="destructive">
                        Remove
                      </Button>
                    </AlertDialog.Footer>
                  </form>
                </AlertDialog.Content>
              </AlertDialog.Root>
            </div>
          {/each}
          {@render problem("passkey")}
        </Card.Content>
      </Card.Root>
    {/if}

    {#if details.sessions.length}
      <Card.Root>
        <Card.Header>
          <Card.Title>Where you're signed in</Card.Title>
        </Card.Header>
        <Card.Content class="grid gap-4">
          {#each details.sessions as session (session.id)}
            <div class="flex items-center justify-between gap-4 text-sm">
              <div class="min-w-0">
                {session.device}
                {#if session.isCurrent}
                  <span class="text-muted-foreground">(this one)</span>
                {/if}
                <span class="block text-muted-foreground">
                  {[session.place, time(session.used)]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              {#if !session.isCurrent}
                <form method="POST" action="?/endSession">
                  <input type="hidden" name="sessionId" value={session.id} />
                  <Button
                    type="submit"
                    variant="outline"
                    aria-label={"Sign out " + session.device}
                  >
                    Sign out
                  </Button>
                </form>
              {/if}
            </div>
          {/each}
          {@render problem("session")}
        </Card.Content>
        {#if details.sessions.some(({ isCurrent }) => !isCurrent)}
          <Card.Footer>
            <form method="POST" action="?/endSession">
              <Button type="submit" variant="outline">
                Sign out everywhere else
              </Button>
            </form>
          </Card.Footer>
        {/if}
      </Card.Root>
    {/if}
  {:catch}
    <Alert.Root variant="destructive" role="alert">
      <Alert.Title>
        Couldn't load the rest of your account. Reload the page to try again.
      </Alert.Title>
    </Alert.Root>
  {/await}
</div>
