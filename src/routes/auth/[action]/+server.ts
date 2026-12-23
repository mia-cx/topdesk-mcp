import {
  authReady,
  finishSignIn,
  signOut,
  startSignIn,
  userSession,
} from "../../../workos.js";
import { endSession } from "../../../workos-account.js";
import { copyAtSignIn } from "../../../workos-copy.js";
import { storageReady } from "../../../worker-connections.js";
import type { RequestHandler } from "./$types";

function response(
  status: number,
  text: string | null,
  location?: string,
  cookies: string[] = [],
) {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Referrer-Policy": "same-origin",
  });
  if (location) headers.set("Location", location);
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(text, { status, headers });
}

export const GET: RequestHandler = async ({
  request,
  url,
  params,
  platform,
}) => {
  if (params.action !== "login" && params.action !== "callback")
    return response(404, "Not found");
  const env = platform?.env ?? {};
  if (!authReady(env, url.origin) || !storageReady(env))
    return response(503, "Admin setup unavailable");
  if (params.action === "login") {
    const next =
      url.searchParams.get("next") === "/oauth/authorize"
        ? "/oauth/authorize"
        : "/orgs";
    const { location, cookie } = await startSignIn(env, next);
    return response(303, null, location, [cookie]);
  }
  const { status, cookies, returnTo, user } = await finishSignIn(
    request,
    env,
    url.searchParams,
  );
  if (status === 303) {
    // The page they go to needs this copy. Without it that page asks WorkOS itself.
    await copyAtSignIn(
      env,
      (promise: Promise<unknown>) => platform?.ctx.waitUntil(promise),
      user,
    ).catch(() => {});
    return response(status, null, returnTo ?? "/orgs", cookies);
  }
  return response(
    status,
    status === 403
      ? "Access denied. Try again or use another account."
      : "Couldn't sign in. Return to /orgs to try again.",
    undefined,
    cookies,
  );
};

export const POST: RequestHandler = async ({
  request,
  url,
  params,
  platform,
}) => {
  if (params.action !== "logout") return response(405, "Method not allowed");
  if (request.headers.get("Origin") !== url.origin)
    return response(403, "Forbidden");
  const env = platform?.env ?? {};
  // The session ends at WorkOS too, or it would stay in the list of their other browsers. Nobody waits for that,
  // and without the cookies they're signed out here anyway.
  const end = async () => {
    const session = await userSession(request, env);
    if (session?.sid) await endSession(env, session.user, session.sid);
  };
  platform?.ctx.waitUntil(end().catch(() => {}));
  return response(303, null, "/", signOut());
};
