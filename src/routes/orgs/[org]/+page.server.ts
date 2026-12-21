import { error, fail, redirect } from "@sveltejs/kit";
import {
  actor,
  adminMembership,
  membership,
  signedIn,
  type Membership,
} from "$lib/server/dashboard";
import {
  startTopdeskConnect,
  topdeskConnectCookieName,
} from "../../../oauth.js";
import { environmentId, orgStore } from "../../../worker-connections.js";
import {
  deleteMembership,
  deleteOrganization,
  getUser,
  listInvitations,
  listOrgMemberships,
  renameOrganization,
  revokeInvitation,
  roles,
  sendInvitation,
  updateMembershipRole,
} from "../../../workos.js";
import type { Actions, PageServerLoad, RequestEvent } from "./$types";

type Environment = { envId: string; url: string; mode: string; id: string };

const maxNameLength = 100;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const load: PageServerLoad = async (event) => {
  const { env, user } = await signedIn(event);
  const orgId = event.params.org;
  const member = await membership(env, user, orgId);
  const isAdmin = member.role === "admin";
  const store = orgStore(env, orgId);
  const [environments, connected, memberships, invitations]: [
    Environment[],
    string[],
    Membership[],
    { id: string; email: string }[],
  ] = await Promise.all([
    store.listEnvironments(),
    store.connectedEnvironments(user),
    listOrgMemberships(env, orgId),
    isAdmin ? listInvitations(env, orgId) : [],
  ]);
  const members = await Promise.all(
    memberships.map(async ({ id, user_id, role }) => ({
      id,
      role,
      email:
        ((await getUser(env, user_id))?.email as string | undefined) ?? user_id,
      isYou: user_id === user,
    })),
  );
  const flash = event.url.searchParams;
  return {
    organisation: { id: orgId, name: member.organization_name },
    isAdmin,
    environments: environments
      .map((item) => ({ ...item, connected: connected.includes(item.envId) }))
      .sort((a, b) => a.url.localeCompare(b.url)),
    members: members.sort((a, b) => a.email.localeCompare(b.email)),
    invitations: invitations.map(({ id, email }) => ({ id, email })),
    connectedUrl:
      environments.find((item) => item.envId === flash.get("connected"))?.url ??
      null,
    topdeskStatus: flash.get("topdesk"),
    confirmDelete: isAdmin && flash.has("delete"),
  };
};

async function context(event: RequestEvent) {
  const { env, user } = await actor(event);
  const form = await event.request.formData();
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  return { env, user, orgId: event.params.org, field };
}

/** Finds a member of this organisation by membership ID; the last admin can't be removed or demoted. */
async function otherMember(
  env: Record<string, any>,
  orgId: string,
  membershipId: string,
) {
  const memberships: Membership[] = await listOrgMemberships(env, orgId);
  const target = memberships.find(({ id }) => id === membershipId);
  if (!target) error(404, "This person is no longer a member.");
  const lastAdmin =
    target.role === "admin" &&
    memberships.filter(({ role }) => role === "admin").length === 1;
  return { target, lastAdmin };
}

const back = (orgId: string): never => redirect(303, "/orgs/" + orgId);

export const actions = {
  connect: async (event) => {
    const { env, user, orgId, field } = await context(event);
    await membership(env, user, orgId);
    const envId = field("envId");
    const started =
      environmentId.test(envId) &&
      (await startTopdeskConnect(env, user, orgId, envId, event.url.origin));
    if (!started)
      return fail(404, { message: "This environment no longer exists." });
    event.cookies.set(topdeskConnectCookieName, started.cookieValue, {
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "lax",
      maxAge: 600,
    });
    redirect(303, started.location);
  },
  disconnect: async (event) => {
    const { env, user, orgId, field } = await context(event);
    await membership(env, user, orgId);
    await orgStore(env, orgId).deleteUserToken(field("envId"), user);
    back(orgId);
  },
  invite: async (event) => {
    const { env, user, orgId, field } = await context(event);
    await adminMembership(env, user, orgId);
    const email = field("email").toLowerCase();
    const role = field("role");
    if (email.length > 254 || !emailPattern.test(email))
      return fail(400, { message: "Enter a valid email address." });
    if (!roles.includes(role)) return fail(400, { message: "Choose a role." });
    await sendInvitation(env, orgId, email, user, role);
    return { invited: email };
  },
  revoke: async (event) => {
    const { env, user, orgId, field } = await context(event);
    await adminMembership(env, user, orgId);
    const invitations: { id: string }[] = await listInvitations(env, orgId);
    const invitation = invitations.find(({ id }) => id === field("inviteId"));
    if (!invitation)
      return fail(404, { message: "This invite is no longer pending." });
    await revokeInvitation(env, invitation.id);
    back(orgId);
  },
  role: async (event) => {
    const { env, user, orgId, field } = await context(event);
    await adminMembership(env, user, orgId);
    const role = field("role");
    if (!roles.includes(role)) return fail(400, { message: "Choose a role." });
    const { target, lastAdmin } = await otherMember(
      env,
      orgId,
      field("membershipId"),
    );
    if (lastAdmin && role !== "admin")
      return fail(409, {
        message: "An organisation needs at least one admin.",
      });
    await updateMembershipRole(env, target.id, role);
    back(orgId);
  },
  remove: async (event) => {
    const { env, user, orgId, field } = await context(event);
    await adminMembership(env, user, orgId);
    const { target, lastAdmin } = await otherMember(
      env,
      orgId,
      field("membershipId"),
    );
    if (lastAdmin)
      return fail(409, {
        message: "An organisation needs at least one admin.",
      });
    // Revoke on both sides of the WorkOS call: before, so a failed call leaves no access;
    // after, so a grant approved while WorkOS still listed the member is revoked too.
    const store = orgStore(env, orgId);
    await store.removeMember(target.user_id);
    await deleteMembership(env, target.id);
    await store.removeMember(target.user_id);
    if (target.user_id === user) redirect(303, "/orgs");
    back(orgId);
  },
  rename: async (event) => {
    const { env, user, orgId, field } = await context(event);
    await adminMembership(env, user, orgId);
    const name = field("name");
    if (!name || name.length > maxNameLength)
      return fail(400, {
        message: `Enter a name of up to ${maxNameLength} characters.`,
      });
    await renameOrganization(env, orgId, name);
    back(orgId);
  },
  delete: async (event) => {
    const { env, user, orgId } = await context(event);
    await adminMembership(env, user, orgId);
    // Close storage so nothing can be saved or used, delete in WorkOS, then erase.
    // If WorkOS refuses, reopen: the organisation keeps its environments.
    const store = orgStore(env, orgId);
    await store.close();
    try {
      await deleteOrganization(env, orgId);
    } catch (cause) {
      await store.reopen();
      throw cause;
    }
    await store.removeAll();
    redirect(303, "/orgs");
  },
} satisfies Actions;
