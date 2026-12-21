<script lang="ts">
  import { Button } from "$lib/components/ui/button/index.js";
  import { Input } from "$lib/components/ui/input/index.js";
  import { Label } from "$lib/components/ui/label/index.js";

  let { name = "", message = "" }: { name?: string; message?: string } =
    $props();
</script>

<form method="POST" action="/orgs" class="grid gap-3">
  <div class="grid gap-2">
    <Label for="organisation-name">Name</Label>
    <Input
      id="organisation-name"
      name="name"
      value={name}
      maxlength={100}
      required
    />
  </div>
  {#if message}<p role="alert" class="text-sm text-destructive">
      {message}
    </p>{/if}
  <Button type="submit" class="justify-self-start">Create organisation</Button>
</form>
