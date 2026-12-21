import { fail, redirect } from "@sveltejs/kit";
import { actor, dashboardEnv, type Membership } from "$lib/server/dashboard";
import {
  createMembership,
  createOrganization,
  deleteOrganization,
  listUserMemberships,
  orgId,
  userSession,
} from "../../workos.js";
import type { Actions, PageServerLoad } from "./$types";

const maxNameLength = 100;

export const load: PageServerLoad = async (event) => {
  const env = dashboardEnv(event);
  const session = env && (await userSession(event.request, env));
  if (!env || !session)
    return { ready: Boolean(env), signedIn: false, organisations: [] };
  const memberships: Membership[] = await listUserMemberships(
    env,
    session.user,
  );
  const organisations = memberships
    .map(({ organization_id, organization_name, role }) => ({
      id: organization_id,
      name: organization_name,
      role,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { ready: true, signedIn: true, organisations };
};

export const actions = {
  default: async (event) => {
    const { env, user } = await actor(event);
    const value = (await event.request.formData()).get("name");
    const name = typeof value === "string" ? value.trim() : "";
    if (!name || name.length > maxNameLength)
      return fail(400, {
        name,
        message: `Enter a name of up to ${maxNameLength} characters.`,
      });
    const organisation = await createOrganization(env, name);
    if (!orgId.test(organisation?.id ?? ""))
      throw new Error("Invalid WorkOS organization ID");
    try {
      await createMembership(env, organisation.id, user, "admin");
    } catch (cause) {
      await deleteOrganization(env, organisation.id);
      throw cause;
    }
    redirect(303, "/orgs/" + organisation.id);
  },
} satisfies Actions;
