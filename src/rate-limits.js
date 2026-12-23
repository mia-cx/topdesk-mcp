const seconds = 60;

/**
 * How many MCP requests and TOPdesk requests a connection may make per minute. A header token gets more,
 * because integrations, imports and other unattended work use it, often for a whole team at once.
 */
const allowances = {
  person: { requests: 120, calls: 300 },
  service: { requests: 300, calls: 1000 }
};

/**
 * Counts one use of `key` and says whether it stays within `limit` per minute. Cloudflare counts per
 * location and approximately, so this stops runaway clients and abuse but is no exact quota. Each limit is
 * a `LIMIT_<number>` binding in wrangler.jsonc; without the binding nothing is limited.
 */
async function within(env, limit, key) {
  const limiter = env["LIMIT_" + limit];
  return !limiter || (await limiter.limit({ key })).success;
}

// An application integration signs in at most once per MCP request. Those sign-ins are counted apart, because
// refusing one for too many TOPdesk requests would hide the real reason.
const isSignIn = url => new URL(url).pathname === "/oauth/token";

const tooMany = message => Response.json({ error: "rate_limited", message },
  { status: 429, headers: { "Retry-After": String(seconds), "Cache-Control": "no-store" } });

/** The answer to a sign-in, client registration or token request from an address that makes too many, or null. */
export async function limitSignIn(env, request, { pathname }) {
  // MCP clients such as claude.ai ask for tokens from a few shared addresses, on behalf of many people.
  const limit = pathname === "/oauth/token" ? 300 : 30;
  const allowed = await within(env, limit, "sign-in:" + pathname + ":" + request.headers.get("CF-Connecting-IP"));
  return allowed ? null : tooMany("Too many sign-in requests. Try again in a minute.");
}

/** Whether someone may make another change to their own account, so that nobody can keep guessing a code or password. */
export const accountChangeAllowed = (env, userId) => within(env, 30, "account:" + userId);

/**
 * The limits of one MCP connection. `actor` is who uses it (see `liveGrant` and `storedConnection`), or
 * null for direct TOPdesk credentials, which are limited per address. `refusal()` is the answer when it
 * makes too many MCP requests, or null, and `send` is `fetch` for TOPdesk, which answers 429 itself
 * instead of sending more than the connection may. A `certain` request always goes, because it completes
 * one that was already sent.
 */
export function connectionLimits(env, request, actor) {
  const { requests, calls } = allowances[actor && !actor.userId ? "service" : "person"];
  const key = actor ? [actor.orgId, actor.envId, actor.userId ?? "header-token"].join(":")
    : "direct:" + request.headers.get("CF-Connecting-IP");
  return {
    refusal: async () => await within(env, requests, "mcp:" + key) ? null
      : tooMany("Too many MCP requests. Try again in a minute."),
    send: async (url, init, { certain = false } = {}) => await (isSignIn(url)
      ? within(env, requests, "topdesk-sign-in:" + key)
      : within(env, calls, "topdesk:" + key)) || certain ? fetch(url, init)
      : tooMany("This connection made too many TOPdesk requests, so this one wasn't sent. Wait a minute, then fetch in bulk.")
  };
}
