import { adminSession, authReady, finishSignIn, signOut, startSignIn } from "./workos.js";
import { connectionStore, storageReady, tenantName } from "./worker-connections.js";

const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff"
};

function escape(value) {
  return value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function page(title, content, { status = 200, cookies = [] } = {}) {
  const response = new Response(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · TOPdesk MCP</title>
<style>
  :root { color-scheme: light dark; font: 1rem/1.6 system-ui, sans-serif; }
  body { margin: 0; }
  main { max-width: 42rem; margin: 4rem auto; padding: 0 1.25rem; }
  h1 { line-height: 1.15; }
  label { display: block; margin: 1rem 0; }
  input { box-sizing: border-box; width: 100%; font: inherit; padding: .5rem; }
  button { font: inherit; padding: .4rem .8rem; cursor: pointer; }
  pre { overflow: auto; padding: 1rem; border: 1px solid; border-radius: .4rem; }
</style>
<main>${content}</main>
</html>`, { status, headers });
  for (const cookie of cookies) response.headers.append("Set-Cookie", cookie);
  return response;
}

function redirect(location, cookies = []) {
  const response = new Response(null, { status: 303, headers: { ...headers, Location: location } });
  for (const cookie of cookies) response.headers.append("Set-Cookie", cookie);
  return response;
}

function notice(title, text, options) {
  return page(title, `<h1>${title}</h1><p>${text}</p><p><a href="/">Back to home</a></p>`, options);
}

function dashboard(origin, saved = {}, token, error) {
  const mcp = token && JSON.stringify({ url: origin + "/mcp", headers: { "X-Topdesk-Connection-Token": token } }, null, 2);
  return page("Admin", `
<nav><a href="/">TOPdesk MCP</a></nav>
<h1>Connect your TOPdesk environment</h1>
<p>Use an OAuth application integration from TOPdesk Connected applications. Saving replaces your current environment and invalidates its MCP token.</p>
${error ? '<p role="alert">Enter a TOPdesk SaaS URL and both OAuth credentials.</p>' : ""}
${mcp ? `<h2>MCP client configuration</h2>
<p>Copy this configuration into your MCP client now. Keep the token private: it grants read-only access through your saved credentials and won't be shown again.</p>
<pre><code>${escape(mcp)}</code></pre>` : ""}
<form action="/admin" method="post">
  <label>TOPdesk environment URL
    <input name="url" type="url" placeholder="https://example.topdesk.net" value="${escape(saved.url ?? "")}" maxlength="128" required>
  </label>
  <label>OAuth client ID
    <input name="id" value="${escape(saved.id ?? "")}" maxlength="1024" required>
  </label>
  <label>OAuth client secret
    <input name="secret" type="password" autocomplete="new-password" maxlength="1024" required>
  </label>
  <button type="submit">Save and create MCP token</button>
</form>
${saved.url ? '<form action="/admin/disconnect" method="post"><p><button type="submit">Disconnect TOPdesk</button></p></form>' : ""}
<form action="/auth/logout" method="post"><p><button type="submit">Sign out</button></p></form>`, { status: error ? 400 : 200 });
}

function configFrom(form) {
  const url = URL.parse(form.get("url"));
  const name = url && tenantName(url.hostname.slice(0, -".topdesk.net".length));
  if (!name || url.href !== "https://" + name + ".topdesk.net/") return null;
  const id = form.get("id");
  const secret = form.get("secret");
  if (!id?.trim() || !secret?.trim() || id.length > 1024 || secret.length > 1024) return null;
  return { url: url.origin, id, secret };
}

const methods = new Map([
  ["/", ["GET"]], ["/auth/login", ["GET"]], ["/auth/callback", ["GET"]],
  ["/admin", ["GET", "POST"]], ["/admin/disconnect", ["POST"]], ["/auth/logout", ["POST"]]
]);

export async function handleSite(request, url, env) {
  const allowed = methods.get(url.pathname);
  if (!allowed) return new Response("Not found", { status: 404 });
  if (!allowed.includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: allowed.join(", ") } });
  }
  const ready = authReady(env, url.origin) && storageReady(env);
  if (url.pathname === "/") {
    return page("Home", `<h1>TOPdesk MCP</h1>
<p>Connect an MCP client to search TOPdesk and work with tickets, assets and reporting.</p>
<p>Point your client to <code>${escape(url.origin)}/mcp</code>.</p>
<p><a href="https://github.com/mia-cx/topdesk-mcp#connect">Read the connection guide</a></p>
<h2>For TOPdesk admins</h2>
<p>Save your TOPdesk OAuth application credentials and get a read-only MCP connection token.</p>
${ready ? '<p><a href="/admin">Open admin setup</a></p>' : "<p>Admin setup is not configured on this server.</p>"}`);
  }
  if (request.method === "POST" && request.headers.get("Origin") !== url.origin) {
    return notice("Forbidden", "Submit the form from this site.", { status: 403 });
  }
  if (!ready) return notice("Admin setup unavailable", "WorkOS and storage must be configured first.", { status: 503 });
  if (url.pathname === "/auth/login") {
    const { location, cookie } = await startSignIn(env);
    return redirect(location, [cookie]);
  }
  if (url.pathname === "/auth/callback") {
    const { status, cookies } = await finishSignIn(request, env, url.searchParams);
    if (status === 303) return redirect("/admin", cookies);
    if (status === 403) return notice("Admin access denied", "This WorkOS account is not an approved admin.", { status, cookies });
    return notice("Couldn't sign in", 'Try <a href="/auth/login">signing in with WorkOS</a> again.', { status, cookies });
  }
  if (url.pathname === "/auth/logout") return redirect("/", signOut());
  const session = await adminSession(request, env);
  if (!session) {
    if (request.method === "POST") return notice("Sign-in required", "Sign in before saving settings.", { status: 401 });
    return page("Sign in", '<h1>TOPdesk admin setup</h1><p><a href="/auth/login">Sign in with WorkOS</a></p><p><a href="/">Back to home</a></p>');
  }
  const store = connectionStore(env, session.user);
  if (url.pathname === "/admin/disconnect") {
    await store.remove();
    return redirect("/admin");
  }
  if (request.method === "GET") return dashboard(url.origin, (await store.details()) ?? undefined);
  const form = request.headers.get("Content-Type")?.split(";")[0] === "application/x-www-form-urlencoded"
    ? new URLSearchParams(await request.text()) : new URLSearchParams();
  const config = configFrom(form);
  if (!config) return dashboard(url.origin, (await store.details()) ?? undefined, undefined, true);
  return dashboard(url.origin, config, await store.save(session.user, config));
}
