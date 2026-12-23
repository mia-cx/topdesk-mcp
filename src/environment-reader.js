import { lookup } from "./catalog.js";
import { createClient } from "./client.js";
import { connectionAccess } from "./scopes.js";
import { clientConfig, isShared } from "./worker-connections.js";

const allows = (access, { operation }) => access.allows(operation, lookup(operation).family);

/** The sign-in methods of the environment at `host`, and a `version` that changes when an admin changes what they are or may do. */
export async function methodsAt(store, host) {
  const methods = (await store.listMethods()).filter(method => method.host === host);
  return { methods, version: JSON.stringify(methods.map(({ envId, id, version, scopes }) => [envId, id, version, scopes])) };
}

/**
 * Reads TOPdesk for the dashboard with the sign-in methods that have a scope for it, a user-delegated one as the
 * admin `userId`. `store` and `sessions` are the organisation's own.
 */
export async function environmentReader(store, sessions, methods, userId) {
  const clients = await Promise.all(methods.map(method => methodClient(store, sessions, method, userId)));
  return {
    /** Whether there's a method to ask with now. */
    canAsk: request => clients.some(({ own, call }) => call && allows(own, request)),
    /** Asks with one method after another until TOPdesk answers. Returns that answer, false if it refused all, or null if that's unknown. */
    async ask(request, signal) {
      const able = clients.filter(({ access }) => allows(access, request));
      let sure = true;
      for (const { call, shared } of able) {
        const status = await call?.(request, signal).then(answer => answer.ok ? answer : answer.status, error => {
          console.warn("Reading TOPdesk for the dashboard failed: " + error.message);
          return null;
        });
        if (typeof status === "object" && status) return status;
        // The admin may not see what a member can. With any other answer, it may still be there.
        if (status !== 404 && !(shared && [401, 403].includes(status))) sure = false;
      }
      return sure ? false : null;
    }
  };
}

/** What a method can do: `access` for any member, `own` for this admin, with a `call` if it can be tried now. */
async function methodClient(store, sessions, { envId, mode }, userId) {
  const shared = isShared(mode);
  const credentials = await store.credentials(envId);
  if (!credentials) return { access: { allows: () => false } };
  const [{ session }, apiToken] = shared ? [{}, null]
    : await Promise.all([sessions.topdeskSession(envId, userId), store.getApiToken(envId, userId)]);
  const config = clientConfig(credentials, { session, apiToken });
  const own = connectionAccess(config);
  // Members can have an API token when the admin doesn't.
  const access = shared ? own : connectionAccess({ ...config, TOPDESK_API_KEY: "any" });
  const client = createClient(config);
  return { shared, access, own, call: shared || session ? async (request, signal) =>
    allows(own, request) ? client(request, signal) : { ok: false, status: null } : null };
}
