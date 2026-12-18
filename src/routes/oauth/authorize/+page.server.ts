import { error, fail, redirect } from "@sveltejs/kit";
import {
  oauthFlowCookieName,
  readOAuthFlowCookie,
  redirectWithParams,
  sealOAuthFlow,
  validateAuthorizeRequest,
} from "../../../oauth.js";
import { randomToken } from "../../../sealed.js";
import {
  lookupTenantCredentials,
  parseTenantInput,
} from "../../../worker-connections.js";
import type { Actions, PageServerLoad } from "./$types";

const flowCookieOptions = {
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "lax" as const,
  maxAge: 600,
};

export const load: PageServerLoad = async (event) => {
  const env = event.platform?.env ?? {};
  const result = await validateAuthorizeRequest(env, event.url);
  if (result.redirectError) redirect(302, result.redirectError);
  if (result.errorPage || !result.flow) {
    error(result.status ?? 400, result.errorPage ?? "Invalid OAuth request.");
  }
  event.cookies.set(
    oauthFlowCookieName,
    await sealOAuthFlow(env, result.flow),
    flowCookieOptions,
  );
  return {
    clientName: result.flow.clientName as string,
    nonce: result.flow.nonce as string,
    tenant: event.url.searchParams.get("tenant") ?? "",
  };
};

export const actions = {
  default: async (event) => {
    if (event.request.headers.get("Origin") !== event.url.origin) {
      error(403, "Submit the form from this site.");
    }
    const env = event.platform?.env ?? {};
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
    const raw = form.get("tenant");
    const tenant = typeof raw === "string" ? raw : "";
    const name = parseTenantInput(tenant);
    if (!name) {
      return fail(400, {
        message:
          "Enter your TOPdesk environment, like example or https://example.topdesk.net.",
        tenant,
      });
    }
    const creds = await lookupTenantCredentials(env, name);
    if (!creds) {
      return fail(404, {
        message: `No TOPdesk environment is configured for ${name}.topdesk.net. Ask your administrator to add it in Admin setup.`,
        tenant,
      });
    }
    const upstreamState = randomToken();
    event.cookies.set(
      oauthFlowCookieName,
      await sealOAuthFlow(env, {
        ...flow,
        upstreamState,
        orgId: creds.orgId,
        tenantUrl: creds.TOPDESK_URL,
      }),
      flowCookieOptions,
    );
    const authorizeUrl = new URL(
      "/services/oauth/authorize",
      creds.TOPDESK_URL,
    );
    authorizeUrl.search = new URLSearchParams({
      response_type: "code",
      client_id: creds.TOPDESK_CLIENT_ID,
      redirect_uri: event.url.origin + "/oauth/callback",
      state: upstreamState,
    }).toString();
    redirect(303, authorizeUrl.href);
  },
} satisfies Actions;
