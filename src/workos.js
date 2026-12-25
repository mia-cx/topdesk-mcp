import { base64url, digest, open, randomToken, seal } from "./sealed.js";

const flowCookie = "__Host-topdesk-flow";
const sessionCookie = "__Host-topdesk-session";
export const sessionSeconds = 3600;
const api = "https://api.workos.com/";
const workos = api + "user_management/";
const userId = /^user_[a-z0-9]{1,64}$/i;
export const orgId = /^org_[a-z0-9]{1,64}$/i;
const memberships = "user_management/organization_memberships";
const invitations = "user_management/invitations";

/** Asks WorkOS with the API key, or as one user with their `token`. */
export async function workosRequest(env, path, { method = "GET", body, allowMissing = false, token = env.WORKOS_API_KEY } = {}) {
  const response = await fetch(api + path, {
    method, redirect: "manual", signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: "Bearer " + token,
      ...(body && { "Content-Type": "application/json" })
    },
    body: body && JSON.stringify(body)
  });
  if ((allowMissing && response.status === 404) || response.status === 204) return null;
  if (!response.ok) throw new Error("WorkOS request failed: " + response.status);
  if (method === "DELETE") return null;
  return response.json();
}

async function list(env, path, filters) {
  const params = new URLSearchParams({ ...filters, limit: "100" });
  const data = [];
  do {
    const page = await workosRequest(env, path + "?" + params);
    data.push(...page.data);
    if (!page.list_metadata?.after) return data;
    params.set("after", page.list_metadata.after);
  } while (true);
}

/** Membership roles defined in the WorkOS environment. Admins manage an organisation; members use it. */
export const roles = ["admin", "member"];

export function createOrganization(env, name) {
  return workosRequest(env, "organizations", { method: "POST", body: { name } });
}

export function renameOrganization(env, id, name) {
  return workosRequest(env, "organizations/" + encodeURIComponent(id), { method: "PUT", body: { name } });
}

export function deleteOrganization(env, id) {
  return workosRequest(env, "organizations/" + encodeURIComponent(id), { method: "DELETE", allowMissing: true });
}

export function createMembership(env, organizationId, userId, role) {
  return workosRequest(env, memberships, {
    method: "POST", body: { organization_id: organizationId, user_id: userId, role_slug: role }
  });
}

export function updateMembershipRole(env, membershipId, role) {
  return workosRequest(env, memberships + "/" + encodeURIComponent(membershipId), {
    method: "PUT", body: { role_slug: role }
  });
}

/** Active memberships matching `filters`, each with a `role` of "admin" or "member". */
async function activeMemberships(env, filters) {
  const data = await list(env, memberships, { ...filters, statuses: "active" });
  return data
    .filter(member => member.status === "active" &&
      Object.entries(filters).every(([key, value]) => member[key] === value))
    .map(member => ({ ...member, role: member.role?.slug === "admin" ? "admin" : "member" }));
}

export function listUserMemberships(env, userId) {
  return activeMemberships(env, { user_id: userId });
}

export function listOrgMemberships(env, organizationId) {
  return activeMemberships(env, { organization_id: organizationId });
}

/** The user's active membership in one organisation, or null. */
export async function getMembership(env, userId, organizationId) {
  if (!orgId.test(organizationId ?? "")) return null;
  const [member] = await activeMemberships(env, { user_id: userId, organization_id: organizationId });
  return member ?? null;
}

export function deleteMembership(env, membershipId) {
  return workosRequest(env, memberships + "/" + encodeURIComponent(membershipId), { method: "DELETE" });
}

export async function getUser(env, userId) {
  try {
    return await workosRequest(env, "user_management/users/" + encodeURIComponent(userId));
  } catch {
    return null;
  }
}

/** Everyone in an organisation, each with an `id` and `email`. */
export function listOrgUsers(env, organizationId) {
  return list(env, "user_management/users", { organization_id: organizationId });
}

export function sendInvitation(env, organizationId, email, inviterUserId, role) {
  return workosRequest(env, invitations, {
    method: "POST", body: { email, organization_id: organizationId, inviter_user_id: inviterUserId, role_slug: role }
  });
}

export async function listInvitations(env, organizationId) {
  const data = await list(env, invitations, { organization_id: organizationId });
  return data.filter(invitation => invitation.state === "pending" && invitation.organization_id === organizationId);
}

export function revokeInvitation(env, invitationId) {
  return workosRequest(env, invitations + "/" + encodeURIComponent(invitationId) + "/revoke", { method: "POST" });
}

export function authReady(env, origin) {
  const redirect = URL.parse(env.WORKOS_REDIRECT_URI);
  return Boolean(env.WORKOS_API_KEY && env.WORKOS_CLIENT_ID && env.WORKOS_COOKIE_PASSWORD?.length >= 32 &&
    redirect && redirect.href === origin + "/auth/callback" &&
    (redirect.protocol === "https:" || ["localhost", "127.0.0.1"].includes(redirect.hostname)));
}

function readCookie(request, name) {
  return request.headers.get("Cookie")?.split(";").map(item => item.trim())
    .find(item => item.startsWith(name + "="))?.slice(name.length + 1);
}

function cookie(name, value, maxAge) {
  return name + "=" + value + "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" + maxAge;
}

async function read(request, env, name) {
  const data = await open(env.WORKOS_COOKIE_PASSWORD, name, readCookie(request, name));
  return data?.expires > Date.now() ? data : null;
}

async function issue(env, name, data, maxAge) {
  const value = await seal(env.WORKOS_COOKIE_PASSWORD, name, { ...data, expires: Date.now() + maxAge * 1000 });
  return cookie(name, value, maxAge);
}

export async function startSignIn(env, returnTo = "/orgs") {
  const safeReturnTo = returnTo === "/oauth/authorize" ? "/oauth/authorize" : "/orgs";
  const state = randomToken();
  const verifier = randomToken();
  const url = new URL(workos + "authorize");
  url.search = new URLSearchParams({
    provider: "authkit", response_type: "code", client_id: env.WORKOS_CLIENT_ID,
    redirect_uri: env.WORKOS_REDIRECT_URI, state, code_challenge: base64url(await digest(verifier)),
    code_challenge_method: "S256"
  });
  return { location: url.href, cookie: await issue(env, flowCookie, { state, verifier, returnTo: safeReturnTo }, 600) };
}

/**
 * The organisation whose own SSO signed this user in, or null when that isn't certain. WorkOS doesn't say whose
 * connection was used, so it's only certain when just one of their organisations has SSO.
 */
async function ssoOrganization(env, userId) {
  const members = await listUserMemberships(env, userId);
  const withSso = await Promise.all(members.map(async ({ organization_id: id }) => {
    const connections = await list(env, "connections", { organization_id: id });
    return connections.some(({ state }) => state === "active") ? id : null;
  }));
  const [only, ...others] = withSso.filter(Boolean);
  return only && !others.length ? only : null;
}

/** The WorkOS session an access token is for. It comes from WorkOS itself, so its signature needs no check. */
function sessionId(accessToken) {
  try {
    return JSON.parse(Buffer.from(accessToken.split(".")[1], "base64url").toString()).sid ?? null;
  } catch {
    return null;
  }
}

export async function finishSignIn(request, env, params) {
  const flow = await read(request, env, flowCookie);
  const cookies = [cookie(flowCookie, "", 0)];
  const code = params.get("code");
  if (!flow || params.get("state") !== flow.state || !code || params.has("error")) {
    return { status: 400, cookies };
  }
  let user, method, sid, ssoOrg;
  try {
    const response = await fetch(workos + "authenticate", {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code", client_id: env.WORKOS_CLIENT_ID, client_secret: env.WORKOS_API_KEY,
        code, code_verifier: flow.verifier
      })
    });
    if (!response.ok) return { status: 502, cookies };
    const answer = await response.json();
    ({ user, authentication_method: method } = answer);
    sid = sessionId(answer.access_token);
    if (typeof user?.id !== "string" || !userId.test(user.id)) {
      return { status: 403, cookies };
    }
    ssoOrg = method === "SSO" ? await ssoOrganization(env, user.id) : null;
  } catch {
    return { status: 502, cookies };
  }
  cookies.push(await issue(env, sessionCookie, { user: user.id, sid, sso: method === "SSO", ssoOrg }, sessionSeconds));
  const returnTo = flow.returnTo === "/oauth/authorize" ? "/oauth/authorize" : "/orgs";
  return { status: 303, cookies, returnTo, user: user.id };
}

/** The object that keeps what's known about a user or organisation, see `WorkosCopy`. */
export const copyOf = (env, id) => env.TOPDESK_CONNECTIONS.getByName("workos:" + id);

/**
 * Who is signed in: their `user` ID, the `sid` of their WorkOS session, whether they signed in through an
 * organisation (`sso`) and which one, if that's certain (`ssoOrg`). Null when they aren't, or when they ended this session from another one.
 */
export async function userSession(request, env) {
  const session = await read(request, env, sessionCookie);
  // Cookies from before these sessions had an ID can't be ended from another browser.
  if (typeof session?.user !== "string" || !userId.test(session.user) || session.sid === undefined) return null;
  const startedAt = session.expires - sessionSeconds * 1000;
  return await copyOf(env, session.user).sessionEnded(session.sid, startedAt) ? null : session;
}

export function signOut() {
  return [cookie(sessionCookie, "", 0), cookie(flowCookie, "", 0)];
}
