import { fail, redirect } from "@sveltejs/kit";
import { actor } from "$lib/server/dashboard";
import {
  createMembership,
  createOrganization,
  deleteOrganization,
  orgId,
} from "../../workos.js";
import { forget } from "../../workos-copy.js";
import type { Actions, PageServerLoad } from "./$types";

const maxNameLength = 100;

/** Signed-in users land in their first organisation, unless a failed create needs its error shown here. */
export const load: PageServerLoad = async ({ parent, request }) => {
  const { organisations } = await parent();
  if (organisations.length && request.method === "GET")
    redirect(303, "/orgs/" + organisations[0].id);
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
    await forget(env, user);
    redirect(303, "/orgs/" + organisation.id);
  },
} satisfies Actions;
