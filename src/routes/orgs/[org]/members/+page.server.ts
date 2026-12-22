import { error, fail, redirect } from "@sveltejs/kit";
import {
  adminMembership,
  audit,
  formActor,
  signedIn,
  type Membership,
} from "$lib/server/dashboard";
import { orgStore } from "../../../../worker-connections.js";
import {
  deleteMembership,
  getUser,
  listInvitations,
  listOrgMemberships,
  revokeInvitation,
  roles,
  sendInvitation,
  updateMembershipRole,
} from "../../../../workos.js";
import type { Actions, PageServerLoad } from "./$types";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const load: PageServerLoad = async (event) => {
  const { isAdmin } = await event.parent();
  const { env, user } = await signedIn(event);
  const orgId = event.params.org;
  const [memberships, invitations]: [
    Membership[],
    { id: string; email: string }[],
  ] = await Promise.all([
    listOrgMemberships(env, orgId),
    isAdmin ? listInvitations(env, orgId) : [],
  ]);
  const members = await Promise.all(
    memberships.map(async ({ id, user_id, role }) => ({
      id,
      role,
      email: await emailOf(env, user_id),
      isYou: user_id === user,
    })),
  );
  return {
    members: members.sort((a, b) => a.email.localeCompare(b.email)),
    invitations: invitations.map(({ id, email }) => ({ id, email })),
  };
};

const emailOf = async (env: Record<string, any>, userId: string) =>
  ((await getUser(env, userId))?.email as string | undefined) ?? userId;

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

const back = (orgId: string): never =>
  redirect(303, "/orgs/" + orgId + "/members");

export const actions = {
  invite: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
    await adminMembership(env, user, orgId);
    const email = field("email").toLowerCase();
    const role = field("role");
    if (email.length > 254 || !emailPattern.test(email))
      return fail(400, { message: "Enter a valid email address." });
    if (!roles.includes(role)) return fail(400, { message: "Choose a role." });
    await sendInvitation(env, orgId, email, user, role);
    await audit(env, orgId, user, "Invited a member", {
      target: email,
      detail: role,
    });
    return { invited: email };
  },
  revoke: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
    await adminMembership(env, user, orgId);
    const invitations: { id: string; email: string }[] = await listInvitations(
      env,
      orgId,
    );
    const invitation = invitations.find(({ id }) => id === field("inviteId"));
    if (!invitation)
      return fail(404, { message: "This invite is no longer pending." });
    await revokeInvitation(env, invitation.id);
    await audit(env, orgId, user, "Revoked an invite", {
      target: invitation.email,
    });
    back(orgId);
  },
  role: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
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
    await audit(env, orgId, user, "Changed a member's role", {
      target: await emailOf(env, target.user_id),
      detail: role,
    });
    back(orgId);
  },
  remove: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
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
    await store.removeMember(target.user_id, true);
    await audit(env, orgId, user, "Removed a member", {
      target: await emailOf(env, target.user_id),
    });
    if (target.user_id === user) redirect(303, "/orgs");
    back(orgId);
  },
} satisfies Actions;
