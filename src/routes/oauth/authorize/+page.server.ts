import { error, fail, redirect } from "@sveltejs/kit";
import {
  issueAuthorizationCode,
  oauthFlowCookieName,
  readOAuthFlowCookie,
  redirectWithParams,
  sealOAuthFlow,
  validateAuthorizeRequest,
} from "../../../oauth.js";
import { orgStore, storageReady } from "../../../worker-connections.js";
import {
  adminSession,
  authReady,
  listUserMemberships,
  orgId,
} from "../../../workos.js";
import type { Actions, PageServerLoad } from "./$types";

const flowCookieOptions = {
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "lax" as const,
  maxAge: 600,
};

async function environmentsForUser(env: Record<string, unknown>, user: string) {
  const memberships = await listUserMemberships(env, user);
  const keys = new Set(
    memberships.map((membership) => membership.organization_id as string),
  );
  const environments = await Promise.all(
    [...keys]
      .filter((key) => orgId.test(key))
      .map(async (key) => {
        const store = orgStore(env, key);
        const [org, connected] = await Promise.all([
          store.getOrg(),
          store.hasUserToken(user),
        ]);
        return org
          ? {
              key: org.orgId as string,
              url: org.url as string,
              connected: Boolean(connected),
            }
          : null;
      }),
  );
  return environments
    .filter((item): item is { key: string; url: string; connected: boolean } =>
      Boolean(item),
    )
    .sort((a, b) => a.url.localeCompare(b.url));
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

  const session = await adminSession(event.request, env);
  if (!session) {
    redirect(303, "/auth/login?next=/oauth/authorize");
  }

  const environments = await environmentsForUser(env, session.user);
  const firstConnected = environments.find((item) => item.connected);

  return {
    clientName: flow.clientName as string,
    nonce: flow.nonce as string,
    email: (session.email as string | null) ?? null,
    environments,
    selectedOrgId: firstConnected?.key ?? "",
  };
};

export const actions = {
  default: async (event) => {
    if (event.request.headers.get("Origin") !== event.url.origin) {
      error(403, "Submit the form from this site.");
    }
    const env = event.platform?.env ?? {};
    const session = await adminSession(event.request, env);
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
    const selected = form.get("orgId");
    const chosenOrgId = typeof selected === "string" ? selected : "";
    if (!orgId.test(chosenOrgId)) {
      return fail(400, {
        message: "Choose a connected TOPdesk environment to authorize.",
      });
    }
    const environments = await environmentsForUser(env, session.user);
    const match = environments.find((item) => item.key === chosenOrgId);
    if (!match) {
      return fail(404, {
        message: "That TOPdesk environment is not available for your account.",
      });
    }
    if (!match.connected) {
      return fail(400, {
        message:
          "Connect your TOPdesk account for this environment on the dashboard first.",
      });
    }
    const code = await issueAuthorizationCode(
      env,
      flow,
      session.user,
      chosenOrgId,
    );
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
