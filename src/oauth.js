import { timingSafeEqual } from "node:crypto";
import { base64url, digest, open, randomToken, seal } from "./sealed.js";
import { reportFor, stopReports } from "./monitoring.js";
import { apiTokenScopes } from "./scopes.js";
import { clientConfig, environmentId, isShared, orgStore, storageReady } from "./worker-connections.js";
import { getMembership, orgId as orgIdPattern, userSession } from "./workos.js";

const flowCookie = "__Host-topdesk-oauth";
const topdeskConnectCookie = "__Host-topdesk-connect";
const dcrClientPrefix = "dcr_";
const accessTokenPrefix = "tdm_";
const refreshTokenPrefix = "tdr_";
const authCodeMaxAge = 120;
const flowMaxAge = 600;
const accessTokenMaxAge = 3600;
const refreshTokenMaxAge = 30 * 24 * 3600;
const topdeskRefreshLeewayMs = 60_000;
const maxCimdBytes = 65536;
const maxDcrBytes = 16384;
const defaultScope = "topdesk";
const allowedGrantTypes = new Set(["authorization_code", "refresh_token"]);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, MCP-Protocol-Version"
};

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...corsHeaders,
      ...extraHeaders
    }
  });
}

function oauthError(error, description, status = 400, extraHeaders = {}) {
  return json({ error, ...(description && { error_description: description }) }, status, extraHeaders);
}

export function oauthPreflight() {
  return new Response(null, { status: 204, headers: corsHeaders });
}

export function protectedResourceMetadata(origin) {
  return json({
    resource: origin + "/mcp",
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: [defaultScope]
  }, 200, { "Cache-Control": "public, max-age=300" });
}

export function authorizationServerMetadata(origin) {
  return json({
    issuer: origin,
    authorization_endpoint: origin + "/oauth/authorize",
    token_endpoint: origin + "/oauth/token",
    registration_endpoint: origin + "/oauth/register",
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [defaultScope],
    client_id_metadata_document_supported: true
  }, 200, { "Cache-Control": "public, max-age=300" });
}

export function unauthorizedResponse(origin, error) {
  const parts = [`resource_metadata="${origin}/.well-known/oauth-protected-resource"`];
  if (error) parts.push(`error="${error}"`);
  return new Response(null, {
    status: 401,
    headers: {
      "Cache-Control": "no-store",
      "WWW-Authenticate": "Bearer " + parts.join(", ")
    }
  });
}

function isIpv4Literal(host) {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
}

function isPrivateOrLocalHost(host) {
  const lower = host.toLowerCase();
  if (lower === "localhost" || lower.endsWith(".localhost") || lower.endsWith(".local") ||
      lower.endsWith(".internal") || lower.endsWith(".invalid")) return true;
  if (lower.startsWith("[") || lower.includes(":")) return true;
  if (isIpv4Literal(lower)) return true;
  return false;
}

export function isValidRedirectUri(value) {
  if (typeof value !== "string" || value.length > 2048) return false;
  const url = URL.parse(value);
  if (!url || url.hash) return false;
  if (url.protocol === "https:") return Boolean(url.hostname);
  if (url.protocol === "http:") {
    return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  }
  if (/^[a-z][a-z0-9+.-]*:$/.test(url.protocol)) {
    return !["javascript:", "data:", "file:", "blob:", "vbscript:"].includes(url.protocol);
  }
  return false;
}

export function parseCimdUrl(clientId, serverOrigin) {
  if (typeof clientId !== "string" || clientId.length > 2048) return null;
  const url = URL.parse(clientId);
  if (!url || url.protocol !== "https:") return null;
  if (url.username || url.password || url.hash) return null;
  if (!url.pathname || url.pathname === "/") return null;
  if (serverOrigin && url.origin === serverOrigin) return null;
  if (isPrivateOrLocalHost(url.hostname)) return null;
  return url;
}

function parseGrantTypes(raw) {
  if (raw === undefined) return ["authorization_code", "refresh_token"];
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 8) return null;
  // Clients list every grant they can use, such as Claude's jwt-bearer; keep the ones this server issues.
  const seen = new Set(raw.filter(grant => allowedGrantTypes.has(grant)));
  if (!seen.has("authorization_code")) return null;
  return [...seen];
}

function clientStore(env, clientId) {
  return env.TOPDESK_CONNECTIONS.getByName("oauth-client:" + clientId);
}

async function fetchCimdClient(url, clientId) {
  let response;
  try {
    response = await fetch(url.href, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
      headers: { Accept: "application/json" }
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  const contentLength = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxCimdBytes) return null;
  const text = await response.text();
  if (text.length > maxCimdBytes) return null;
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    return null;
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return null;
  if (doc.client_id !== clientId) return null;
  if (!Array.isArray(doc.redirect_uris) || doc.redirect_uris.length === 0 || doc.redirect_uris.length > 20) return null;
  if (!doc.redirect_uris.every(isValidRedirectUri)) return null;
  const authMethod = doc.token_endpoint_auth_method ?? "none";
  if (authMethod !== "none") return null;
  const grantTypes = parseGrantTypes(doc.grant_types);
  if (!grantTypes) return null;
  const clientName = typeof doc.client_name === "string" && doc.client_name.trim()
    ? doc.client_name.trim().slice(0, 120)
    : url.hostname;
  return {
    clientId: doc.client_id,
    clientName,
    redirectUris: doc.redirect_uris,
    authMethod: "none",
    grantTypes,
    kind: "cimd"
  };
}

export async function resolveClient(env, clientId, serverOrigin) {
  if (typeof clientId !== "string" || !clientId) return null;
  if (clientId.startsWith("https://")) {
    const url = parseCimdUrl(clientId, serverOrigin);
    return url ? fetchCimdClient(url, clientId) : null;
  }
  if (/^dcr_[a-zA-Z0-9_-]{20,64}$/.test(clientId) && storageReady(env)) {
    const record = await clientStore(env, clientId).getOAuthClient();
    if (!record || record.clientId !== clientId) return null;
    return {
      ...record,
      grantTypes: Array.isArray(record.grantTypes) ? record.grantTypes : ["authorization_code", "refresh_token"],
      kind: "dcr"
    };
  }
  return null;
}

export async function handleRegister(request, env) {
  if (request.method === "OPTIONS") return oauthPreflight();
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST, OPTIONS" } });
  if (!storageReady(env)) return oauthError("server_error", "OAuth storage unavailable", 503);
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxDcrBytes) {
    return oauthError("invalid_client_metadata", "Registration payload too large");
  }
  const text = await request.text();
  if (text.length > maxDcrBytes) return oauthError("invalid_client_metadata", "Registration payload too large");
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return oauthError("invalid_client_metadata", "Expected JSON body");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return oauthError("invalid_client_metadata", "Expected JSON object");
  }
  const redirectUris = body.redirect_uris;
  if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > 20 ||
      !redirectUris.every(isValidRedirectUri)) {
    return oauthError("invalid_redirect_uri", "Provide one or more valid redirect_uris");
  }
  const authMethod = body.token_endpoint_auth_method ?? "client_secret_basic";
  if (!["none", "client_secret_post", "client_secret_basic"].includes(authMethod)) {
    return oauthError("invalid_client_metadata", "Unsupported token_endpoint_auth_method");
  }
  const grantTypes = parseGrantTypes(body.grant_types);
  if (!grantTypes) {
    return oauthError("invalid_client_metadata", "Unsupported grant_types");
  }
  const clientName = typeof body.client_name === "string" && body.client_name.trim()
    ? body.client_name.trim().slice(0, 120)
    : "MCP client";
  const clientId = dcrClientPrefix + randomToken();
  const createdAt = Math.floor(Date.now() / 1000);
  let clientSecret;
  let secretHash = null;
  if (authMethod !== "none") {
    clientSecret = randomToken();
    secretHash = base64url(await digest(clientSecret));
  }
  await clientStore(env, clientId).saveOAuthClient({
    clientId,
    clientName,
    redirectUris,
    authMethod,
    grantTypes,
    secretHash,
    createdAt
  });
  return json({
    client_id: clientId,
    ...(clientSecret && { client_secret: clientSecret, client_secret_expires_at: 0 }),
    client_id_issued_at: createdAt,
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: grantTypes,
    response_types: ["code"],
    token_endpoint_auth_method: authMethod
  }, 201);
}

function isValidResource(resource, origin) {
  if (!resource) return true;
  const parsed = URL.parse(resource);
  if (!parsed || parsed.hash) return false;
  return parsed.href === origin + "/mcp" || parsed.href === origin + "/";
}

function readCookie(request, name) {
  return request.headers.get("Cookie")?.split(";").map(item => item.trim())
    .find(item => item.startsWith(name + "="))?.slice(name.length + 1);
}

function formatCookie(name, value, maxAge) {
  return name + "=" + value + "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" + maxAge;
}

export const oauthFlowCookieName = flowCookie;
export const topdeskConnectCookieName = topdeskConnectCookie;

export function sealOAuthFlow(env, flow) {
  return seal(env.TOPDESK_STORAGE_PASSWORD, flowCookie, {
    ...flow,
    expires: Date.now() + flowMaxAge * 1000
  });
}

export async function readOAuthFlowCookie(request, env) {
  if (!storageReady(env)) return null;
  const raw = readCookie(request, flowCookie);
  const data = await open(env.TOPDESK_STORAGE_PASSWORD, flowCookie, raw);
  return data?.expires > Date.now() ? data : null;
}

export function redirectWithParams(redirectUri, params) {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
  }
  return url.href;
}

export async function validateAuthorizeRequest(env, url) {
  if (!storageReady(env)) {
    return { errorPage: "OAuth is unavailable on this server.", status: 503 };
  }
  const params = url.searchParams;
  const clientId = params.get("client_id");
  const redirectUri = params.get("redirect_uri");
  const responseType = params.get("response_type");
  const codeChallenge = params.get("code_challenge");
  const codeChallengeMethod = params.get("code_challenge_method");
  const state = params.get("state") ?? "";
  const scope = params.get("scope") ?? defaultScope;
  const resource = params.get("resource") ?? "";

  if (!clientId) return { errorPage: "Missing client_id.", status: 400 };
  const client = await resolveClient(env, clientId, url.origin);
  if (!client) return { errorPage: "Unknown or invalid OAuth client.", status: 400 };
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
    return { errorPage: "Redirect URI does not match this OAuth client.", status: 400 };
  }
  if (responseType !== "code") {
    return {
      redirectError: redirectWithParams(redirectUri, {
        error: "unsupported_response_type",
        error_description: "Only response_type=code is supported.",
        state
      })
    };
  }
  if (!codeChallenge || !/^[a-zA-Z0-9_-]{43,128}$/.test(codeChallenge) || codeChallengeMethod !== "S256") {
    return {
      redirectError: redirectWithParams(redirectUri, {
        error: "invalid_request",
        error_description: "PKCE with S256 is required.",
        state
      })
    };
  }
  if (!isValidResource(resource, url.origin)) {
    return {
      redirectError: redirectWithParams(redirectUri, {
        error: "invalid_target",
        error_description: "Resource does not match this MCP server.",
        state
      })
    };
  }
  return {
    flow: {
      clientId: client.clientId,
      clientName: client.clientName,
      redirectUri,
      codeChallenge,
      state,
      scope,
      resource,
      nonce: randomToken()
    }
  };
}


/**
 * Issues a one-time code for the chosen environment, bound to the credential version the user
 * approved and, when delegated, to the TOPdesk session connected at approval. `grant.checkedAt`
 * is when membership was read, so a removal after that check still revokes the grant. `grant.also` lists
 * the `{ envId, version }` of shared methods that the client may act as too.
 */
export async function issueAuthorizationCode(env, flow, userId, grant) {
  // It names the organisation, whose storage keeps it.
  const code = grant.orgId + "." + randomToken();
  const codeHash = base64url(await digest(code));
  const expiresAt = Date.now() + authCodeMaxAge * 1000;
  const sealedRecord = await seal(env.TOPDESK_STORAGE_PASSWORD, "oauth-code:" + codeHash, {
    clientId: flow.clientId,
    redirectUri: flow.redirectUri,
    codeChallenge: flow.codeChallenge,
    resource: flow.resource,
    scope: flow.scope || defaultScope,
    userId,
    orgId: grant.orgId,
    envId: grant.envId,
    version: grant.version,
    sessionId: grant.sessionId,
    also: grant.also,
    issuedAt: grant.checkedAt
  });
  await orgStore(env, grant.orgId).saveOAuthCode(codeHash, sealedRecord, expiresAt);
  return code;
}

/**
 * Starts a member's TOPdesk sign-in for a delegated method they have access to. With `approving`, it ends at
 * the approval screen of the MCP client they were connecting, instead of the dashboard.
 */
export async function startTopdeskConnect(env, userId, orgId, envId, origin, approving = false) {
  const credentials = await orgStore(env, orgId).credentials(envId, userId);
  if (credentials?.mode !== "delegated") return null;
  const state = randomToken();
  // PKCE binds the code TOPdesk returns to this browser's flow.
  const codeVerifier = randomToken();
  const cookieValue = await seal(env.TOPDESK_STORAGE_PASSWORD, topdeskConnectCookie, {
    userId,
    orgId,
    envId,
    version: credentials.version,
    approving,
    state,
    codeVerifier,
    expires: Date.now() + flowMaxAge * 1000
  });
  const authorizeUrl = new URL("/services/oauth/authorize", credentials.url);
  authorizeUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: credentials.id,
    redirect_uri: origin + "/oauth/callback",
    state,
    code_challenge: base64url(await digest(codeVerifier)),
    code_challenge_method: "S256"
  }).toString();
  return { location: authorizeUrl.href, cookieValue };
}

function clampLifetime(expiresIn) {
  return Number.isFinite(expiresIn) && expiresIn > 0
    ? Math.min(Math.floor(expiresIn), 86400)
    : accessTokenMaxAge;
}

/** The scopes TOPdesk granted, space separated. Empty for an integration without scopes, null when unsaid. */
const grantedScope = data => typeof data.scope === "string" ? data.scope : null;

async function exchangeTopdeskToken(credentials, params) {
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

/** Whether WorkOS says the user is in this organisation now, or null when it doesn't answer. */
const isMember = (env, userId, organizationId) => getMembership(env, userId, organizationId).then(Boolean, () => null);

export async function handleOAuthCallback(request, env, url) {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const flow = storageReady(env)
    ? await open(env.TOPDESK_STORAGE_PASSWORD, topdeskConnectCookie, readCookie(request, topdeskConnectCookie))
    : null;
  const validFlow = flow?.expires > Date.now() && orgIdPattern.test(flow.orgId) && environmentId.test(flow.envId);
  const back = (query) => new Response(null, {
    status: 303,
    headers: {
      Location: (validFlow && flow.approving ? "/oauth/authorize" : validFlow ? "/orgs/" + flow.orgId : "/orgs") + query,
      "Set-Cookie": formatCookie(topdeskConnectCookie, "", 0),
      "Cache-Control": "no-store",
      "Referrer-Policy": "same-origin"
    }
  });
  if (validFlow) {
    if (await orgStore(env, flow.orgId).zeroRetention()) stopReports();
    else reportFor(flow.orgId);
  }
  // The dashboard shows one message for every failure; the log names the step. No secrets.
  const fail = (step, detail = "") => {
    console.error("TOPdesk connect failed: " + step + (detail ? " (" + detail + ")" : ""));
    return back("?topdesk=error");
  };
  const session = validFlow && await userSession(request, env);
  const state = url.searchParams.get("state");
  if (!validFlow) return fail("flow cookie missing or expired");
  if (!session || flow.userId !== session.user) return fail("dashboard session doesn't match the flow");
  if (!state || state !== flow.state) return fail("state mismatch");
  const upstreamError = url.searchParams.get("error");
  const upstreamCode = url.searchParams.get("code");
  if (upstreamError === "access_denied") return back("?topdesk=denied");
  // Anyone holding the flow can put text in `error`, and a description can say anything, so only OAuth error codes are logged.
  const errorCode = error => /^[a-z_]{1,64}$/.test(error ?? "") ? error : error ? "unrecognised error" : "";
  if (upstreamError || !upstreamCode) return fail("TOPdesk returned no code", errorCode(upstreamError));
  // Checked before anything is saved, while TOPdesk answers.
  const checking = isMember(env, session.user, flow.orgId);
  const store = orgStore(env, flow.orgId);
  const credentials = await store.credentials(flow.envId, session.user);
  if (credentials?.mode !== "delegated") return fail("environment missing, not user-delegated or no access");
  const params = {
    grant_type: "authorization_code",
    code: upstreamCode,
    redirect_uri: url.origin + "/oauth/callback"
  };
  if (typeof flow.codeVerifier === "string") params.code_verifier = flow.codeVerifier;
  const { ok, status, data } = await exchangeTopdeskToken(credentials, params);
  if (!ok || typeof data?.access_token !== "string" || !data.access_token) {
    return fail("token exchange", [status, errorCode(data?.error)].filter(Boolean).join(" "));
  }
  const member = await checking;
  if (!member) return fail(member === null ? "WorkOS membership check failed" : "not a member of the organisation");
  // Saving checks the version again, so credentials changed mid-exchange discard this session.
  const saved = await store.saveUserToken(flow.envId, session.user, flow.version, {
    sessionId: randomToken(),
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === "string" && data.refresh_token ? data.refresh_token : null,
    scope: grantedScope(data),
    expiresAt: Date.now() + clampLifetime(Number(data.expires_in)) * 1000,
    tenantUrl: credentials.url
  });
  if (!saved) return fail("environment changed during sign-in");
  await store.recordAudit([{ userId: session.user, action: "Connected their TOPdesk account", environment: credentials.label }]);
  return back("?connected=" + flow.envId);
}

function parseBasicAuth(header) {
  const match = typeof header === "string" ? /^Basic\s+(.+)$/i.exec(header.trim()) : null;
  if (!match) return null;
  try {
    const decoded = atob(match[1].trim());
    const colon = decoded.indexOf(":");
    if (colon < 0) return null;
    return {
      clientId: decodeURIComponent(decoded.slice(0, colon)),
      clientSecret: decodeURIComponent(decoded.slice(colon + 1))
    };
  } catch {
    return null;
  }
}

async function authenticateClient(request, params, env, origin) {
  const basic = parseBasicAuth(request.headers.get("Authorization"));
  const bodyClientId = params.get("client_id");
  const bodyClientSecret = params.get("client_secret");
  if (basic && bodyClientId && basic.clientId !== bodyClientId) return null;
  const clientId = basic?.clientId ?? bodyClientId;
  const clientSecret = basic?.clientSecret ?? bodyClientSecret;
  if (!clientId) return null;
  const client = await resolveClient(env, clientId, origin);
  if (!client) return null;
  if (client.authMethod === "none") return client;
  if (!clientSecret || !client.secretHash) return null;
  const actual = await digest(clientSecret);
  const expected = Buffer.from(client.secretHash, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  return client;
}

async function issueMcpTokens(env, { clientId, scope, resource, includeRefresh, ...grant }) {
  const now = Date.now();
  const claims = { clientId, ...grant, scope: scope || defaultScope, resource: resource || "" };
  const payload = {
    access_token: accessTokenPrefix + await seal(env.TOPDESK_STORAGE_PASSWORD, "mcp-access", {
      ...claims, exp: now + accessTokenMaxAge * 1000
    }),
    token_type: "Bearer",
    expires_in: accessTokenMaxAge,
    scope: claims.scope
  };
  if (includeRefresh) {
    payload.refresh_token = refreshTokenPrefix + await seal(env.TOPDESK_STORAGE_PASSWORD, "mcp-refresh", {
      ...claims, exp: now + refreshTokenMaxAge * 1000
    });
  }
  return json(payload);
}

/**
 * Checks that a grant still holds: the member hasn't revoked it, the environment exists with the same
 * credential version and, when delegated, the member's TOPdesk session is live (refreshing it if
 * needed). A code being exchanged has no `grantId` yet; every token must have one.
 * Returns the TOPdesk client config, the session the grant is bound to, the actor for the audit log, the
 * name of the knowledge index it may search, the environment's custom settings and instructions for agents, whether the organisation has
 * zero data retention and the `others` it may act as, each with a `name`, `config` and `actor`, or null.
 */
async function liveGrant(env, { orgId, envId, userId, version, issuedAt, sessionId = null, grantId = null }) {
  if (!orgIdPattern.test(orgId ?? "") || !environmentId.test(envId ?? "") || typeof userId !== "string") return null;
  const credentials = await orgStore(env, orgId).grantCredentials(envId, userId, issuedAt, grantId);
  if (!credentials || credentials.version !== version) return null;
  const { knowledge, settings, instructions, zeroRetention } = credentials;
  if (zeroRetention) stopReports();
  else reportFor(orgId);
  const actorFor = ({ envId, mode, label }) => ({ orgId, envId, userId, mode, environment: label, client: credentials.client });
  const actor = actorFor(credentials);
  const others = credentials.others.map(other => ({ name: other.name, config: clientConfig(other), actor: actorFor(other) }));
  if (isShared(credentials.mode)) return { config: clientConfig(credentials), sessionId: null, actor, knowledge, settings, instructions, zeroRetention, others };
  const userToken = await liveUserTopdeskToken(env, orgId, credentials, userId, sessionId);
  if (!userToken) return null;
  const apiToken = apiTokenScopes(credentials.mode, credentials.scopes).length
    ? await orgStore(env, orgId).getApiToken(envId, userId)
    : null;
  return {
    config: clientConfig(credentials, userToken, apiToken),
    sessionId: userToken.sessionId,
    actor,
    knowledge,
    settings,
    instructions,
    zeroRetention,
    others
  };
}

/** A token's claims for `liveGrant`. Tokens from before grants were recorded can't be revoked, so none match. */
const issuedGrant = claims => ({ ...claims, grantId: claims.grantId ?? "" });

const inactiveGrant = () => oauthError("invalid_grant", "TOPdesk connection is no longer active");

/**
 * Before issuing tokens, confirms with WorkOS that the user is still a member, then checks the
 * grant itself. Returns `{ grant }` or `{ error }` with the OAuth error response.
 */
async function memberGrant(env, record) {
  // First, because checking the grant can refresh the member's TOPdesk session.
  const member = await isMember(env, record.userId, record.orgId);
  if (member === null) return { error: oauthError("server_error", "Failed to verify membership", 502) };
  if (!member) return { error: oauthError("invalid_grant", "User is no longer a member of this organisation") };
  const grant = await liveGrant(env, record);
  return grant ? { grant } : { error: inactiveGrant() };
}

export async function handleToken(request, env, url) {
  if (request.method === "OPTIONS") return oauthPreflight();
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST, OPTIONS" } });
  if (!storageReady(env)) return oauthError("server_error", "OAuth storage unavailable", 503);

  const contentType = request.headers.get("Content-Type") ?? "";
  if (!contentType.toLowerCase().includes("application/x-www-form-urlencoded")) {
    return oauthError("invalid_request", "Expected application/x-www-form-urlencoded");
  }
  const params = new URLSearchParams(await request.text());
  const grantType = params.get("grant_type");
  const client = await authenticateClient(request, params, env, url.origin);
  if (!client) {
    return oauthError("invalid_client", "Client authentication failed", 401);
  }

  if (grantType === "authorization_code") {
    const code = params.get("code");
    const redirectUri = params.get("redirect_uri");
    const codeVerifier = params.get("code_verifier");
    const resource = params.get("resource") ?? "";
    if (!code || !redirectUri || !codeVerifier) {
      return oauthError("invalid_request", "Missing code, redirect_uri, or code_verifier");
    }
    if (!/^[a-zA-Z0-9._~-]{43,128}$/.test(codeVerifier)) {
      return oauthError("invalid_grant", "Invalid code_verifier");
    }
    const codeHash = base64url(await digest(code));
    const [organisation] = code.split(".");
    const sealed = orgIdPattern.test(organisation) && await orgStore(env, organisation).consumeOAuthCode(codeHash);
    if (!sealed) return oauthError("invalid_grant", "Authorization code is invalid or expired");
    const record = await open(env.TOPDESK_STORAGE_PASSWORD, "oauth-code:" + codeHash, sealed);
    if (!record || record.clientId !== client.clientId || record.redirectUri !== redirectUri) {
      return oauthError("invalid_grant", "Authorization code mismatch");
    }
    if (resource && record.resource && resource !== record.resource) {
      return oauthError("invalid_target", "Resource mismatch");
    }
    if (resource && !isValidResource(resource, url.origin)) {
      return oauthError("invalid_target", "Invalid resource");
    }
    const computedChallenge = base64url(await digest(codeVerifier));
    const a = Buffer.from(computedChallenge);
    const b = Buffer.from(record.codeChallenge);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return oauthError("invalid_grant", "PKCE verification failed");
    }
    const { grant, error } = await memberGrant(env, record);
    if (error) return error;
    const grantId = randomToken();
    const includeRefresh = client.grantTypes.includes("refresh_token");
    const saved = await orgStore(env, record.orgId).saveGrant(record.userId, {
      grantId,
      clientId: client.clientId,
      clientName: client.clientName,
      envId: record.envId,
      version: record.version,
      sessionId: grant.sessionId,
      also: record.also ?? [],
      issuedAt: record.issuedAt,
      expiresAt: Date.now() + (includeRefresh ? refreshTokenMaxAge : accessTokenMaxAge) * 1000
    });
    if (!saved) return inactiveGrant();
    await orgStore(env, record.orgId).recordAudit([{
      userId: record.userId, action: "Connected an MCP client", environment: grant.actor.environment, target: client.clientName,
      detail: saved.also.length ? "also as " + saved.also.join(", ") : null
    }]);
    return issueMcpTokens(env, {
      grantId,
      clientId: client.clientId,
      userId: record.userId,
      orgId: record.orgId,
      envId: record.envId,
      version: record.version,
      issuedAt: record.issuedAt,
      sessionId: grant.sessionId,
      scope: record.scope,
      resource: resource || record.resource,
      includeRefresh
    });
  }

  if (grantType === "refresh_token") {
    if (!client.grantTypes.includes("refresh_token")) {
      return oauthError("unauthorized_client", "Client is not authorized for refresh_token");
    }
    const refreshToken = params.get("refresh_token");
    const resource = params.get("resource") ?? "";
    if (!refreshToken?.startsWith(refreshTokenPrefix)) {
      return oauthError("invalid_grant", "Invalid refresh token");
    }
    const record = await open(env.TOPDESK_STORAGE_PASSWORD, "mcp-refresh", refreshToken.slice(refreshTokenPrefix.length));
    if (!record || record.exp <= Date.now() || record.clientId !== client.clientId) {
      return oauthError("invalid_grant", "Refresh token is invalid or expired");
    }
    if (resource && record.resource && resource !== record.resource) {
      return oauthError("invalid_target", "Resource mismatch");
    }
    if (resource && !isValidResource(resource, url.origin)) {
      return oauthError("invalid_target", "Invalid resource");
    }
    const { grant, error } = await memberGrant(env, issuedGrant(record));
    if (error) return error;
    const expiresAt = Date.now() + refreshTokenMaxAge * 1000;
    if (!await orgStore(env, record.orgId).renewGrant(record.userId, record.grantId, expiresAt)) return inactiveGrant();
    return issueMcpTokens(env, {
      grantId: record.grantId,
      clientId: client.clientId,
      userId: record.userId,
      orgId: record.orgId,
      envId: record.envId,
      version: record.version,
      issuedAt: record.issuedAt,
      sessionId: grant.sessionId,
      scope: record.scope,
      resource: resource || record.resource,
      includeRefresh: true
    });
  }

  return oauthError("unsupported_grant_type", "Supported grant_types: authorization_code, refresh_token");
}

async function refreshUserTopdeskToken(store, credentials, userId, current) {
  if (!current.refreshToken) {
    if (current.expiresAt <= Date.now()) await store.deleteUserToken(credentials.envId, userId, current.sessionId);
    return null;
  }
  if (credentials.url !== current.tenantUrl) return null;
  const { ok, status, data } = await exchangeTopdeskToken(credentials, {
    grant_type: "refresh_token",
    refresh_token: current.refreshToken
  });
  if (!ok) {
    if ((status === 400 || status === 401) && data?.error === "invalid_grant") {
      await store.deleteUserToken(credentials.envId, userId, current.sessionId);
    }
    return null;
  }
  if (typeof data?.access_token !== "string" || !data.access_token) return null;
  const updated = {
    sessionId: current.sessionId,
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === "string" && data.refresh_token ? data.refresh_token : current.refreshToken,
    scope: grantedScope(data) ?? current.scope,
    expiresAt: Date.now() + clampLifetime(Number(data.expires_in)) * 1000,
    tenantUrl: credentials.url
  };
  const saved = await store.updateUserToken(credentials.envId, userId, current.sessionId, updated);
  return saved ? updated : null;
}

async function liveUserTopdeskToken(env, orgId, credentials, userId, expectedSessionId) {
  const store = orgStore(env, orgId);
  const userToken = await store.getUserToken(credentials.envId, userId);
  if (!userToken || typeof userToken.accessToken !== "string" ||
    typeof userToken.tenantUrl !== "string" || typeof userToken.sessionId !== "string") {
    return null;
  }
  if (expectedSessionId !== null && userToken.sessionId !== expectedSessionId) return null;
  if (userToken.expiresAt > Date.now() + topdeskRefreshLeewayMs) return userToken;
  return refreshUserTopdeskToken(store, credentials, userId, userToken);
}

/** What `liveGrant` returns for the grant behind an MCP access token, or null. */
export async function verifyAccessToken(env, authorizationHeader) {
  if (!storageReady(env) || typeof authorizationHeader !== "string") return null;
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  if (!match) return null;
  const token = match[1].trim();
  if (!token.startsWith(accessTokenPrefix)) return null;
  const data = await open(env.TOPDESK_STORAGE_PASSWORD, "mcp-access", token.slice(accessTokenPrefix.length));
  if (!data || data.exp <= Date.now()) return null;
  const grant = await liveGrant(env, issuedGrant(data));
  return grant && grant.sessionId === data.sessionId ? grant : null;
}
