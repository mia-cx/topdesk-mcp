import { redirect } from "@sveltejs/kit";
import { SIDEBAR_COOKIE_NAME } from "$lib/components/ui/sidebar/constants";
import { dashboardEnv, type Membership } from "$lib/server/dashboard";
import { getUser, listUserMemberships, userSession } from "../../workos.js";
import type { LayoutServerLoad } from "./$types";

/** The signed-in user, their organisations and whether the sidebar was left open. Everyone else signs in first. */
export const load: LayoutServerLoad = async (event) => {
  const env = dashboardEnv(event);
  const session = env && (await userSession(event.request, env));
  const sidebarOpen = event.cookies.get(SIDEBAR_COOKIE_NAME) !== "false";
  if (!env) return { email: null, organisations: [], sidebarOpen };
  if (!session) redirect(303, "/auth/login");
  const [memberships, profile]: [Membership[], { email?: string } | null] =
    await Promise.all([
      listUserMemberships(env, session.user),
      getUser(env, session.user),
    ]);
  const organisations = memberships
    .map(({ organization_id, organization_name, role }) => ({
      id: organization_id,
      name: organization_name,
      role,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    email: profile?.email ?? (session.user as string),
    organisations,
    sidebarOpen,
  };
};
