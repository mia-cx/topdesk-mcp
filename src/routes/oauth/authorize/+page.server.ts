import { error, fail, redirect } from "@sveltejs/kit";
import {
  issueAuthorizationCode,
  oauthFlowCookieName,
  readOAuthFlowCookie,
  redirectWithParams,
  sealOAuthFlow,
  validateAuthorizeRequest,
} from "../../../oauth.js";
import type { Membership } from "$lib/server/dashboard";
import { stopReports } from "../../../monitoring.js";
import { canWrite } from "../../../scopes.js";
import {
  isShared,
  orgStore,
  storageReady,
} from "../../../worker-connections.js";
import {
  userSession,
  authReady,
  listUserMemberships,
} from "../../../workos.js";
import type { Actions, PageServerLoad } from "./$types";

const flowCookieOptions = {
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "lax" as const,
  maxAge: 600,
};

/**
 * Every environment the user has access to in their organisations. `ready` means MCP can act right away:
 * shared environments always, delegated ones once the user connected TOPdesk.
 * `key` includes the credential version, so approving after an admin changed the
 * environment fails instead of granting access to credentials the user never saw.
 */
async function environmentsForUser(env: Record<string, unknown>, user: string) {
  const memberships: Membership[] = await listUserMemberships(env, user);
  const perOrg = await Promise.all(
    memberships.map(async ({ organization_id: orgId, organization_name }) => {
      const store = orgStore(env, orgId);
      if (await store.zeroRetention()) stopReports();
      const [environments, connected]: [
        {
          envId: string;
          label: string;
          url: string;
          mode: string;
          version: string;
          scopes: string[];
        }[],
        string[],
      ] = await Promise.all([
        store.listEnvironments(user),
        store.connectedEnvironments(user),
      ]);
      return environments
        .filter(({ scopes }) => scopes.length)
        .map(({ envId, label, url, mode, version, scopes }) => ({
          key: [orgId, envId, version].join("/"),
          orgId,
          envId,
          mode,
          version,
          organisation: organization_name,
          label,
          url,
          writes: canWrite(scopes),
          ready: isShared(mode) || connected.includes(envId),
        }));
    }),
  );
  return perOrg
    .flat()
    .sort(
      (a, b) =>
        a.organisation.localeCompare(b.organisation) ||
        a.label.localeCompare(b.label),
    );
}

export const load: PageServerLoad = async (event) => {
  const env = event.platform?.env ?? {};
  if (!authReady(env, event.url.origin) || !storageReady(env)) {
    error(503, "OAuth is unavailable on this server.");
  }

  let flow;
  if (
    event.url.searchParams.has("client_id") ||
    event.url.searchParams.has("response_type")
  ) {
    const result = await validateAuthorizeRequest(env, event.url);
    if (result.redirectError) redirect(302, result.redirectError);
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

  const environments = await environmentsForUser(env, session.user);

  return {
    clientName: flow.clientName as string,
    nonce: flow.nonce as string,
    email: (session.email as string | null) ?? null,
    environments,
    selected: environments.find((item) => item.ready)?.key ?? "",
  };
};

export const actions = {
  default: async (event) => {
    if (event.request.headers.get("Origin") !== event.url.origin) {
      error(403, "Submit the form from this site.");
    }
    const env = event.platform?.env ?? {};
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
      );
    }
    const checkedAt = Date.now();
    const environments = await environmentsForUser(env, session.user);
    const match = environments.find(
      (item) => item.key === form.get("environment"),
    );
    if (!match) {
      return fail(409, {
        message:
          "That TOPdesk environment changed or isn’t available. Choose again.",
      });
    }
    const topdeskSession =
      match.mode === "delegated"
        ? await orgStore(env, match.orgId).getUserToken(
            match.envId,
            session.user,
          )
        : null;
    if (match.mode === "delegated" && !topdeskSession) {
      return fail(400, {
        message:
          "Connect your TOPdesk account for this environment on the dashboard first.",
      });
    }
    const code = await issueAuthorizationCode(env, flow, session.user, {
      orgId: match.orgId,
      envId: match.envId,
      version: match.version,
      sessionId: topdeskSession?.sessionId ?? null,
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
    );
  },
} satisfies Actions;
