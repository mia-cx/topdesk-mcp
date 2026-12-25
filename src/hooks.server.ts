import * as Sentry from "@sentry/cloudflare";
import { redirect, type Handle, type HandleServerError } from "@sveltejs/kit";
import {
  currentSession,
  dashboardEnv,
  lacksTwoStep,
} from "$lib/server/dashboard";
import { isReporting, reportFor, stopReports } from "./monitoring.js";
import { orgStore } from "./worker-connections.js";
import { orgId } from "./workos.js";

const privatePath = /^\/(orgs|oauth)(\/|$)/;

export const handle: Handle = async ({ event, resolve }) => {
  const { org } = event.params;
  const env = dashboardEnv(event);
  if (org && env && orgId.test(org)) {
    event.locals.zeroRetention = await orgStore(env, org).zeroRetention();
    if (event.locals.zeroRetention) stopReports();
    else reportFor(org);
    // Here, so that it holds for every page and form of the organisation.
    if ((await currentSession(event, env)) && (await lacksTwoStep(event, org)))
      redirect(303, "/orgs/account?required=" + org);
  }
  const response = await resolve(event);
  if (!privatePath.test(event.url.pathname)) return response;
  const result = new Response(response.body, response);
  result.headers.set("Cache-Control", "no-store");
  result.headers.set("Referrer-Policy", "same-origin");
  result.headers.set("X-Robots-Tag", "noindex");
  // Approving sends the browser to the MCP client's registered redirect URI, which can be any
  // origin or a custom scheme, and form-action also governs redirects after a form post.
  const csp = result.headers.get("Content-Security-Policy");
  if (event.url.pathname === "/oauth/authorize" && csp)
    result.headers.set(
      "Content-Security-Policy",
      csp.replace(/\s*form-action [^;]*;?/, ""),
    );
  return result;
};

/** Reports faults, and gives the error page a code to find the report by. The Worker sets Sentry up. */
export const handleError: HandleServerError = ({
  error,
  event,
  status,
  message,
}) => {
  if (status < 500) return { message };
  if (isReporting()) {
    // A form's action is in the query, such as `?/save`. For a page that only opens, anything can be there.
    const action =
      event.request.method === "POST"
        ? event.url.search.match(/^\?\/(\w{1,30})/)?.[1]
        : undefined;
    const contexts = { page: { route: event.route.id, action } };
    return { message, code: Sentry.captureException(error, { contexts }) };
  }
  console.error(error);
  return { message };
};
