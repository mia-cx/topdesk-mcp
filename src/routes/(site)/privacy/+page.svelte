<script lang="ts">
  import PageMeta from "$lib/components/PageMeta.svelte";
</script>

<PageMeta
  title="Privacy · TOPdesk MCP"
  description="What TOPdesk MCP stores, what it doesn't, who processes it and how to delete it."
/>

<article
  class="max-w-2xl text-muted-foreground [&_h2]:mt-8 [&_h2]:font-semibold [&_h2]:text-foreground [&_li]:mt-1 [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5"
>
  <h1 class="text-3xl font-semibold tracking-tight text-foreground">Privacy</h1>
  <p>Last updated 2026-12-23.</p>
  <p>
    TOPdesk MCP is run by Mia Riezebos (<a
      href="https://mia.cx"
      class="underline underline-offset-4"
    >
      mia.cx
    </a>). It has no ads, analytics or tracking.
  </p>

  <h2>What's stored</h2>
  <ul>
    <li>
      Your account: your email address and name, and which organisations you
      belong to or are invited to. WorkOS stores these to handle sign-in. This
      service keeps a copy for up to a day after you last used it, so that pages
      open quickly.
    </li>
    <li>
      How you sign in: your password, two-step sign-in and passkeys, and the
      browsers you're signed in with, with their approximate location. WorkOS
      stores these. This service passes your changes on without keeping them,
      and only remembers for about a day which sessions you signed out, and
      whether you have two-step sign-in if an organisation of yours requires it.
    </li>
    <li>
      Your TOPdesk environments: their URL, how to sign in to them, OAuth client
      IDs or API login names, and the matching secrets. Secrets are encrypted
      before they're stored. Also the instructions your admins write for agents,
      the custom settings they add, with their names, descriptions and fixed
      values, what they hide from agents, and the names your TOPdesk has for its
      fields.
    </li>
    <li>
      Your TOPdesk sign-in, if you connect your TOPdesk account. The tokens are
      encrypted before they're stored.
    </li>
    <li>
      Your personal API token and its TOPdesk login name, if you add one. They
      are encrypted before they're stored, and used only for you. You can remove
      them on the dashboard.
    </li>
    <li>
      MCP clients you authorise: their name, the environment they use, and when
      you connected and last used them. You can revoke them on the dashboard.
    </li>
    <li>
      An audit log for your organisation's admins: who read or changed something
      in TOPdesk through MCP or changed settings on the dashboard, when, with
      which client, the record's number, the changed fields and the custom
      settings used. It never includes what a ticket says or what you searched
      for. Entries are deleted after 90 days, unless your organisation's admins
      chose another period, from 30 days to 2 years. With zero data retention
      there is no log, and turning it on deletes the existing one.
    </li>
    <li>
      A search index of your TOPdesk knowledge items, if an admin turns on
      semantic search. For each item it holds its ID, numbers that stand for
      what the text means, and a list of the words that occur in its title and
      text. It doesn't hold the title or text itself, or the order of the words,
      but the words can show what an item is about. It also counts how often
      each item was found per day, for 30 days, but not by whom. With zero data
      retention it doesn't count.
    </li>
  </ul>

  <h2>What isn't stored</h2>
  <p>
    Requests from your MCP client go to your TOPdesk environment and the answers
    go back to your client. Answers stay in memory for up to 30 seconds, so the
    same TOPdesk account doesn't have to ask TOPdesk twice, and are never
    written to storage. Credentials you send in request headers are used for
    that request only.
  </p>

  <h2>Cookies</h2>
  <p>
    Only the cookies needed to keep you signed in, and to finish a sign-in or a
    change to how you sign in.
  </p>

  <h2>Who processes data</h2>
  <ul>
    <li>
      Cloudflare runs the service and stores the data. With semantic search on,
      the text of knowledge items and what you search for go through
      Cloudflare's Workers AI to be turned into numbers. Neither the text nor
      your search is kept.
    </li>
    <li>WorkOS handles sign-in, organisations and invites.</li>
    <li>
      Sentry receives reports when something breaks, and how long requests take,
      in the EU. They name the page or kind of request, the MCP client, how the
      environment is set up, and your organisation's and environment's IDs,
      never what a ticket says, what you searched for or who you are. An
      organisation with zero data retention isn't in them.
    </li>
  </ul>

  <h2>Deleting data</h2>
  <p>
    Deleting an environment deletes its credentials, custom settings, redactions
    and instructions, and its members' TOPdesk sign-ins and API tokens. Turning
    off semantic search deletes its index, and so does deleting the environment
    or the sign-in method it reads with. Removing a member deletes theirs.
    Deleting an organisation deletes everything stored for it.
  </p>

  <h2>Contact</h2>
  <p>
    To delete your account or ask about your data, email
    <a href="mailto:legal@mia.cx" class="underline underline-offset-4">
      legal@mia.cx
    </a>.
  </p>
</article>
