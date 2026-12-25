import { fail, redirect } from "@sveltejs/kit";
import {
  audit,
  formActor,
  membership,
  signedIn,
  type Method,
} from "$lib/server/dashboard";
import {
  startTopdeskConnect,
  topdeskConnectCookieName,
} from "../../../oauth.js";
import { apiTokenProblem } from "../../../api-token.js";
import { apiTokenScopes } from "../../../scopes.js";
import {
  environmentId,
  isShared,
  knowledgeIndex,
  knowledgeName,
  orgStore,
} from "../../../worker-connections.js";
import type { Actions, PageServerLoad } from "./$types";

/** A sign-in method as one member sees it. */
type OwnMethod = {
  envId: string;
  /** Its client ID. */
  id: string;
  label: string;
  url: string;
  host: string;
  mode: string;
  version: string;
  /** The scopes this member may use; none without access. */
  scopes: string[];
};

const takesApiToken = ({ mode, scopes }: OwnMethod) =>
  apiTokenScopes(mode, scopes).length > 0;

/** The method as this member sees it, if it exists. */
async function ownMethod(
  store: ReturnType<typeof orgStore>,
  user: string,
  envId: string,
) {
  const methods: OwnMethod[] = await store.listMethods(user);
  return methods.find((item) => item.envId === envId);
}

/** How many knowledge items an admin should check, by the host of the environment. */
async function outdatedItems(
  env: Record<string, any>,
  orgId: string,
): Promise<Map<string, number>> {
  const methods: Method[] = await orgStore(env, orgId).listMethods();
  return new Map(
    await Promise.all(
      methods
        .filter(({ knowledge }) => knowledge)
        .map(async ({ host, url }) => {
          const index = knowledgeIndex(env, knowledgeName(orgId, url));
          const status = await index.knowledgeStatus();
          return [host, status?.outdated.length ?? 0] as const;
        }),
    ),
  );
}

export const load: PageServerLoad = async (event) => {
  const { isAdmin } = await event.parent();
  const { env, user } = await signedIn(event);
  const store = orgStore(env, event.params.org);
  const [methods, connected, withToken, outdated]: [
    OwnMethod[],
    string[],
    string[],
    Map<string, number>,
  ] = await Promise.all([
    store.listMethods(user),
    store.connectedEnvironments(user),
    store.apiTokenEnvironments(user),
    isAdmin ? outdatedItems(env, event.params.org) : new Map(),
  ]);
  const loginNames = new Map(
    await Promise.all(
      withToken.map(
        async (envId) =>
          [
            envId,
            ((await store.getApiToken(envId, user))?.loginName ?? "") as string,
          ] as const,
      ),
    ),
  );
  const flash = event.url.searchParams;
  // Admins also see what they can manage but not use, and members the methods where a TOPdesk sign-in or
  // API token of theirs is still stored, so they can remove it.
  const visible = methods
    .filter(
      ({ envId, scopes }) =>
        isAdmin ||
        scopes.length ||
        connected.includes(envId) ||
        withToken.includes(envId),
    )
    .sort((a, b) => a.label.localeCompare(b.label));
  const hosts = [...new Set(visible.map(({ host }) => host))].sort();
  return {
    environments: hosts.map((host) => {
      const here = visible.filter((method) => method.host === host);
      const own = here.filter(({ mode }) => !isShared(mode));
      return {
        host,
        modes: [
          ...new Set(
            here
              .filter(({ scopes }) => isAdmin || scopes.length)
              .map(({ mode }) => mode),
          ),
        ],
        outdated: outdated.get(host) ?? 0,
        /** The methods with which this member works as themselves, normally one. */
        own: own.map((method) => ({
          envId: method.envId,
          label: own.length > 1 ? host + " (" + method.label + ")" : host,
          /** Only when there are several, which can be from before environments were combined. */
          name: own.length > 1 ? method.label : null,
          url: method.url,
          usable: method.scopes.length > 0,
          connected: connected.includes(method.envId),
          takesApiToken: takesApiToken(method),
          hasApiToken: withToken.includes(method.envId),
          /** The login name saved with the API token. */
          loginName: loginNames.get(method.envId) ?? "",
        })),
        /** The shared methods this member may use. */
        shared: here
          .filter(({ mode, scopes }) => isShared(mode) && scopes.length)
          .map(({ label }) => label),
      };
    }),
    /** Someone who only works as themselves has no use for knowing how others sign in. */
    showModes:
      isAdmin ||
      visible.some(({ mode, scopes }) => isShared(mode) && scopes.length),
    connectedHost:
      visible.find((item) => item.envId === flash.get("connected"))?.host ??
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
    redirect(303, started.location, { external: true });
  },
  disconnect: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
    await membership(env, user, orgId);
    const store = orgStore(env, orgId);
    const environment = await ownMethod(store, user, field("envId"));
    if (environment && (await store.deleteUserToken(environment.envId, user)))
      await audit(env, orgId, user, "Disconnected their TOPdesk account", {
        environment: environment.host,
      });
    redirect(303, "/orgs/" + orgId);
  },
  saveToken: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
    const checkedAt = Date.now();
    await membership(env, user, orgId);
    const store = orgStore(env, orgId);
    const environment = await ownMethod(store, user, field("envId"));
    if (!environment || !takesApiToken(environment))
      return fail(404, {
        message: "This environment doesn't use personal API tokens anymore.",
      });
    const { envId, id, url, version, host } = environment;
    // Never send a token to another tenant than the form named.
    if (field("url") !== url)
      return fail(409, {
        message: "This environment's TOPdesk URL changed. Check it first.",
      });
    const withToken: string[] = await store.apiTokenEnvironments(user);
    const replacing = withToken.includes(envId);
    const loginName = field("loginName");
    // Left empty, it's the saved one, for example to correct the login name.
    const token =
      field("token") ||
      (replacing && (await store.getApiToken(envId, user))?.token) ||
      "";
    const problem = await apiTokenProblem(url, loginName, token);
    if (problem)
      return fail(400, { apiToken: { envId, loginName, message: problem } });
    const saved = await store.saveApiToken(
      envId,
      user,
      { version, id, checkedAt, replacing },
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
      { environment: host },
    );
    redirect(303, "/orgs/" + orgId);
  },
  removeToken: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
    await membership(env, user, orgId);
    const store = orgStore(env, orgId);
    const environment = await ownMethod(store, user, field("envId"));
    if (environment && (await store.deleteApiToken(environment.envId, user)))
      await audit(env, orgId, user, "Removed their personal API token", {
        environment: environment.host,
      });
    redirect(303, "/orgs/" + orgId);
  },
} satisfies Actions;
