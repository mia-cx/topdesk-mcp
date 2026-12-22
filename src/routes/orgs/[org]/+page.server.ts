import { fail, redirect } from "@sveltejs/kit";
import { audit, formActor, membership, signedIn } from "$lib/server/dashboard";
import {
  startTopdeskConnect,
  topdeskConnectCookieName,
} from "../../../oauth.js";
import { environmentId, orgStore } from "../../../worker-connections.js";
import type { Actions, PageServerLoad } from "./$types";

type Environment = {
  envId: string;
  name: string;
  label: string;
  url: string;
  mode: string;
  id: string;
  /** The scopes this member may use; none without access. */
  scopes: string[];
};

export const load: PageServerLoad = async (event) => {
  const { isAdmin } = await event.parent();
  const { env, user } = await signedIn(event);
  const store = orgStore(env, event.params.org);
  const [environments, connected]: [Environment[], string[]] =
    await Promise.all([
      store.listEnvironments(user),
      store.connectedEnvironments(user),
    ]);
  const flash = event.url.searchParams;
  // Admins also see environments they can manage but not use.
  const visible = environments.filter(({ scopes }) => isAdmin || scopes.length);
  return {
    environments: visible
      .map(({ scopes, ...item }) => ({
        ...item,
        usable: scopes.length > 0,
        connected: connected.includes(item.envId),
      }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    connectedLabel:
      visible.find((item) => item.envId === flash.get("connected"))?.label ??
      null,
    topdeskStatus: flash.get("topdesk"),
  };
};

export const actions = {
  connect: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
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
    const { env, user, orgId, field } = await formActor(event);
    await membership(env, user, orgId);
    const store = orgStore(env, orgId);
    const environments: Environment[] = await store.listEnvironments(user);
    const environment = environments.find(
      ({ envId }) => envId === field("envId"),
    );
    if (environment && (await store.deleteUserToken(environment.envId, user)))
      await audit(env, orgId, user, "Disconnected their TOPdesk account", {
        environment: environment.label,
      });
    redirect(303, "/orgs/" + orgId);
  },
} satisfies Actions;
