const defaultLifetime = 3600;
const maxLifetime = 86400;

/** How many seconds an access token lasts, from TOPdesk's `expires_in`. */
export function clampLifetime(expiresIn) {
  return Number.isFinite(expiresIn) && expiresIn > 0
    ? Math.min(Math.floor(expiresIn), maxLifetime)
    : defaultLifetime;
}

/** The scopes TOPdesk granted, space separated. Empty for an integration without scopes, null when unsaid. */
export const grantedScope = data => typeof data.scope === "string" ? data.scope : null;

/** Asks TOPdesk for tokens as the integration in `credentials`. Without an answer, `status` is 0. */
export async function exchangeTopdeskToken(credentials, params) {
  try {
    const response = await fetch(new URL("/oauth/token", credentials.url), {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...params, client_id: credentials.id, client_secret: credentials.secret })
    });
    const data = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}
