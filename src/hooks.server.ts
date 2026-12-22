import * as Sentry from "@sentry/cloudflare";
import type { Handle, HandleServerError } from "@sveltejs/kit";

const privatePath = /^\/(orgs|oauth)(\/|$)/;

export const handle: Handle = async ({ event, resolve }) => {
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
export const handleError: HandleServerError = ({ error, status, message }) => {
  if (status < 500) return { message };
  if (!Sentry.isEnabled()) console.error(error);
  return {
    message,
    code: Sentry.isEnabled() ? Sentry.captureException(error) : undefined,
  };
};
