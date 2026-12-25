import { waitUntil } from "cloudflare:workers";
import {
  account,
  directory,
  membership,
  signedIn,
} from "$lib/server/dashboard";
import { forget } from "../../../workos-copy.js";
import type { LayoutServerLoad } from "./$types";

/** The organisation every page under it works on; 404 for non-members. */
export const load: LayoutServerLoad = async (event) => {
  const { org } = event.params;
  const { env, user } = await signedIn(event);
  const { memberships } = await account(event);
  let member = memberships.find(
    ({ organization_id }) => organization_id === org,
  );
  if (!member) {
    // They may have joined since the copy was made.
    member = await membership(env, user, org);
    await forget(env, user);
  }
  // Has the copy ready for the pages that show people. If this fails, those ask again and show the error.
  waitUntil(directory(event).catch(() => {}));
  return {
    organisation: { id: org, name: member.organization_name },
    isAdmin: member.role === "admin",
    zeroRetention: event.locals.zeroRetention ?? false,
  };
};
