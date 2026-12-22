import { fail, redirect } from "@sveltejs/kit";
import { audit, formActor, membership, signedIn } from "$lib/server/dashboard";
import {
  startTopdeskConnect,
  topdeskConnectCookieName,
} from "../../../oauth.js";
import { apiTokenProblem } from "../../../api-token.js";
import { apiTokenScopes } from "../../../scopes.js";
import {
  environmentId,
  knowledgeIndex,
  knowledgeName,
  orgStore,
} from "../../../worker-connections.js";
import type { Actions, PageServerLoad } from "./$types";

type Environment = {
  envId: string;
  name: string;
  label: string;
  url: string;
  mode: string;
  id: string;
  version: string;
  /** The scopes this member may use; none without access. */
  scopes: string[];
};

const takesApiToken = ({ mode, scopes }: Environment) =>
  apiTokenScopes(mode, scopes).length > 0;

/** The environment as this member sees it, if it exists. */
async function ownEnvironment(
  store: ReturnType<typeof orgStore>,
  user: string,
  envId: string,
) {
  const environments: Environment[] = await store.listEnvironments(user);
  return environments.find((item) => item.envId === envId);
}

/** How many knowledge items an admin should check, by the ID of the environment that knowledge search uses. */
async function outdatedItems(
  env: Record<string, any>,
  orgId: string,
): Promise<Map<string, number>> {
  const environments: { envId: string; url: string; knowledge: boolean }[] =
    await orgStore(env, orgId).listEnvironments();
  return new Map(
    await Promise.all(
      environments
        .filter(({ knowledge }) => knowledge)
        .map(async ({ envId, url }) => {
          const index = knowledgeIndex(env, knowledgeName(orgId, url));
          const status = await index.knowledgeStatus();
          return [envId, status?.outdated.length ?? 0] as const;
        }),
    ),
  );
}

export const load: PageServerLoad = async (event) => {
  const { isAdmin } = await event.parent();
  const { env, user } = await signedIn(event);
  const store = orgStore(env, event.params.org);
  const [environments, connected, withToken, outdated]: [
    Environment[],
    string[],
    string[],
    Map<string, number>,
  ] = await Promise.all([
    store.listEnvironments(user),
    store.connectedEnvironments(user),
    store.apiTokenEnvironments(user),
    isAdmin ? outdatedItems(env, event.params.org) : new Map(),
  ]);
  const flash = event.url.searchParams;
  // Admins also see environments they can manage but not use, and members the ones where a TOPdesk
  // sign-in or API token of theirs is still stored, so they can remove it.
  const visible = environments.filter(
    ({ envId, scopes }) =>
      isAdmin ||
      scopes.length ||
      connected.includes(envId) ||
      withToken.includes(envId),
  );
  return {
    environments: visible
      .map(({ scopes, version, ...item }) => ({
        ...item,
        usable: scopes.length > 0,
        connected: connected.includes(item.envId),
        takesApiToken: takesApiToken({ ...item, scopes, version }),
        hasApiToken: withToken.includes(item.envId),
        outdated: outdated.get(item.envId) ?? 0,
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
    const environment = await ownEnvironment(store, user, field("envId"));
    if (environment && (await store.deleteUserToken(environment.envId, user)))
      await audit(env, orgId, user, "Disconnected their TOPdesk account", {
        environment: environment.label,
      });
    redirect(303, "/orgs/" + orgId);
  },
  saveToken: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
    const checkedAt = Date.now();
    await membership(env, user, orgId);
    const store = orgStore(env, orgId);
    const environment = await ownEnvironment(store, user, field("envId"));
    if (!environment || !takesApiToken(environment))
      return fail(404, {
        message: "This environment doesn't use personal API tokens anymore.",
      });
    const { envId, url, version, label } = environment;
    // Never send a token to another tenant than the form named.
    if (field("url") !== url)
      return fail(409, {
        message: "This environment's TOPdesk URL changed. Check it first.",
      });
    const withToken: string[] = await store.apiTokenEnvironments(user);
    const replacing = withToken.includes(envId);
    const loginName = field("loginName");
    const token = field("token");
    const problem = await apiTokenProblem(url, loginName, token);
    if (problem)
      return fail(400, { apiToken: { envId, loginName, message: problem } });
    const saved = await store.saveApiToken(
      envId,
      user,
      { version, checkedAt, replacing },
      { loginName, token, tenantUrl: url },
    );
    if (!saved)
      return fail(409, {
        message:
          "This environment or your token changed during the check. Try again.",
      });
    await audit(
      env,
      orgId,
      user,
      saved === "added"
        ? "Added their personal API token"
        : "Replaced their personal API token",
      { environment: label },
    );
    redirect(303, "/orgs/" + orgId);
  },
  removeToken: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
    await membership(env, user, orgId);
    const store = orgStore(env, orgId);
    const environment = await ownEnvironment(store, user, field("envId"));
    if (environment && (await store.deleteApiToken(environment.envId, user)))
      await audit(env, orgId, user, "Removed their personal API token", {
        environment: environment.label,
      });
    redirect(303, "/orgs/" + orgId);
  },
} satisfies Actions;
