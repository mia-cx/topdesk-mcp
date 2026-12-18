import { error, fail, isRedirect, redirect } from "@sveltejs/kit";
import { startTopdeskConnect, topdeskConnectCookieName } from "../../oauth.js";
import {
  adminSession,
  authReady,
  createMembership,
  createOrganization,
  deleteMembership,
  deleteOrganization,
  getUser,
  isAdmin,
  listInvitations,
  listOrgMemberships,
  listUserMemberships,
  orgId,
  revokeInvitation,
  sendInvitation,
} from "../../workos.js";
import {
  orgStore,
  storageReady,
  tenantName,
} from "../../worker-connections.js";
import type { Actions, PageServerLoad, RequestEvent } from "./$types";

type Environment = {
  key: string;
  url: string;
  id: string;
  ownerUserId: string;
  isOwner: boolean;
  canManage: boolean;
  connected: boolean;
};
type FormError = { message: string; fields?: { url: string; id: string } };

const connectCookieOptions = {
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "lax" as const,
  maxAge: 600,
};

function ready(event: RequestEvent) {
  const env = event.platform?.env ?? {};
  return authReady(env, event.url.origin) && storageReady(env) ? env : null;
}

async function authenticated(event: RequestEvent) {
  if (event.request.headers.get("Origin") !== event.url.origin)
    error(403, "Submit the form from this site.");
  const env = ready(event);
  if (!env) error(503, "Admin setup unavailable");
  const session = await adminSession(event.request, env);
  if (!session) error(401, "Sign in before changing environments.");
  return {
    env,
    user: session.user as string,
  };
}

async function environmentsFor(env: Record<string, unknown>, user: string) {
  const memberships = await listUserMemberships(env, user);
  const keys = new Set(
    memberships.map((membership) => membership.organization_id as string),
  );
  const userIsAdmin = isAdmin(env, user);
  const environments = await Promise.all(
    [...keys]
      .filter((key) => orgId.test(key))
      .map(async (key) => {
        const store = orgStore(env, key);
        const [org, connected] = await Promise.all([
          store.getOrg(),
          store.hasUserToken(user),
        ]);
        return org
          ? ({
              key: org.orgId,
              url: org.url,
              id: org.id,
              ownerUserId: org.ownerUserId,
              isOwner: org.ownerUserId === user,
              canManage: org.ownerUserId === user || userIsAdmin,
              connected: Boolean(connected),
            } as Environment)
          : null;
      }),
  );
  return environments
    .filter((org) => org !== null)
    .sort((a, b) => a.url.localeCompare(b.url));
}

export const load: PageServerLoad = async (event) => {
  const env = ready(event);
  const session = env && (await adminSession(event.request, env));
  const environments =
    env && session ? await environmentsFor(env, session.user) : [];
  const view =
    (["add", "edit", "delete", "members"] as const).find((name) =>
      event.url.searchParams.has(name),
    ) ?? null;
  const selected =
    view &&
    environments.find(
      (record) =>
        record.key === event.url.searchParams.get(view) &&
        (view !== "delete" || record.isOwner) &&
        (view !== "edit" || record.canManage),
    );
  const membershipOrg = env && view === "members" && selected ? selected : null;
  const [memberships, pendingInvitations] = membershipOrg
    ? await Promise.all([
        listOrgMemberships(env, membershipOrg.key),
        listInvitations(env, membershipOrg.key),
      ])
    : [[], []];
  const members = await Promise.all(
    memberships.map(async ({ id, user_id }) => ({
      id: id as string,
      userId: user_id as string,
      email: (await getUser(env, user_id))?.email as string | undefined,
      isOwner: membershipOrg?.ownerUserId === user_id,
    })),
  );
  const invitations = pendingInvitations.map(({ id, email }) => ({
    id: id as string,
    email: email as string,
  }));
  const connectedParam = event.url.searchParams.get("connected");
  const connectedEnv = connectedParam
    ? (environments.find((item) => item.key === connectedParam)?.url ?? null)
    : null;
  const topdeskStatus = event.url.searchParams.get("topdesk");
  return {
    ready: Boolean(env),
    signedIn: Boolean(session),
    canCreate: Boolean(env && session && isAdmin(env, session.user)),
    environments,
    origin: event.url.origin,
    view,
    selected,
    members,
    invitations,
    connectedEnv,
    topdeskStatus,
  };
};

async function manage(
  event: RequestEvent,
  env: Record<string, unknown>,
  user: string,
  selected: Environment | undefined,
  intent: FormDataEntryValue,
  form: FormData,
) {
  if (!selected)
    return fail<FormError>(404, {
      message: "This environment no longer exists.",
    });
  const { key } = selected;
  if (intent === "connect-topdesk") {
    const started = await startTopdeskConnect(env, user, key, event.url.origin);
    if (!started)
      return fail<FormError>(404, {
        message: "This environment no longer exists.",
      });
    event.cookies.set(
      topdeskConnectCookieName,
      started.cookieValue,
      connectCookieOptions,
    );
    redirect(303, started.location);
  }
  if (intent === "disconnect-topdesk") {
    await orgStore(env, key).deleteUserToken(user);
    redirect(303, "/admin");
  }
  if (!selected.isOwner)
    return fail<FormError>(403, { message: "Only the owner can do that." });
  switch (intent) {
    case "delete": {
      await orgStore(env, key).removeOrg();
      await deleteOrganization(env, key);
      redirect(303, "/admin");
    }
    case "invite": {
      const value = form.get("email");
      const email = typeof value === "string" ? value.trim().toLowerCase() : "";
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return fail<FormError>(400, {
          message: "Enter a valid email address.",
        });
      const invitation = await sendInvitation(env, key, email, user);
      return {
        invited: email,
        inviteUrl: invitation.accept_invitation_url as string,
      };
    }
    case "revoke-invite": {
      const invitation = (await listInvitations(env, key)).find(
        ({ id }) => id === form.get("inviteId"),
      );
      if (!invitation)
        return fail<FormError>(404, {
          message: "This invite is no longer pending.",
        });
      await revokeInvitation(env, invitation.id);
      break;
    }
    case "remove-member": {
      const member = (await listOrgMemberships(env, key)).find(
        ({ id }) => id === form.get("membershipId"),
      );
      if (!member)
        return fail<FormError>(404, {
          message: "This user is no longer a member.",
        });
      if (member.user_id === selected.ownerUserId)
        return fail<FormError>(403, { message: "You can't remove the owner." });
      await deleteMembership(env, member.id);
      await orgStore(env, key).deleteUserToken(member.user_id);
      break;
    }
    default:
      return fail<FormError>(400, { message: "Unknown action." });
  }
  redirect(303, "/admin?members=" + key);
}

export const actions = {
  default: async (event) => {
    const { env, user } = await authenticated(event);
    const form = await event.request.formData();
    const key = form.get("key");
    const intent = form.get("intent");
    try {
      const environments = await environmentsFor(env, user);
      const selected = environments.find((record) => record.key === key);
      if (intent !== null)
        return await manage(event, env, user, selected, intent, form);
      if (key && !selected)
        return fail<FormError>(404, {
          message: "This environment no longer exists.",
        });
      if (selected && !selected.canManage)
        return fail<FormError>(403, {
          message: "Only environment admins can configure OAuth.",
        });
      if (!selected && !isAdmin(env, user))
        return fail<FormError>(403, {
          message: "You don't have permission to add environments.",
        });
      return await save(env, user, form, environments, selected);
    } catch (cause) {
      if (isRedirect(cause)) throw cause;
      return fail<FormError>(502, {
        message: "Couldn't update this environment. Try again.",
      });
    }
  },
} satisfies Actions;

async function save(
  env: Record<string, unknown>,
  user: string,
  form: FormData,
  environments: Environment[],
  selected: Environment | undefined,
) {
  const urlValue = form.get("url");
  const id = form.get("id");
  const secret = form.get("secret");
  const fields = {
    url: typeof urlValue === "string" ? urlValue : "",
    id: typeof id === "string" ? id : "",
  };
  const url = URL.parse(fields.url);
  const name = url && tenantName(url.hostname.slice(0, -".topdesk.net".length));
  if (!name || url.href !== "https://" + name + ".topdesk.net/") {
    return fail<FormError>(400, {
      message: "Enter a TOPdesk SaaS URL like https://example.topdesk.net.",
      fields,
    });
  }
  if (
    !fields.id.trim() ||
    typeof secret !== "string" ||
    !secret.trim() ||
    fields.id.length > 1024 ||
    secret.length > 1024
  ) {
    return fail<FormError>(400, {
      message: "Enter both OAuth credentials (up to 1,024 characters each).",
      fields,
    });
  }
  if (
    url.origin !== selected?.url &&
    environments.some((org) => org.url === url.origin)
  )
    return fail<FormError>(409, {
      message: "That TOPdesk environment is already on your list.",
      fields,
    });
  const config = { url: url.origin, id: fields.id, secret };
  let token: string;
  if (selected) {
    const result = await orgStore(env, selected.key).saveOrg(
      selected.key,
      selected.ownerUserId,
      config,
      true,
    );
    if (result.error === "missing")
      return fail<FormError>(404, {
        message: "This environment no longer exists.",
        fields,
      });
    token = result.token;
  } else {
    const org = await createOrganization(env, url.hostname);
    if (typeof org?.id !== "string" || !orgId.test(org.id))
      throw new Error("Invalid WorkOS organization ID");
    try {
      await createMembership(env, org.id, user);
      ({ token } = await orgStore(env, org.id).saveOrg(org.id, user, config));
    } catch (cause) {
      await deleteOrganization(env, org.id);
      throw cause;
    }
  }
  return {
    token,
    environment: url.origin,
    fields: undefined,
  };
}
