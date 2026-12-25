import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { Miniflare, Response } from "miniflare";

export const origin = "https://fixture.invalid";
export const env = {
  WORKOS_API_KEY: "sk_test_fixture",
  WORKOS_CLIENT_ID: "client_fixture",
  WORKOS_REDIRECT_URI: origin + "/auth/callback",
  WORKOS_COOKIE_PASSWORD: "0123456789abcdef0123456789abcdef",
  TOPDESK_STORAGE_PASSWORD: "fedcba9876543210fedcba9876543210"
};

/**
 * In-memory WorkOS: users sign in with their key as the authorization code.
 * A user with `sso` signs in through an organisation, and `ssoOrganizations` has the IDs of those with SSO. `memberships` and `invitations` are exposed so tests
 * can accept invites, and `accounts` holds how each user signs in and the codes that were sent.
 */
export function fakeWorkos(people) {
  const users = structuredClone(people);
  const sessions = new Map();
  const accounts = Object.fromEntries(Object.values(users).map(({ id }) => [id, { password: null, twoStep: false, passkeys: [], codes: {} }]));
  const organizations = new Map();
  const memberships = new Map();
  const invitations = new Map();
  const ssoOrganizations = new Set();
  let nextId = 0;
  const id = prefix => prefix + "_" + String(++nextId).padStart(4, "0");
  const membership = (organization_id, user_id, role = "member") => {
    const record = { id: id("om"), organization_id, user_id, status: "active", role: { slug: role } };
    memberships.set(record.id, record);
    return record;
  };

  /** The Widgets API as one user. A proof only comes from a code sent to their current address, and only works for them. */
  function account(userId, query, input) {
    const user = Object.values(users).find(user => user.id === userId);
    const own = accounts[userId];
    const name = query.match(/^mutation.*?\{\s*(\w+)/s)?.[1];
    const send = to => { own.codes[to] = String(100000 + ++nextId); };
    const answer = (type, fields) => ({ [name]: { __typename: type, ...fields } });
    if (!name) {
      return {
        me: { firstName: user.firstName ?? null, lastName: null, passwordSet: Boolean(own.password), mfaEnabled: own.twoStep },
        authenticationSettings: { passwordAuthEnabled: true, mfaEnabled: true },
        passkeys: own.passkeys,
        sessions: [...sessions.values()].filter(session => session.userId === userId)
      };
    }
    if (name === "sendVerificationCode") {
      send(user.email);
      return answer("VerificationCodeSent", { authenticationChallengeId: "challenge-" + userId });
    }
    if (name === "verifyCurrentEmail") {
      const right = input.code === own.codes[user.email] && input.authenticationChallengeId === "challenge-" + userId;
      return right ? answer("CurrentEmailVerified", { elevatedAccessToken: "proof-" + userId }) : answer("VerificationCodeIncorrect");
    }
    if (name === "updateProfile") return Object.assign(user, input) && answer("ProfileUpdated");
    if (name === "updatePassword") {
      if (input.currentPassword !== own.password) return answer("IncorrectPassword");
      own.password = input.newPassword;
      return answer("PasswordUpdated");
    }
    if (name === "revokeSession") {
      if (sessions.get(input.sessionId)?.userId !== userId) return answer("SessionNotFound");
      sessions.delete(input.sessionId);
      return answer("SessionRevoked");
    }
    if (name === "revokeAllSessions") {
      for (const { id, userId: owner } of sessions.values()) if (owner === userId && id !== input.currentSessionId) sessions.delete(id);
      return answer("AllSessionsRevoked");
    }
    if (input.elevatedAccessToken !== "proof-" + userId) return answer("ElevatedAccessTokenInvalid");
    if (name === "sendEmailChange") {
      if (Object.values(users).some(({ email }) => email === input.newEmail)) return answer("EmailNotAvailable");
      own.newEmail = input.newEmail;
      send(input.newEmail);
      return answer("EmailChangeSent");
    }
    if (name === "confirmEmailChange") {
      if (input.code !== own.codes[own.newEmail]) return answer("EmailChangeCodeIncorrect");
      user.email = own.newEmail;
      return answer("EmailChangeConfirmed");
    }
    if (name === "createPassword") {
      if (input.password.length < 10) {
        return answer("PasswordPolicyViolation", { violations: [{ code: "password_too_short", minimumLength: 10 }] });
      }
      own.password = input.password;
      return answer("PasswordCreated");
    }
    if (name === "enrollTotp") {
      return answer("TotpFactor", { authenticationChallengeId: "app-" + userId, qrCode: "data:image/png;base64,iVBORw0KGgo=", secret: "JBSWY3DPEHPK3PXP" });
    }
    if (name === "verifyTotp") {
      if (input.code !== "123456" || input.authenticationChallengeId !== "app-" + userId) return answer("TotpVerificationFailed");
      own.twoStep = true;
      return answer("TotpVerified");
    }
    if (name === "removeMfaFactor") {
      own.twoStep = false;
      return answer("MfaFactorRemoved");
    }
    if (name === "deletePasskey") {
      own.passkeys = own.passkeys.filter(({ id }) => id !== input.passkeyId);
      return answer("PasskeyDeleted");
    }
    assert.fail("Unexpected account change: " + name);
  }

  async function handle(request, url) {
    this.asked++;
    if (this.failing) return new Response(null, { status: 500 });
    const { method } = request;
    if (url.pathname === "/user_management/authenticate") {
      const { code } = await request.json();
      const user = users[code];
      if (!user) return new Response(null, { status: 400 });
      const session = { id: id("session"), userId: user.id, userAgent: "Mozilla/5.0 (Windows NT 10.0) Firefox/140.0", createdAt: new Date().toISOString() };
      sessions.set(session.id, session);
      const access_token = ["e30", Buffer.from(JSON.stringify({ sub: user.id, sid: session.id })).toString("base64url"), "signature"].join(".");
      return Response.json({ user, access_token, authentication_method: user.sso ? "SSO" : "Password" });
    }
    if (url.pathname === "/client/graphql") {
      const userId = request.headers.get("authorization").match(/^Bearer widget-(user_\w+)$/)?.[1];
      const { query, variables } = await request.json();
      this.queries.push(query);
      return Response.json({ data: account(userId, query, variables?.input) });
    }
    assert.equal(request.headers.get("authorization"), "Bearer " + env.WORKOS_API_KEY);
    const [area, resource, recordId, action] = url.pathname.slice(1).split("/");
    const body = method === "POST" || method === "PUT" ? await request.json().catch(() => ({})) : null;
    if (url.pathname === "/widgets/token") return Response.json({ token: "widget-" + body.user_id }, { status: 201 });
    if (area === "connections") {
      const on = ssoOrganizations.has(url.searchParams.get("organization_id"));
      return Response.json({ data: [{ state: "draft" }, ...(on ? [{ state: "active" }] : [])], list_metadata: {} });
    }
    if (area === "organizations") {
      if (method === "POST") {
        const org = { id: id("org"), name: body.name };
        organizations.set(org.id, org);
        return Response.json(org);
      }
      const org = organizations.get(resource);
      if (!org) return new Response(null, { status: 404 });
      if (method === "PUT") return Response.json(Object.assign(org, { name: body.name }));
      if (method === "DELETE") {
        organizations.delete(resource);
        for (const member of memberships.values()) {
          if (member.organization_id === resource) memberships.delete(member.id);
        }
        return new Response(null, { status: 204 });
      }
    }
    if (resource === "organization_memberships") {
      if (method === "POST") {
        assert.ok(organizations.has(body.organization_id));
        return Response.json(membership(body.organization_id, body.user_id, body.role_slug));
      }
      if (method === "PUT") {
        const member = memberships.get(recordId);
        member.role = { slug: body.role_slug };
        return Response.json(member);
      }
      if (method === "DELETE") {
        if (this.failRemovals) return new Response(null, { status: 500 });
        assert.ok(memberships.delete(recordId));
        return new Response(null, { status: 204 });
      }
      const data = [...memberships.values()].map(member => ({
        ...member, organization_name: organizations.get(member.organization_id)?.name
      })).filter(member => ["user_id", "organization_id"]
        .every(key => !url.searchParams.has(key) || url.searchParams.get(key) === member[key]));
      return Response.json({ data, list_metadata: {} });
    }
    if (resource === "users" && !recordId) {
      const inside = [...memberships.values()].filter(member => member.organization_id === url.searchParams.get("organization_id"));
      return Response.json({ data: Object.values(users).filter(({ id }) => inside.some(member => member.user_id === id)), list_metadata: {} });
    }
    if (resource === "users") return Response.json(Object.values(users).find(user => user.id === recordId));
    if (resource === "invitations") {
      if (action === "revoke") {
        invitations.get(recordId).state = "revoked";
        return Response.json(invitations.get(recordId));
      }
      if (method === "POST") {
        const invitation = { ...body, id: id("invitation"), state: "pending" };
        invitations.set(invitation.id, invitation);
        return Response.json(invitation);
      }
      return Response.json({ data: [...invitations.values()]
        .filter(invite => invite.organization_id === url.searchParams.get("organization_id")) });
    }
    assert.fail("Unexpected WorkOS request: " + method + " " + url.href);
  }

  return {
    /** How many requests WorkOS got. */
    asked: 0,
    /** Set to make every WorkOS request fail. */
    failing: false,
    /** Set to make WorkOS refuse to delete memberships. */
    failRemovals: false,
    /** What was asked from the Widgets API. */
    queries: [],
    organizations, memberships, invitations, ssoOrganizations, users, sessions, accounts, handle,
    /** Accepts a pending invite the way AuthKit would. */
    accept(email) {
      const invitation = [...invitations.values()].find(invite => invite.email === email && invite.state === "pending");
      const user = Object.values(users).find(candidate => candidate.email === email);
      invitation.state = "accepted";
      return membership(invitation.organization_id, user.id, invitation.role_slug);
    }
  };
}

/**
 * Stands in for the embedding model. Texts about the same topic get similar vectors, in either language and
 * with different words. Runs inside the fake AI Worker too, so it can't use anything from this module.
 */
export function embed(text) {
  const topics = [["wachtwoord", "password", "inloggen", "account"], ["printer", "print", "paper", "papier"],
    ["outlook", "mail", "mailbox"], ["vpn", "thuiswerken", "remote"], ["salary", "salaris", "loon"]];
  const vector = Array(1024).fill(0);
  for (const word of text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)) {
    const topic = topics.findIndex(words => words.includes(word));
    const hash = [...word].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 1000, 7);
    if (topic < 0) vector[24 + hash] += 0.15;
    else vector[topic] += 1;
  }
  return vector;
}

const fakeAi = `
  import { WorkerEntrypoint } from "cloudflare:workers";
  ${embed}
  export class Ai extends WorkerEntrypoint {
    run(model, { text }) {
      if (model !== "@cf/baai/bge-m3") throw new Error("Unexpected model " + model);
      if (text.includes("break the model")) throw new Error("The model is broken");
      return { shape: [text.length, 1024], data: text.map(embed) };
    }
  }
  export default {};`;

/** Runs the built Worker with WorkOS faked, every other outbound request sent to `topdesk`, and `extraEnv` added to its vars. */
export function startWorker(t, workos, topdesk, extraEnv = {}) {
  const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
  const modules = { "worker.js": { type: "esm", contents: readFileSync(".scratch/dist/worker.js", "utf8") } };
  for (const file of readdirSync(".scratch/dist")) {
    if (file.endsWith(".gz")) modules[file] = { type: "data", contents: readFileSync(".scratch/dist/" + file) };
  }
  // The limits of the deployed Worker, with counters of its own per test.
  const limits = Object.fromEntries(config.env.staging.ratelimits
    .map(({ name, namespace_id, simple }) => [name, { type: "rate-limit", namespace: namespace_id, simple }]));
  const values = Object.fromEntries(Object.entries({ ...env, ...extraEnv }).map(([key, value]) => [key, { type: "text", value }]));
  const runtime = new Miniflare({
    unsafeInspectDurableObjects: true,
    workers: [{
      config: {
        name: config.name,
        compatibilityDate: config.compatibility_date,
        compatibilityFlags: config.compatibility_flags,
        manifest: { mainModule: "worker.js", modules },
        exports: { TopdeskConnection: { type: "durable-object", storage: "sqlite" } },
        env: {
          ...values,
          LOADER: { type: "worker-loader" },
          ...limits,
          AI: { type: "worker", worker: "fake-ai", exportName: "Ai" },
          TOPDESK_CONNECTIONS: { type: "durable-object", worker: config.name, exportName: "TopdeskConnection" }
        }
      },
      dev: {
        outboundService: {
          type: "fetcher",
          handler(request) {
            const url = new URL(request.url);
            return url.origin === "https://api.workos.com" ? workos.handle(request, url) : topdesk(request, url);
          }
        }
      }
    }, {
      config: {
        name: "fake-ai",
        compatibilityDate: config.compatibility_date,
        manifest: { mainModule: "ai.js", modules: { "ai.js": { type: "esm", contents: fakeAi } } },
        exports: { Ai: { type: "worker" } }
      }
    }]
  });
  t.after(() => runtime.dispose());

  const request = (path, options = {}) => runtime.dispatchFetch(origin + path, { redirect: "manual", ...options });
  const cookie = (response, name) => response.headers.getSetCookie()
    .find(value => value.startsWith(name + "="))?.split(";")[0];

  return {
    runtime,
    request,
    cookie,
    /** Signs in through AuthKit and returns the session cookie and where the callback redirects. */
    async signIn(code, next) {
      const start = await request("/auth/login" + (next ? "?next=" + next : ""));
      const state = new URL(start.headers.get("location")).searchParams.get("state");
      const callback = await request("/auth/callback?code=" + code + "&state=" + state, {
        headers: { Cookie: cookie(start, "__Host-topdesk-flow") }
      });
      assert.equal(callback.status, 303);
      return { session: cookie(callback, "__Host-topdesk-session"), location: callback.headers.get("location") };
    },
    /** Submits a dashboard form as the signed-in user. */
    post(path, session, fields, from = origin) {
      return request(path, {
        method: "POST",
        headers: { Accept: "text/html", Origin: from, Cookie: session ?? "" },
        body: new URLSearchParams(fields)
      });
    },
    async page(path, session) {
      const response = await request(path, { headers: { Cookie: session } });
      return { status: response.status, html: await response.text() };
    }
  };
}
