import { membership, signedIn } from "$lib/server/dashboard";
import type { LayoutServerLoad } from "./$types";

/** The organisation every page under it works on; 404 for non-members. */
export const load: LayoutServerLoad = async (event) => {
  const { env, user } = await signedIn(event);
  const member = await membership(env, user, event.params.org);
  return {
    organisation: { id: event.params.org, name: member.organization_name },
    isAdmin: member.role === "admin",
    zeroRetention: event.locals.zeroRetention ?? false,
  };
};
