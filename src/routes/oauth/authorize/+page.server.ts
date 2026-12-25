import { error, fail, redirect } from "@sveltejs/kit";
import { env } from "cloudflare:workers";
import {
  issueAuthorizationCode,
  oauthFlowCookieName,
  readOAuthFlowCookie,
  redirectWithParams,
  sealOAuthFlow,
  startTopdeskConnect,
  topdeskConnectCookieName,
  validateAuthorizeRequest,
} from "../../../oauth.js";
import { account, lacksTwoStep, signedIn } from "$lib/server/dashboard";
import { stopReports } from "../../../monitoring.js";
import { canWrite } from "../../../scopes.js";
import {
  isShared,
  orgStore,
  storageReady,
} from "../../../worker-connections.js";
import { userSession, authReady } from "../../../workos.js";
import type { Actions, PageServerLoad, RequestEvent } from "./$types";

const flowCookieOptions = {
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "lax" as const,
  maxAge: 600,
};

/** Approving and connecting lead to the MCP client's registered redirect URI and to TOPdesk. */
const external = { external: true };

type OwnMethod = {
  envId: string;
  label: string;
  url: string;
  host: string;
  mode: string;
  version: string;
  scopes: string[];
};

/**
 * Every environment the user has access to in their organisations, and how MCP would sign in to it. The
 * memberships are from the copy, because the client's request for tokens checks WorkOS itself. It's as
 * themselves if they can, or else with each shared method they may use, which `as` names. Someone who
 * hasn't connected their TOPdesk account yet isn't `ready`, and connects it before approving.
 * `also` lists the shared methods they may let the client act as too, next to working as themselves.
 * Each `key` includes the credential version, so approving after an admin changed the
 * method fails instead of granting access to credentials the user never saw. `blocked` are the organisations
 * that require two-step sign-in, which the user doesn't have.
 */
async function choicesForUser(event: RequestEvent) {
  const { env, user } = await signedIn(event);
  const { memberships } = await account(event);
  const blockedOrNot = await Promise.all(
    memberships.map(({ organization_id }) =>
      lacksTwoStep(event, organization_id),
    ),
  );
  const blocked = memberships.filter((_, index) => blockedOrNot[index]);
  const open = memberships.filter((_, index) => !blockedOrNot[index]);
  const perOrg = await Promise.all(
    open.map(async ({ organization_id: orgId, organization_name }) => {
      const store = orgStore(env, orgId);
      if (await store.zeroRetention()) stopReports();
      const [all, connected]: [OwnMethod[], string[]] = await Promise.all([
        store.listMethods(user),
        store.connectedEnvironments(user),
      ]);
      const methods = all.filter(({ scopes }) => scopes.length);
      return [...new Set(methods.map(({ host }) => host))].flatMap((host) => {
        const here = methods.filter((method) => method.host === host);
        const own = here.filter(({ mode }) => !isShared(mode));
        const ownChoice =
          own.find(({ envId }) => connected.includes(envId)) ?? own[0];
        const keyOf = ({ envId, version }: OwnMethod) =>
          [orgId, envId, version].join("/");
        const shared = here.filter(({ mode }) => isShared(mode));
        return (ownChoice ? [ownChoice] : shared).map((method) => ({
          key: keyOf(method),
          also: ownChoice
            ? shared
                .map((other) => ({
                  key: keyOf(other),
                  envId: other.envId,
                  version: other.version,
                  name: other.label,
                  writes: canWrite(other.scopes),
                }))
                .sort((a, b) => a.name.localeCompare(b.name))
            : [],
          orgId,
          envId: method.envId,
          mode: method.mode,
          version: method.version,
          organisation: organization_name,
          host,
          as: isShared(method.mode) ? method.label : null,
          writes: canWrite(method.scopes),
          ready: isShared(method.mode) || connected.includes(method.envId),
        }));
      });
    }),
  );
  const environments = perOrg
    .flat()
    .sort(
      (a, b) =>
        a.organisation.localeCompare(b.organisation) ||
        a.host.localeCompare(b.host) ||
        (a.as ?? "").localeCompare(b.as ?? ""),
    );
  return {
    environments,
    blocked: blocked.map(
      ({ organization_id: id, organization_name: name }) => ({
        id,
        name,
      }),
    ),
  };
}

export const load: PageServerLoad = async (event) => {
  if (!authReady(env, event.url.origin) || !storageReady(env)) {
    error(503, "OAuth is unavailable on this server.");
  }

  let flow;
  if (
    event.url.searchParams.has("client_id") ||
    event.url.searchParams.has("response_type")
  ) {
    const result = await validateAuthorizeRequest(env, event.url);
    if (result.redirectError) redirect(302, result.redirectError, external);
    if (result.errorPage || !result.flow) {
      error(result.status ?? 400, result.errorPage ?? "Invalid OAuth request.");
    }
    flow = result.flow;
    event.cookies.set(
      oauthFlowCookieName,
      await sealOAuthFlow(env, flow),
      flowCookieOptions,
    );
  } else {
    flow = await readOAuthFlowCookie(event.request, env);
    if (!flow) {
      error(
        400,
        "Your authorization session expired. Start again from your MCP client.",
      );
    }
  }

  const session = await userSession(event.request, env);
  if (!session) {
    redirect(303, "/auth/login?next=/oauth/authorize");
  }

  const { environments, blocked } = await choicesForUser(event);
  const query = event.url.searchParams;
  const justConnected = environments.find(
    ({ envId, ready }) => ready && envId === query.get("connected"),
  );

  return {
    clientName: flow.clientName as string,
    nonce: flow.nonce as string,
    email: (await account(event)).email,
    environments,
    blocked,
    selected:
      (
        justConnected ??
        environments.find(({ ready }) => ready) ??
        environments[0]
      )?.key ?? "",
    /** How connecting a TOPdesk account from here ended: "denied", "error" or null. */
    topdeskStatus: query.get("topdesk"),
  };
};

export const actions = {
  default: async (event) => {
    if (event.request.headers.get("Origin") !== event.url.origin) {
      error(403, "Submit the form from this site.");
    }
    const session = await userSession(event.request, env);
    if (!session) {
      redirect(303, "/auth/login?next=/oauth/authorize");
    }
    const flow = await readOAuthFlowCookie(event.request, env);
    const form = await event.request.formData();
    if (!flow || form.get("nonce") !== flow.nonce) {
      error(
        400,
        "Your authorization session expired. Start again from your MCP client.",
      );
    }
    if (form.get("intent") === "cancel") {
      event.cookies.delete(oauthFlowCookieName, {
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "lax",
      });
      redirect(
        302,
        redirectWithParams(flow.redirectUri, {
          error: "access_denied",
          error_description: "The user denied access.",
          state: flow.state,
        }),
        external,
      );
    }
    const checkedAt = Date.now();
    const { environments } = await choicesForUser(event);
    const match = environments.find(
      (item) => item.key === form.get("environment"),
    );
    const wanted = form.getAll("also");
    const also = match?.also.filter(({ key }) => wanted.includes(key)) ?? [];
    if (!match || also.length !== wanted.length) {
      return fail(409, {
        message:
          "That TOPdesk environment changed or isn’t available. Choose again.",
      });
    }
    if (
      match.mode === "delegated" &&
      (
        await orgStore(env, match.orgId).topdeskSession(
          match.envId,
          session.user,
        )
      ).problem === "ended"
    ) {
      const started = await startTopdeskConnect(
        env,
        session.user,
        match.orgId,
        match.envId,
        event.url.origin,
        true,
      );
      if (!started)
        return fail(409, {
          message:
            "That TOPdesk environment changed or isn’t available. Choose again.",
        });
      event.cookies.set(
        topdeskConnectCookieName,
        started.cookieValue,
        flowCookieOptions,
      );
      redirect(303, started.location, external);
    }
    const code = await issueAuthorizationCode(env, flow, session.user, {
      orgId: match.orgId,
      envId: match.envId,
      version: match.version,
      also: also.map(({ envId, version }) => ({ envId, version })),
      sso: session.ssoOrg === match.orgId,
      checkedAt,
    });
    event.cookies.delete(oauthFlowCookieName, {
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "lax",
    });
    redirect(
      302,
      redirectWithParams(flow.redirectUri, {
        code,
        state: flow.state,
      }),
      external,
    );
  },
} satisfies Actions;
