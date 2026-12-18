import { base64url, digest, open, randomToken, seal } from "./sealed.js";

const flowCookie = "__Host-topdesk-flow";
const sessionCookie = "__Host-topdesk-admin";
const workos = "https://api.workos.com/user_management/";
const userId = /^user_[a-z0-9]{1,64}$/i;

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

export async function startSignIn(env) {
  const state = randomToken();
  const verifier = randomToken();
  const url = new URL(workos + "authorize");
  url.search = new URLSearchParams({
    provider: "authkit", response_type: "code", client_id: env.WORKOS_CLIENT_ID,
    redirect_uri: env.WORKOS_REDIRECT_URI, state, code_challenge: base64url(await digest(verifier)),
    code_challenge_method: "S256"
  });
  return { location: url.href, cookie: await issue(env, flowCookie, { state, verifier }, 600) };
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
  } catch {
    return { status: 502, cookies };
  }
  if (!isAdmin(env, user?.id)) return { status: 403, cookies };
  cookies.push(await issue(env, sessionCookie, { user: user.id }, 3600));
  return { status: 303, cookies };
}

export async function adminSession(request, env) {
  const session = await read(request, env, sessionCookie);
  return isAdmin(env, session?.user) ? session : null;
}

export function signOut() {
  return [cookie(sessionCookie, "", 0), cookie(flowCookie, "", 0)];
}
