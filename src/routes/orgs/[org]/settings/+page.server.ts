import { error, fail, redirect } from "@sveltejs/kit";
import { adminMembership, audit, formActor } from "$lib/server/dashboard";
import { orgStore } from "../../../../worker-connections.js";
import { deleteOrganization, renameOrganization } from "../../../../workos.js";
import type { Actions, PageServerLoad } from "./$types";

const maxNameLength = 100;

export const load: PageServerLoad = async ({ parent }) => {
  const { isAdmin } = await parent();
  if (!isAdmin) error(403, "Only organisation admins can do that.");
};

export const actions = {
  rename: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
    await adminMembership(env, user, orgId);
    const name = field("name");
    if (!name || name.length > maxNameLength)
      return fail(400, {
        message: `Enter a name of up to ${maxNameLength} characters.`,
      });
    await renameOrganization(env, orgId, name);
    await audit(env, orgId, user, "Renamed the organisation", { target: name });
    redirect(303, "/orgs/" + orgId + "/settings");
  },
  delete: async (event) => {
    const { env, user, orgId } = await formActor(event);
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
