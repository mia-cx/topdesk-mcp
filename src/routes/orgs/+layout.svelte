<script lang="ts">
  import AppSidebar from "$lib/components/AppSidebar.svelte";
  import * as Sidebar from "$lib/components/ui/sidebar/index.js";
  import type { LayoutProps } from "./$types";

  let { data, children }: LayoutProps = $props();
</script>

{#if data.email}
  <Sidebar.Provider open={data.sidebarOpen}>
    <AppSidebar email={data.email} organisations={data.organisations} />
    <Sidebar.Inset class="min-w-0">
      {@render children()}
    </Sidebar.Inset>
  </Sidebar.Provider>
{:else}
  <main class="flex min-h-svh items-center justify-center p-4">
    {@render children()}
  </main>
{/if}
