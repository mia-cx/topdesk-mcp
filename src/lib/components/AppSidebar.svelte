<script lang="ts">
  import {
    Building2,
    ChevronsUpDown,
    Database,
    LogOut,
    Plug,
    Plus,
    ScrollText,
    Settings,
    UserRound,
    Users,
  } from "@lucide/svelte";
  import { afterNavigate } from "$app/navigation";
  import { navigating, page } from "$app/state";
  import * as Dialog from "$lib/components/ui/dialog/index.js";
  import * as DropdownMenu from "$lib/components/ui/dropdown-menu/index.js";
  import * as Sidebar from "$lib/components/ui/sidebar/index.js";
  import NewOrganisationForm from "./NewOrganisationForm.svelte";

  type Organisation = { id: string; name: string; role: string };
  let {
    email,
    organisations,
  }: { email: string; organisations: Organisation[] } = $props();

  // Someone with one organisation keeps its menu on their account page.
  let current = $derived(
    organisations.find(({ id }) => id === page.params.org) ??
      (organisations.length === 1 ? organisations[0] : undefined),
  );
  let creating = $state(false);
  // The phone drawer is a modal: close it once a link has taken the user somewhere.
  const sidebar = Sidebar.useSidebar();
  afterNavigate(() => sidebar.setOpenMobile(false));
  let nav = $derived(
    current
      ? [
          {
            href: "/orgs/" + current.id,
            label: "Environments",
            icon: Database,
          },
          {
            href: "/orgs/" + current.id + "/clients",
            label: "MCP clients",
            icon: Plug,
          },
          {
            href: "/orgs/" + current.id + "/members",
            label: "Members",
            icon: Users,
          },
          ...(current.role === "admin"
            ? [
                {
                  href: "/orgs/" + current.id + "/log",
                  label: "Audit log",
                  icon: ScrollText,
                },
                {
                  href: "/orgs/" + current.id + "/settings",
                  label: "Settings",
                  icon: Settings,
                },
              ]
            : []),
        ]
      : [],
  );
  // The page that was clicked counts at once, while it's still loading.
  let path = $derived((navigating.to?.url ?? page.url).pathname);
  const isActive = (href: string) =>
    href.split("/").length === 3
      ? path === href || path.startsWith(href + "/environments")
      : path.startsWith(href);
</script>

<Sidebar.Root>
  <Sidebar.Header>
    <Sidebar.Menu>
      <Sidebar.MenuItem>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <Sidebar.MenuButton size="lg" {...props}>
                <div
                  class="flex size-8 shrink-0 items-center justify-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground"
                >
                  <Building2 class="size-4" />
                </div>
                <div class="grid flex-1 text-left leading-tight">
                  <span class="truncate font-medium">
                    {current?.name ?? "TOPdesk MCP"}
                  </span>
                  <span class="truncate text-xs text-muted-foreground">
                    {current
                      ? current.role === "admin"
                        ? "Admin"
                        : "Member"
                      : "Choose an organisation"}
                  </span>
                </div>
                <ChevronsUpDown class="ml-auto" />
              </Sidebar.MenuButton>
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content
            class="w-(--bits-dropdown-menu-anchor-width) min-w-56"
            align="start"
          >
            <DropdownMenu.Label>Organisations</DropdownMenu.Label>
            {#each organisations as organisation (organisation.id)}
              <DropdownMenu.Item>
                {#snippet child({ props })}
                  <a href={"/orgs/" + organisation.id} {...props}>
                    {organisation.name}
                  </a>
                {/snippet}
              </DropdownMenu.Item>
            {/each}
            <DropdownMenu.Separator />
            <DropdownMenu.Item onSelect={() => (creating = true)}>
              <Plus /> New organisation
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </Sidebar.MenuItem>
    </Sidebar.Menu>
  </Sidebar.Header>
  <Sidebar.Content>
    <Sidebar.Group>
      <Sidebar.Menu>
        {#each nav as item (item.href)}
          <Sidebar.MenuItem>
            <Sidebar.MenuButton isActive={isActive(item.href)}>
              {#snippet child({ props })}
                <a href={item.href} {...props}>
                  <item.icon />
                  <span>{item.label}</span>
                </a>
              {/snippet}
            </Sidebar.MenuButton>
          </Sidebar.MenuItem>
        {/each}
      </Sidebar.Menu>
    </Sidebar.Group>
  </Sidebar.Content>
  <Sidebar.Footer>
    <Sidebar.Menu>
      <Sidebar.MenuItem>
        <Sidebar.MenuButton isActive={isActive("/orgs/account")}>
          {#snippet child({ props })}
            <a href="/orgs/account" aria-label={"Account: " + email} {...props}>
              <UserRound />
              <span>{email}</span>
            </a>
          {/snippet}
        </Sidebar.MenuButton>
      </Sidebar.MenuItem>
      <Sidebar.MenuItem>
        <form action="/auth/logout" method="POST" data-sveltekit-reload>
          <Sidebar.MenuButton>
            {#snippet child({ props })}
              <button {...props} type="submit">
                <LogOut />
                <span>Sign out</span>
              </button>
            {/snippet}
          </Sidebar.MenuButton>
        </form>
      </Sidebar.MenuItem>
    </Sidebar.Menu>
  </Sidebar.Footer>
</Sidebar.Root>

<Dialog.Root bind:open={creating}>
  <Dialog.Content class="sm:max-w-md">
    <Dialog.Header>
      <Dialog.Title>New organisation</Dialog.Title>
      <Dialog.Description>You'll be its admin.</Dialog.Description>
    </Dialog.Header>
    <NewOrganisationForm />
  </Dialog.Content>
</Dialog.Root>
