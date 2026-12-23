<script lang="ts">
  import CopyField from "$lib/components/CopyField.svelte";
  import PageHeader from "$lib/components/PageHeader.svelte";
  import { Button } from "$lib/components/ui/button/index.js";
  import * as Card from "$lib/components/ui/card/index.js";
  import { Input } from "$lib/components/ui/input/index.js";
  import { Label } from "$lib/components/ui/label/index.js";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  const titles = {
    email: "Change email",
    password: "Set a password",
    "two-step": "Turn on two-step sign-in",
    "no-two-step": "Turn off two-step sign-in",
    passkey: "Remove passkey",
  };
  // The secret for an authenticator app, only right after it was made.
  let secret = $derived((form && "app" in form && form.app) || null);
</script>

{#snippet which()}
  <input type="hidden" name="id" value={data.id} />
{/snippet}

{#snippet problem()}
  {#if form && "message" in form}
    <p role="alert" class="text-sm text-destructive">{form.message}</p>
  {/if}
{/snippet}

{#snippet codeField(label: string)}
  <div class="grid gap-2">
    <Label for="code">{label}</Label>
    <Input
      id="code"
      name="code"
      inputmode="numeric"
      autocomplete="one-time-code"
      maxlength={12}
      class="max-w-40"
      autofocus
      required
    />
  </div>
{/snippet}

{#snippet buttons(submit: string)}
  <div class="flex gap-2">
    <Button type="submit">{submit}</Button>
    <Button href="/orgs/account" variant="outline">Cancel</Button>
  </div>
{/snippet}

<PageHeader title={titles[data.change]} />

<div class="grid max-w-xl grid-cols-1 gap-4 p-4 sm:p-6">
  <Card.Root>
    {#if data.step === "code"}
      <Card.Header>
        <Card.Title>Confirm it's you</Card.Title>
        <Card.Description class="break-words">
          Enter the code sent to {data.email}.
        </Card.Description>
      </Card.Header>
      <Card.Content>
        <form method="POST" action="?/code" class="grid gap-4">
          {@render which()}
          {@render codeField("Code")}
          {@render problem()}
          {@render buttons("Continue")}
        </form>
      </Card.Content>
      <Card.Footer>
        <form method="POST" action="?/resend">
          {@render which()}
          <Button type="submit" variant="ghost" size="sm">
            Send a new code
          </Button>
        </form>
      </Card.Footer>
    {:else if data.step === "newEmail"}
      <Card.Header>
        <Card.Title>New email address</Card.Title>
      </Card.Header>
      <Card.Content>
        <form method="POST" action="?/newEmail" class="grid gap-4">
          {@render which()}
          <div class="grid gap-2">
            <Label for="email">Email</Label>
            <Input
              id="email"
              name="email"
              type="email"
              value={form && "email" in form ? form.email : ""}
              autocomplete="email"
              maxlength={254}
              autofocus
              required
            />
          </div>
          {@render problem()}
          {@render buttons("Send code")}
        </form>
      </Card.Content>
    {:else if data.step === "newCode"}
      <Card.Header>
        <Card.Title>Confirm your new address</Card.Title>
        <Card.Description class="break-words">
          Enter the code sent to {data.newEmail}.
        </Card.Description>
      </Card.Header>
      <Card.Content>
        <form method="POST" action="?/newCode" class="grid gap-4">
          {@render which()}
          {@render codeField("Code")}
          {@render problem()}
          {@render buttons("Change email")}
        </form>
      </Card.Content>
      <Card.Footer>
        <form method="POST" action="?/newEmail">
          {@render which()}
          <input type="hidden" name="email" value={data.newEmail} />
          <Button type="submit" variant="ghost" size="sm">
            Send a new code
          </Button>
        </form>
      </Card.Footer>
    {:else if data.step === "password"}
      <Card.Header>
        <Card.Title>New password</Card.Title>
      </Card.Header>
      <Card.Content>
        <form method="POST" action="?/password" class="grid gap-4">
          {@render which()}
          <input
            type="text"
            autocomplete="username"
            value={data.email}
            readonly
            hidden
          />
          <div class="grid gap-2">
            <Label for="password">Password</Label>
            <Input
              id="password"
              name="password"
              type="password"
              autocomplete="new-password"
              autofocus
              required
            />
          </div>
          {@render problem()}
          {@render buttons("Save password")}
        </form>
      </Card.Content>
    {:else}
      <Card.Header>
        <Card.Title>Authenticator app</Card.Title>
        {#if secret}
          <Card.Description>
            Scan this with your app, or enter the key yourself.
          </Card.Description>
        {/if}
      </Card.Header>
      <Card.Content class="grid gap-4">
        {#if secret}
          <img
            src={secret.qrCode}
            alt="QR code for your authenticator app"
            class="size-48 rounded-lg border bg-white p-2"
          />
          <div><CopyField value={secret.key} label="key" /></div>
        {/if}
        <form method="POST" action="?/twoStep" class="grid gap-4">
          {@render which()}
          {@render codeField("Code from the app")}
          {@render problem()}
          {@render buttons("Turn on")}
        </form>
      </Card.Content>
      {#if !secret}
        <Card.Footer>
          <form method="POST" action="?/enrol">
            {@render which()}
            <Button type="submit" variant="ghost" size="sm">
              Show a new QR code
            </Button>
          </form>
        </Card.Footer>
      {/if}
    {/if}
  </Card.Root>
</div>
