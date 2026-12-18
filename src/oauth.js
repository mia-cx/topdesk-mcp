import { timingSafeEqual } from "node:crypto";
import { base64url, digest, open, randomToken, seal } from "./sealed.js";
import { orgStore, storageReady } from "./worker-connections.js";

const flowCookie = "__Host-topdesk-oauth";
const flowMaxAge = 600;
const codeTtlMs = 300_000;
const refreshTtlMs = 60 * 86400 * 1000;
const maxCimdBytes = 65536;
const maxRegisterBytes = 16384;
const dcrClientId = /^dcr_[\w-]{20,64}$/;
const pkceChallenge = /^[A-Za-z0-9_-]{43,128}$/;
const pkceVerifier = /^[A-Za-z0-9._~-]{43,128}$/;
const forbiddenSchemes = new Set(["http:", "javascript:", "data:", "vbscript:", "file:", "blob:", "about:"]);
const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const authMethods = new Set(["none", "client_secret_post", "client_secret_basic"]);
const supportedGrants = new Set(["authorization_code", "refresh_token"]);

function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Cache-Control": "no-store",
    ...extra
  };
}

export function oauthPreflight() {
  return new Response(null, { status: 204, headers: corsHeaders() });
}

function jsonResponse(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders({ "Content-Type": "application/json", ...extra })
  });
}

function oauthError(error, description, status = 400) {
  return jsonResponse({ error, ...(description && { error_description: description }) }, status);
}

export function protectedResourceMetadata(origin) {
  return jsonResponse({
    resource: origin + "/mcp",
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: ["topdesk"]
  });
}

export function authorizationServerMetadata(origin) {
  return jsonResponse({
    issuer: origin,
    authorization_endpoint: origin + "/oauth/authorize",
    token_endpoint: origin + "/oauth/token",
    registration_endpoint: origin + "/oauth/register",
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    scopes_supported: ["topdesk"],
    client_id_metadata_document_supported: true
  });
}

export function unauthorizedResponse(origin, error) {
  const parts = [];
  if (error) parts.push('error="' + error + '"');
  parts.push('resource_metadata="' + origin + '/.well-known/oauth-protected-resource"');
  return new Response("Unauthorized", {
    status: 401,
    headers: {
      "WWW-Authenticate": "Bearer " + parts.join(", "),
      "Cache-Control": "no-store"
    }
  });
}

function isPrivateOrLiteralHost(hostname) {
  const host = hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return true;
  }
  if (host.startsWith("[") || host.includes(":")) return true;
  if (/^\d+(?:\.\d+){3}$/.test(host)) return true;
  return false;
}

export function isValidRedirectUri(value) {
  if (typeof value !== "string" || !value || value.length > 2048) return false;
  const parsed = URL.parse(value);
  if (!parsed || parsed.hash) return false;
  if (parsed.protocol === "https:") return Boolean(parsed.hostname);
  if (parsed.protocol === "http:") return loopbackHosts.has(parsed.hostname.toLowerCase());
  return !forbiddenSchemes.has(parsed.protocol) && /^[a-z][a-z0-9+.-]*:$/.test(parsed.protocol);
}

export function parseCimdUrl(clientId, serverOrigin) {
  if (typeof clientId !== "string" || clientId.length > 2048 || !clientId.startsWith("https://")) return null;
  if (/[\\\u0000-\u001f]/.test(clientId)) return null;
  const parsed = URL.parse(clientId);
  if (!parsed || parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash) return null;
  if (parsed.origin === serverOrigin) return null;
  if (isPrivateOrLiteralHost(parsed.hostname)) return null;
  if (!parsed.pathname || parsed.pathname === "/") return null;
  const rawPath = clientId.slice(parsed.origin.length).split(/[?#]/)[0];
  if (rawPath.split("/").some(seg => seg === "." || seg === "..")) return null;
  return parsed;
}

async function readLimitedJson(response, limit) {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

async function fetchCimdClient(clientId, serverOrigin) {
  const parsed = parseCimdUrl(clientId, serverOrigin);
  if (!parsed) return null;
  let response;
  try {
    response = await fetch(parsed.href, {
      method: "GET",
      headers: { Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(5000)
    });
  } catch {
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  const doc = await readLimitedJson(response, maxCimdBytes);
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return null;
  if (doc.client_id !== clientId) return null;
  if (!Array.isArray(doc.redirect_uris) || doc.redirect_uris.length === 0 || doc.redirect_uris.length > 20) return null;
  if (!doc.redirect_uris.every(isValidRedirectUri)) return null;
  if (doc.token_endpoint_auth_method !== undefined && doc.token_endpoint_auth_method !== "none") return null;
  if (doc.grant_types !== undefined && (!Array.isArray(doc.grant_types) || !doc.grant_types.includes("authorization_code"))) {
    return null;
  }
  if (doc.response_types !== undefined && (!Array.isArray(doc.response_types) || !doc.response_types.includes("code"))) {
    return null;
  }
  const name = typeof doc.client_name === "string" && doc.client_name.trim()
    ? doc.client_name.trim().slice(0, 120)
    : parsed.hostname;
  return {
    clientId,
    clientName: name,
    redirectUris: doc.redirect_uris,
    authMethod: "none",
    cimd: true
  };
}

export async function resolveClient(env, clientId, serverOrigin) {
  if (typeof clientId !== "string" || !clientId) return null;
  if (clientId.startsWith("https://")) return fetchCimdClient(clientId, serverOrigin);
  if (dcrClientId.test(clientId) && storageReady(env)) {
    return env.TOPDESK_CONNECTIONS.getByName("oauth-client:" + clientId).getOAuthClient();
  }
  return null;
}

export async function handleRegister(request, env) {
  if (request.method === "OPTIONS") return oauthPreflight();
  if (request.method !== "POST") return new Response(null, { status: 405, headers: corsHeaders({ Allow: "POST, OPTIONS" }) });
  if (!storageReady(env)) return oauthError("server_error", "OAuth storage is not configured.", 503);
  const body = await readLimitedJson(request, maxRegisterBytes);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return oauthError("invalid_client_metadata", "Request body must be a JSON object.");
  }
  const { redirect_uris: redirectUris } = body;
  if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > 20 || !redirectUris.every(isValidRedirectUri)) {
    return oauthError("invalid_redirect_uri", "redirect_uris must be a non-empty list of valid HTTPS, loopback, or native app URIs.");
  }
  const authMethod = body.token_endpoint_auth_method ?? "none";
  if (typeof authMethod !== "string" || !authMethods.has(authMethod)) {
    return oauthError("invalid_client_metadata", "Unsupported token_endpoint_auth_method.");
  }
  const grantTypes = body.grant_types ?? ["authorization_code", "refresh_token"];
  if (!Array.isArray(grantTypes) || !grantTypes.includes("authorization_code") || !grantTypes.every(g => supportedGrants.has(g))) {
    return oauthError("invalid_client_metadata", "Unsupported grant_types.");
  }
  const responseTypes = body.response_types ?? ["code"];
  if (!Array.isArray(responseTypes) || responseTypes.length !== 1 || responseTypes[0] !== "code") {
    return oauthError("invalid_client_metadata", "Unsupported response_types.");
  }
  const clientName = typeof body.client_name === "string" && body.client_name.trim()
    ? body.client_name.trim().slice(0, 120)
    : "MCP client";
  const clientId = "dcr_" + randomToken().slice(0, 32);
  const issuedAt = Math.floor(Date.now() / 1000);
  const clientSecret = authMethod === "none" ? undefined : randomToken();
  const secretHash = clientSecret ? base64url(await digest(clientSecret)) : undefined;
  const record = {
    clientId,
    clientName,
    redirectUris,
    authMethod,
    grantTypes,
    responseTypes,
    ...(secretHash && { secretHash }),
    issuedAt
  };
  await env.TOPDESK_CONNECTIONS.getByName("oauth-client:" + clientId).saveOAuthClient(record);
  return jsonResponse({
    client_id: clientId,
    client_id_issued_at: issuedAt,
    ...(clientSecret && { client_secret: clientSecret, client_secret_expires_at: 0 }),
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: grantTypes,
    response_types: responseTypes,
    token_endpoint_auth_method: authMethod
  }, 201);
}

function normalizeResource(resource, origin) {
  if (!resource) return origin + "/mcp";
  const parsed = URL.parse(resource);
  if (!parsed || parsed.origin !== origin || parsed.search || parsed.hash) return null;
  const path = parsed.pathname.replace(/\/+$/, "");
  if (path !== "" && path !== "/mcp") return null;
  return origin + "/mcp";
}

export function redirectWithParams(redirectUri, params) {
  const target = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") target.searchParams.set(key, value);
  }
  return target.href;
}

export async function validateAuthorizeRequest(env, url) {
  if (!storageReady(env)) return { status: 503, errorPage: "OAuth is unavailable on this server." };
  const params = url.searchParams;
  const clientId = params.get("client_id");
  const redirectUri = params.get("redirect_uri");
  const state = params.get("state") ?? undefined;
  const client = await resolveClient(env, clientId, url.origin);
  if (!client || !redirectUri || !client.redirectUris.includes(redirectUri)) {
    return { status: 400, errorPage: "Unknown OAuth client or redirect URI." };
  }
  if (params.get("response_type") !== "code") {
    return { redirectError: redirectWithParams(redirectUri, { error: "unsupported_response_type", state }) };
  }
  const codeChallenge = params.get("code_challenge");
  if (!codeChallenge || !pkceChallenge.test(codeChallenge) || params.get("code_challenge_method") !== "S256") {
    return {
      redirectError: redirectWithParams(redirectUri, {
        error: "invalid_request",
        error_description: "PKCE with S256 is required.",
        state
      })
    };
  }
  const resource = normalizeResource(params.get("resource"), url.origin);
  if (!resource) {
    return {
      redirectError: redirectWithParams(redirectUri, {
        error: "invalid_target",
        error_description: "Invalid resource indicator.",
        state
      })
    };
  }
  return {
    flow: {
      clientId: client.clientId,
      clientName: client.clientName,
      redirectUri,
      state,
      codeChallenge,
      resource,
      scope: "topdesk",
      nonce: randomToken()
    }
  };
}

function readCookie(request, name) {
  return request.headers.get("Cookie")?.split(";").map(item => item.trim())
    .find(item => item.startsWith(name + "="))?.slice(name.length + 1);
}

function formatCookie(name, value, maxAge) {
  return name + "=" + value + "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" + maxAge;
}

export const oauthFlowCookieName = flowCookie;

export function sealOAuthFlow(env, flow) {
  return seal(env.TOPDESK_STORAGE_PASSWORD, flowCookie, {
    ...flow,
    expires: Date.now() + flowMaxAge * 1000
  });
}

export async function readOAuthFlowCookie(request, env) {
  if (!storageReady(env)) return null;
  const data = await open(env.TOPDESK_STORAGE_PASSWORD, flowCookie, readCookie(request, flowCookie));
  return data?.expires > Date.now() ? data : null;
}

export function clearOAuthFlowCookie() {
  return formatCookie(flowCookie, "", 0);
}

async function exchangeTopdeskToken(creds, formParams) {
  const body = new URLSearchParams({
    ...formParams,
    client_id: creds.TOPDESK_CLIENT_ID,
    client_secret: creds.TOPDESK_CLIENT_SECRET
  });
  const response = await fetch(creds.TOPDESK_URL + "/oauth/token", {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body,
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  const data = await response.json().catch(() => null);
  if (!data || typeof data.access_token !== "string" || !data.access_token) return null;
  const expiresIn = Number.isSafeInteger(data.expires_in) && data.expires_in > 0 ? data.expires_in : 900;
  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === "string" && data.refresh_token ? data.refresh_token : undefined,
    expiresIn
  };
}

export async function handleOAuthCallback(request, env, url) {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Referrer-Policy": "same-origin",
    "Set-Cookie": clearOAuthFlowCookie()
  });
  const flow = await readOAuthFlowCookie(request, env);
  const state = url.searchParams.get("state");
  if (!flow || !flow.upstreamState || !flow.orgId || state !== flow.upstreamState) {
    return new Response("Invalid or expired OAuth sign-in session. Start again from your MCP client.", {
      status: 400, headers
    });
  }
  const redirectBack = params => {
    headers.set("Location", redirectWithParams(flow.redirectUri, { ...params, state: flow.state }));
    return new Response(null, { status: 302, headers });
  };
  const upstreamError = url.searchParams.get("error");
  if (upstreamError) {
    return redirectBack({
      error: "access_denied",
      error_description: url.searchParams.get("error_description") ?? "TOPdesk authorization was cancelled."
    });
  }
  const topdeskCode = url.searchParams.get("code");
  if (!topdeskCode) {
    return redirectBack({ error: "access_denied", error_description: "Missing TOPdesk authorization code." });
  }
  const creds = await orgStore(env, flow.orgId).getOrgCredentials(flow.orgId);
  if (!creds) {
    return redirectBack({ error: "server_error", error_description: "TOPdesk environment is no longer configured." });
  }
  let tokens;
  try {
    tokens = await exchangeTopdeskToken(creds, {
      grant_type: "authorization_code",
      code: topdeskCode,
      redirect_uri: url.origin + "/oauth/callback"
    });
  } catch {
    tokens = null;
  }
  if (!tokens) {
    return redirectBack({ error: "server_error", error_description: "TOPdesk token exchange failed." });
  }
  const mcpCode = randomToken();
  const codeHash = base64url(await digest(mcpCode));
  const sealedPayload = await seal(env.TOPDESK_STORAGE_PASSWORD, "oauth-code:" + codeHash, {
    clientId: flow.clientId,
    redirectUri: flow.redirectUri,
    codeChallenge: flow.codeChallenge,
    resource: flow.resource,
    scope: flow.scope,
    orgId: creds.orgId,
    tenantUrl: creds.TOPDESK_URL,
    topdeskAccessToken: tokens.accessToken,
    topdeskRefreshToken: tokens.refreshToken,
    topdeskExpiresIn: tokens.expiresIn
  });
  await env.TOPDESK_CONNECTIONS.getByName("oauth-code:" + codeHash).saveOAuthCode(sealedPayload, Date.now() + codeTtlMs);
  return redirectBack({ code: mcpCode });
}

function extractClientAuth(request, form) {
  const auth = request.headers.get("Authorization");
  if (auth && /^Basic\s+/i.test(auth)) {
    try {
      const decoded = Buffer.from(auth.replace(/^Basic\s+/i, "").trim(), "base64").toString("utf8");
      const sep = decoded.indexOf(":");
      if (sep > 0) {
        return {
          clientId: decodeURIComponent(decoded.slice(0, sep)),
          clientSecret: decodeURIComponent(decoded.slice(sep + 1)),
          method: "client_secret_basic"
        };
      }
    } catch {
      return { invalid: true };
    }
    return { invalid: true };
  }
  const clientId = form.get("client_id");
  const clientSecret = form.get("client_secret");
  return {
    clientId: typeof clientId === "string" ? clientId : "",
    clientSecret: typeof clientSecret === "string" && clientSecret ? clientSecret : undefined,
    method: clientSecret ? "client_secret_post" : "none"
  };
}

async function verifyTokenClient(env, auth, expectedClientId) {
  if (auth.invalid || !auth.clientId || auth.clientId !== expectedClientId) return false;
  if (expectedClientId.startsWith("https://")) {
    return auth.clientSecret === undefined;
  }
  if (!dcrClientId.test(expectedClientId)) return false;
  const client = await env.TOPDESK_CONNECTIONS.getByName("oauth-client:" + expectedClientId).getOAuthClient();
  if (!client) return false;
  if (client.authMethod === "none") return auth.clientSecret === undefined;
  if (!auth.clientSecret || !client.secretHash) return false;
  const actual = await digest(auth.clientSecret);
  const expected = Buffer.from(client.secretHash, "base64url");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function issueMcpTokens(env, { orgId, tenantUrl, clientId, topdeskAccessToken, topdeskRefreshToken, topdeskExpiresIn }) {
  const accessToken = "tdm_" + await seal(env.TOPDESK_STORAGE_PASSWORD, "mcp-access-token", {
    orgId,
    tenantUrl,
    clientId,
    topdeskAccessToken,
    exp: Date.now() + topdeskExpiresIn * 1000
  });
  const refreshToken = topdeskRefreshToken
    ? "tdr_" + await seal(env.TOPDESK_STORAGE_PASSWORD, "mcp-refresh-token", {
      orgId,
      tenantUrl,
      clientId,
      topdeskRefreshToken,
      exp: Date.now() + refreshTtlMs
    })
    : undefined;
  return jsonResponse({
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: topdeskExpiresIn,
    scope: "topdesk",
    ...(refreshToken && { refresh_token: refreshToken })
  }, 200, { Pragma: "no-cache" });
}

export async function handleToken(request, env, url) {
  if (request.method === "OPTIONS") return oauthPreflight();
  if (request.method !== "POST") return new Response(null, { status: 405, headers: corsHeaders({ Allow: "POST, OPTIONS" }) });
  if (!storageReady(env)) return oauthError("server_error", "OAuth storage is not configured.", 503);
  let form;
  try {
    form = new URLSearchParams(await request.text());
  } catch {
    return oauthError("invalid_request", "Expected application/x-www-form-urlencoded body.");
  }
  const grantType = form.get("grant_type");
  const auth = extractClientAuth(request, form);

  if (grantType === "authorization_code") {
    const code = form.get("code");
    const redirectUri = form.get("redirect_uri");
    const codeVerifier = form.get("code_verifier");
    const resource = form.get("resource");
    if (!code || !redirectUri || !codeVerifier || !pkceVerifier.test(codeVerifier)) {
      return oauthError("invalid_request", "Missing or invalid authorization_code parameters.");
    }
    const codeHash = base64url(await digest(code));
    const sealedPayload = await env.TOPDESK_CONNECTIONS.getByName("oauth-code:" + codeHash).consumeOAuthCode();
    if (!sealedPayload) return oauthError("invalid_grant", "Authorization code is invalid or expired.");
    const payload = await open(env.TOPDESK_STORAGE_PASSWORD, "oauth-code:" + codeHash, sealedPayload);
    if (!payload || payload.redirectUri !== redirectUri) {
      return oauthError("invalid_grant", "Authorization code mismatch.");
    }
    if (!(await verifyTokenClient(env, auth, payload.clientId))) {
      return oauthError("invalid_client", "Client authentication failed.", 401);
    }
    if (resource && normalizeResource(resource, url.origin) !== payload.resource) {
      return oauthError("invalid_target", "Resource mismatch.");
    }
    const computedChallenge = Buffer.from(base64url(await digest(codeVerifier)));
    const expectedChallenge = Buffer.from(payload.codeChallenge);
    if (computedChallenge.length !== expectedChallenge.length || !timingSafeEqual(computedChallenge, expectedChallenge)) {
      return oauthError("invalid_grant", "PKCE verification failed.");
    }
    return issueMcpTokens(env, payload);
  }

  if (grantType === "refresh_token") {
    const refreshToken = form.get("refresh_token");
    if (!refreshToken || !refreshToken.startsWith("tdr_")) {
      return oauthError("invalid_grant", "Invalid refresh token.");
    }
    const payload = await open(env.TOPDESK_STORAGE_PASSWORD, "mcp-refresh-token", refreshToken.slice(4));
    if (!payload || !(payload.exp > Date.now())) {
      return oauthError("invalid_grant", "Refresh token is invalid or expired.");
    }
    if (!(await verifyTokenClient(env, auth, payload.clientId))) {
      return oauthError("invalid_client", "Client authentication failed.", 401);
    }
    const creds = await orgStore(env, payload.orgId).getOrgCredentials(payload.orgId);
    if (!creds) return oauthError("invalid_grant", "TOPdesk environment is no longer configured.");
    let tokens;
    try {
      tokens = await exchangeTopdeskToken(creds, {
        grant_type: "refresh_token",
        refresh_token: payload.topdeskRefreshToken
      });
    } catch {
      tokens = null;
    }
    if (!tokens) return oauthError("invalid_grant", "TOPdesk refresh failed.");
    return issueMcpTokens(env, {
      orgId: creds.orgId,
      tenantUrl: creds.TOPDESK_URL,
      clientId: payload.clientId,
      topdeskAccessToken: tokens.accessToken,
      topdeskRefreshToken: tokens.refreshToken ?? payload.topdeskRefreshToken,
      topdeskExpiresIn: tokens.expiresIn
    });
  }

  return oauthError("unsupported_grant_type", "Supported grant types are authorization_code and refresh_token.");
}

export async function verifyAccessToken(env, authorizationHeader) {
  if (!authorizationHeader || !storageReady(env)) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  if (!match || !match[1].startsWith("tdm_")) return null;
  const payload = await open(env.TOPDESK_STORAGE_PASSWORD, "mcp-access-token", match[1].slice(4));
  if (!payload || !(payload.exp > Date.now())) return null;
  if (typeof payload.tenantUrl !== "string" || typeof payload.topdeskAccessToken !== "string") return null;
  return {
    TOPDESK_URL: payload.tenantUrl,
    TOPDESK_BEARER_TOKEN: payload.topdeskAccessToken
  };
}
