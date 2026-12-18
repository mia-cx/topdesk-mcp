import { base64url, digest, open, randomToken, seal } from "./sealed.js";

const flowCookie = "__Host-topdesk-flow";
const sessionCookie = "__Host-topdesk-admin";
const api = "https://api.workos.com/";
const workos = api + "user_management/";
const userId = /^user_[a-z0-9]{1,64}$/i;
export const orgId = /^org_[a-z0-9]{1,64}$/i;
const memberships = "user_management/organization_memberships";
const invitations = "user_management/invitations";

async function workosRequest(env, path, { method = "GET", body, allowMissing = false } = {}) {
  const response = await fetch(api + path, {
    method, redirect: "manual", signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: "Bearer " + env.WORKOS_API_KEY,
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
  const params = new URLSearchParams(filters);
  const data = [];
  do {
    const page = await workosRequest(env, path + "?" + params);
    data.push(...page.data);
    if (!page.list_metadata?.after) return data;
    params.set("after", page.list_metadata.after);
  } while (true);
}

export function createOrganization(env, name) {
  return workosRequest(env, "organizations", { method: "POST", body: { name } });
}

export function deleteOrganization(env, id) {
  return workosRequest(env, "organizations/" + encodeURIComponent(id), { method: "DELETE", allowMissing: true });
}

export function createMembership(env, organizationId, userId) {
  return workosRequest(env, memberships, { method: "POST", body: { organization_id: organizationId, user_id: userId } });
}

export async function listUserMemberships(env, userId) {
  const data = await list(env, memberships, { user_id: userId, statuses: "active" });
  return data.filter(member => member.status === "active" && member.user_id === userId);
}

export async function listOrgMemberships(env, organizationId) {
  const data = await list(env, memberships, { organization_id: organizationId, statuses: "active" });
  return data.filter(member => member.status === "active" && member.organization_id === organizationId);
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

export function sendInvitation(env, organizationId, email, inviterUserId) {
  return workosRequest(env, invitations, {
    method: "POST", body: { email, organization_id: organizationId, inviter_user_id: inviterUserId }
  });
}

export async function listInvitations(env, organizationId) {
  const data = await list(env, invitations, { organization_id: organizationId });
  return data.filter(invitation => invitation.state === "pending" && invitation.organization_id === organizationId);
}

export function revokeInvitation(env, invitationId) {
  return workosRequest(env, invitations + "/" + encodeURIComponent(invitationId) + "/revoke", { method: "POST" });
}

export function isAdmin(env, id) {
  return typeof id === "string" && userId.test(id) &&
    (env.WORKOS_ADMIN_USER_IDS ?? "").split(",").some(value => value.trim() === id);
}

export function authReady(env, origin) {
  const redirect = URL.parse(env.WORKOS_REDIRECT_URI);
  return Boolean(env.WORKOS_API_KEY && env.WORKOS_CLIENT_ID && env.WORKOS_COOKIE_PASSWORD?.length >= 32 &&
    env.WORKOS_ADMIN_USER_IDS?.split(",").some(id => userId.test(id.trim())) &&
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

export async function startSignIn(env, returnTo = "/admin") {
  const safeReturnTo = returnTo === "/oauth/authorize" ? "/oauth/authorize" : "/admin";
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

export async function finishSignIn(request, env, params) {
  const flow = await read(request, env, flowCookie);
  const cookies = [cookie(flowCookie, "", 0)];
  const code = params.get("code");
  if (!flow || params.get("state") !== flow.state || !code || params.has("error")) {
    return { status: 400, cookies };
  }
  let user;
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
    ({ user } = await response.json());
    if (typeof user?.id !== "string" || !userId.test(user.id) ||
      (!isAdmin(env, user.id) && !(await listUserMemberships(env, user.id)).length)) {
      return { status: 403, cookies };
    }
  } catch {
    return { status: 502, cookies };
  }
  cookies.push(await issue(env, sessionCookie, {
    user: user.id, email: typeof user.email === "string" ? user.email.toLowerCase() : null
  }, 3600));
  const returnTo = flow.returnTo === "/oauth/authorize" ? "/oauth/authorize" : "/admin";
  return { status: 303, cookies, returnTo };
}

export async function adminSession(request, env) {
  const session = await read(request, env, sessionCookie);
  return typeof session?.user === "string" && userId.test(session.user) ? session : null;
}

export function signOut() {
  return [cookie(sessionCookie, "", 0), cookie(flowCookie, "", 0)];
}
