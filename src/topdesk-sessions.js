import { Fault } from "./fault.js";
import { clampLifetime, exchangeTopdeskToken, grantedScope } from "./topdesk-oauth.js";

// Renew this long before the access token expires, so that it lasts for the request it's for.
const renewLeewayMs = 60_000;

/**
 * Keeps members' TOPdesk sessions going. TOPdesk's access tokens last 15 minutes, and the refresh token that
 * renews one can stop working once it's used. So requests that arrive together share one renewal, which is
 * why this runs in the organisation's Durable Object. `store` is its `TopdeskConnectionStore`.
 */
export class TopdeskSessions {
  #renewals = new Map();

  constructor(store) {
    this.store = store;
  }

  /**
   * A member's TOPdesk session for a user-delegated method, renewed if needed. Returns `{ session }`, or
   * `{ problem }`: "ended" when they have to connect TOPdesk again, "unavailable" when TOPdesk couldn't renew it now.
   */
  async topdeskSession(envId, userId) {
    const session = await this.store.getUserToken(envId, userId);
    if (!session) return { problem: "ended" };
    if (session.expiresAt > Date.now() + renewLeewayMs) return { session };
    const key = envId + ":" + userId;
    if (!this.#renewals.has(key)) {
      this.#renewals.set(key, this.#renew(envId, userId).finally(() => this.#renewals.delete(key)));
    }
    return this.#renewals.get(key);
  }

  async #renew(envId, userId) {
    // Read again, because another renewal can have ended since the caller looked.
    const [session, credentials] = await Promise.all([this.store.getUserToken(envId, userId), this.store.credentials(envId)]);
    if (!session || !credentials) return { problem: "ended" };
    const { sessionId, refreshToken, expiresAt, scope, tenantUrl } = session;
    if (expiresAt > Date.now() + renewLeewayMs) return { session };
    const { ok, status, data } = refreshToken
      ? await exchangeTopdeskToken(credentials, { grant_type: "refresh_token", refresh_token: refreshToken })
      : { ok: false };
    if (ok && typeof data?.access_token === "string" && data.access_token) {
      const renewed = {
        sessionId,
        accessToken: data.access_token,
        refreshToken: typeof data.refresh_token === "string" && data.refresh_token ? data.refresh_token : refreshToken,
        scope: grantedScope(data) ?? scope,
        expiresAt: Date.now() + clampLifetime(Number(data.expires_in)) * 1000,
        tenantUrl
      };
      if (await this.store.updateUserToken(envId, userId, sessionId, renewed)) return { session: renewed };
      return this.#replacement(envId, userId);
    }
    if (expiresAt > Date.now()) return { session };
    const refused = (status === 400 || status === 401) && data?.error === "invalid_grant";
    if (refreshToken) console.error(new Fault(refused ? "TOPdesk ended a member's session" : "TOPdesk didn't renew a member's session", { status }));
    if (refreshToken && !refused) return { problem: "unavailable" };
    if (await this.store.deleteUserToken(envId, userId, sessionId)) return { problem: "ended" };
    return this.#replacement(envId, userId);
  }

  /** The session of a member who connected TOPdesk again, or disconnected it, during a renewal. */
  async #replacement(envId, userId) {
    const session = await this.store.getUserToken(envId, userId);
    return session ? { session } : { problem: "ended" };
  }
}
