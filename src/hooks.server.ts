import type { Handle } from "@sveltejs/kit";

export const handle: Handle = async ({ event, resolve }) => {
  const response = await resolve(event);
  if (
    event.url.pathname === "/admin" ||
    event.url.pathname.startsWith("/admin/") ||
    event.url.pathname === "/oauth" ||
    event.url.pathname.startsWith("/oauth/")
  ) {
    const result = new Response(response.body, response);
    result.headers.set("Cache-Control", "no-store");
    result.headers.set("Referrer-Policy", "same-origin");
    return result;
  }
  return response;
};
