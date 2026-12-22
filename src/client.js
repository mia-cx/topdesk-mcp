import { z } from "zod";
import { lookup } from "./catalog.js";
import { encode, decode } from "./body.js";
import { Fault, TopdeskFault } from "./fault.js";
import { incidentList, incidentLookup, incidentRead, unlinkedIncident, writtenIncident } from "./incidents.js";
import { connectionAccess, isRead, sessions } from "./scopes.js";

const scalar = z.union([z.string(), z.number(), z.boolean()]);
export const callInput = z.strictObject({
  dryRun: z.boolean().optional().describe("Run reads. Preview writes and session changes locally."),
  operation: z.string().describe("Exact METHOD /path/{template} from search"),
  family: z.string().optional(),
  path: z.record(z.string(), scalar).optional(),
  query: z.record(z.string(), z.union([scalar, z.array(scalar)])).optional(),
  headers: z.record(z.string(), z.string()).optional().describe("Accept, Accept-Language, If-Match, If-None-Match"),
  contentType: z.string().optional(),
  binary: z.boolean().optional().describe("Force base64 for file downloads"),
  body: z.unknown().optional().describe("JSON, text, or form fields. File values use {filename,base64,type?}.")
});

// Longer lists are exports, where few of the incidents are looked up again.
const maxListedIncidents = 100;
const forbiddenNote = "TOPdesk refused this because the connected login lacks the permission or can't see this record. " +
  "Don't retry it. A TOPdesk administrator can change what the login may do.";
const refusedTokenNote = "TOPdesk refused the member's personal API token. Don't retry it. " +
  "They have to replace the token for this environment in the TOPdesk MCP dashboard.";
const allowedHeaders = new Set(["accept", "accept-language", "if-match", "if-none-match"]);
const responseHeaders = ["content-type", "content-disposition", "content-range", "etag", "last-modified",
  "link", "location", "retry-after", "x-next-page-url", "x-total-count"];

function basicAuth(env) {
  const key = env.TOPDESK_API_KEY || env.TOPDESK_APPLICATION_PASSWORD;
  if (env.TOPDESK_USERNAME && key) {
    return "Basic " + Buffer.from(env.TOPDESK_USERNAME + ":" + key).toString("base64");
  }
}

const credentials = env => env.TOPDESK_BEARER_TOKEN ? "Bearer " + env.TOPDESK_BEARER_TOKEN : basicAuth(env);

function tenant(origin) {
  if (!origin) throw new Error("Set TOPDESK_URL to the HTTPS tenant origin");
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("TOPDESK_URL must be an HTTPS origin without credentials, path, query or fragment");
  }
  return url.origin;
}

function segment(value) {
  if (!value || /[\\\u0000-\u001f]|%[a-f0-9]{2}/i.test(value) || value.split("/").some(s => s === "." || s === "..")) {
    throw new Error("Expected a nonempty, unencoded path value without traversal");
  }
  return encodeURIComponent(value);
}

function requestUrl(origin, template, { path = {}, query = {} }, detail) {
  const unused = new Set(Object.keys(path));
  const pathname = template.replace(/\{([^}]+)\}/g, (_, key) => {
    if (!Object.hasOwn(path, key)) throw new Error("Missing path parameter " + key);
    unused.delete(key);
    const value = String(path[key]);
    if (detail.family === "odata" && key === "resource") return value.split("/").map(segment).join("/");
    return segment(value);
  });
  if (unused.size) throw new Error("Unexpected path parameter " + [...unused].join(", "));
  const url = new URL(pathname, origin);
  if (url.origin !== origin) throw new Error("Invalid tenant path");
  for (const [name, value] of Object.entries(query)) {
    const param = detail.parameters?.find(p => p.in === "query" && p.name === name);
    const csv = param && (detail.swagger ? param.collectionFormat !== "multi" : param.explode === false);
    if (Array.isArray(value) && !csv) {
      for (const item of value) url.searchParams.append(name, item);
    } else {
      url.searchParams.set(name, value);
    }
  }
  return url;
}

function checkRequired(detail, url, headers, body) {
  if (detail.request?.required && body === undefined) throw new Error("Missing request body");
  for (const param of detail.parameters ?? []) {
    if (!param.required) continue;
    if (param.in === "query" && !url.searchParams.has(param.name)) throw new Error("Missing query parameter " + param.name);
    if (param.in === "header" && !headers.has(param.name)) throw new Error("Missing header " + param.name);
    if (param.in === "body" && body === undefined) throw new Error("Missing request body");
    if (param.in === "formData" && !Object.hasOwn(body ?? {}, param.name)) throw new Error("Missing field " + param.name);
  }
}

function isConsentRedirect(url, location) {
  if (!location) return false;
  const target = URL.parse(location, url);
  if (!target || target.searchParams.has("error")) return false;
  const callback = URL.parse(url.searchParams.get("redirect_uri"));
  if (callback && target.origin === callback.origin && target.pathname === callback.pathname) {
    return Boolean(target.searchParams.get("code"));
  }
  // The same 302 status can also point to an error page.
  return target.origin === url.origin && /\b(consent|login)\b/i.test(target.pathname);
}

/** Whether the answer depends on the version the caller holds, so it can't be shared or reused. */
export const isConditional = ({ headers }) => Object.keys(headers ?? {}).some(name => /^if-/i.test(name));

/** Identifies one identity's read. Hashing keeps credentials out of the cache's keys. */
async function readKey(env, { operation, path, query, headers, contentType, binary, body }, { family }) {
  const sorted = values => Object.entries(values ?? {}).sort(([a], [b]) => a < b ? -1 : 1);
  const identity = sorted(env).filter(([name]) => name.startsWith("TOPDESK_"));
  const text = JSON.stringify([identity, operation, family, sorted(path), sorted(query), sorted(headers),
    contentType ?? null, binary ?? false, body ?? null]);
  return Buffer.from(await crypto.subtle.digest("SHA-256", Buffer.from(text))).toString("base64url");
}

/**
 * Returns `call(args, signal)`, which runs one TOPdesk operation with the credentials in `env`. With a
 * `cache` (see `ReadCache`), reads reuse recent answers, marked with an `age` header in seconds, and
 * `call.recall(args)` returns the recent answer alone, null when there is none, or undefined when this
 * read can't use the cache. A cache failure never fails a request. `call` also takes a third argument for
 * the server's own requests: `fresh` reads from TOPdesk itself and `certain` isn't held back by rate
 * limits. `access` says what the credentials may do, see `connectionAccess`.
 */
export function createClient(env, send = fetch, cache = null, access = connectionAccess(env)) {
  const initialAuth = credentials(env);
  let authorization = initialAuth;
  let refreshToken = env.TOPDESK_REFRESH_TOKEN;
  let changingSession = false;
  // After a sign-in or sign-out, `env` may no longer say whose answers these are, so reads skip the cache.
  let sameIdentity = true;
  const application = env.TOPDESK_CLIENT_ID && env.TOPDESK_CLIENT_SECRET &&
    !initialAuth && !env.TOPDESK_USERNAME && !env.TOPDESK_API_KEY && !env.TOPDESK_APPLICATION_PASSWORD &&
    !env.TOPDESK_AUTHORIZATION_CODE && !env.TOPDESK_REFRESH_TOKEN;
  let renewAt = application ? 0 : Infinity;
  let pendingGrant;

  async function obtainApplicationToken() {
    const operation = "POST /oauth/token";
    const body = { grant_type: "client_credentials" };
    // The exchange has its own timeout. Cancelling one reader must not cancel other readers.
    const result = await request({ operation, body }, lookup(operation), new AbortController().signal);
    if (!result.ok) {
      throw Object.assign(new Error("TOPdesk OAuth token request failed (HTTP " + result.status + ")"), {
        refused: [400, 401, 403].includes(result.status)
      });
    }
  }

  async function request(input, detail, signal, { preview = false, certain = false } = {}) {
    const { operation, contentType } = input;
    const method = operation.split(" ")[0];
    const origin = preview ? "https://preview.invalid" : tenant(env.TOPDESK_URL);
    const url = requestUrl(origin, operation.slice(method.length + 1), input, detail);
    const headers = new Headers();
    for (const [name, value] of Object.entries(input.headers ?? {})) {
      if (!allowedHeaders.has(name.toLowerCase())) throw new Error("Unsupported header " + name);
      headers.set(name, value);
    }
    const token = operation === "POST /oauth/token";
    const consent = operation === "GET /services/oauth/authorize";
    const login = operation.startsWith("GET /tas/api/login/");
    const apiToken = access.usesApiToken(operation, detail.family);
    let body = input.body;
    const media = token ? "application/x-www-form-urlencoded" : contentType ?? detail.media?.[0];
    if (preview) {
      checkRequired(detail, url, headers, body);
      encode(body, media, headers);
      const fields = Array.isArray(body) ? body.map(change => change?.path).filter(path => typeof path === "string")
        : body && typeof body === "object" ? Object.keys(body) : [];
      const query = {};
      if (!sessions.has(operation)) {
        for (const { name, in: location } of detail.parameters ?? []) {
          if (location === "query" && Object.hasOwn(input.query ?? {}, name)) query[name] = input.query[name];
        }
      }
      return {
        dryRun: true, ok: true, status: null, headers: {}, data: null,
        preview: { operation, family: detail.family, path: url.pathname, query, fields, responses: detail.responses }
      };
    }
    if (token) {
      if (!env.TOPDESK_CLIENT_ID || !env.TOPDESK_CLIENT_SECRET) {
        throw new Error("Set TOPDESK_CLIENT_ID and TOPDESK_CLIENT_SECRET for token exchange");
      }
      body = { ...body, client_id: env.TOPDESK_CLIENT_ID, client_secret: env.TOPDESK_CLIENT_SECRET };
      if (body.grant_type === "refresh_token" && refreshToken) body.refresh_token = refreshToken;
      if (body.grant_type === "authorization_code" && env.TOPDESK_AUTHORIZATION_CODE) {
        body.code = env.TOPDESK_AUTHORIZATION_CODE;
      }
    } else if (!consent && operation !== "GET /.well-known/oauth-authorization-server") {
      if (!sessions.has(operation) && Date.now() >= renewAt) {
        signal.throwIfAborted();
        pendingGrant ??= obtainApplicationToken().finally(() => { pendingGrant = undefined; });
        await pendingGrant;
        signal.throwIfAborted();
      }
      // The API token only makes up for what TOPdesk sign-in can't do, so never for a sign-in that ended.
      if (env.TOPDESK_SIGNED_OUT && !apiToken) throw new Error(env.TOPDESK_SIGNED_OUT);
      const auth = login ? initialAuth : apiToken ? basicAuth(env) : authorization;
      if (!auth) throw new Error("Configure TOPDESK_USERNAME with TOPDESK_API_KEY or TOPDESK_APPLICATION_PASSWORD, or configure OAuth");
      headers.set("authorization", auth);
    }

    checkRequired(detail, url, headers, body);
    const init = {
      method, headers, body: encode(body, media, headers), redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(20000)])
    };
    // The connection can fail or time out before the answer starts, and also halfway through it.
    const received = (answer, details) => answer.catch(cause => {
      signal.throwIfAborted();
      if (cause.tooLarge) throw cause;
      const fault = cause instanceof TopdeskFault ? cause : new TopdeskFault(cause.name === "TimeoutError"
        ? "TOPdesk didn't answer within 20 seconds." : "Couldn't reach TOPdesk.", { cause });
      // The request can be another one than the caller asked for, such as a sign-in.
      Object.assign(fault.details, details, { request: operation });
      throw fault;
    });
    const response = await received(send(url, init, { certain }), { step: "waiting for an answer" });
    const reading = {
      step: "reading the answer", status: response.status,
      contentType: response.headers.get("content-type")?.split(";")[0].trim().toLowerCase()
    };
    const unchanged = method === "GET" && response.status === 304 && headers.has("if-none-match");
    const result = { status: response.status, ok: response.ok || unchanged, headers: {} };
    for (const name of responseHeaders) {
      if (response.headers.has(name)) result.headers[name] = response.headers.get(name);
    }
    // Authentication responses belong to this server process, never to the script or model.
    if (sessions.has(operation)) {
      result.headers = {};
      if (response.ok && (token || login)) {
        const data = await received(decode(response), reading);
        if (token && typeof data?.access_token === "string" && data.access_token) {
          const lifetime = data.expires_in ?? 900;
          if (!Number.isSafeInteger(lifetime) || lifetime <= 0) throw new Error("Invalid OAuth token lifetime");
          // Leave time for the next request to reach TOPdesk before expiry.
          const margin = Math.min(30, lifetime / 10);
          renewAt = body.grant_type === "client_credentials" ? Date.now() + (lifetime - margin) * 1000 : Infinity;
          authorization = "Bearer " + data.access_token;
          refreshToken = data.refresh_token;
        } else if (login && typeof data === "string") {
          renewAt = Infinity;
          authorization = 'TOKEN id="' + data + '"';
        } else {
          throw new Error("Unexpected TOPdesk authentication response");
        }
        result.data = { authenticated: true, expiresIn: data.expires_in };
      } else {
        await response.body?.cancel();
        if (response.ok && operation === "GET /tas/api/logout") {
          authorization = initialAuth;
          renewAt = application ? 0 : Infinity;
        }
        if (consent && response.status === 302) {
          result.ok = isConsentRedirect(url, response.headers.get("location"));
        }
        result.data = consent && result.ok ? { browserUrl: url.href } : null;
      }
    } else {
      result.data = await received(decode(response, input.binary), reading);
      if (response.status === 403) result.note = forbiddenNote;
      if (response.status === 401 && apiToken) result.note = refusedTokenNote;
    }
    return result;
  }

  async function cached(step) {
    try {
      return await step();
    } catch (error) {
      console.error(new Fault("TOPdesk read cache failed", { cause: error }));
    }
  }

  /**
   * Looks up a recent answer: `{ key, result }` when there is one, `{ key, version }` when not, and
   * undefined when this read can't use the cache.
   */
  function lookUpRead(input, detail) {
    return cached(async () => {
      if (!cache || !sameIdentity || isConditional(input)) return;
      const key = await readKey(env, input, detail);
      const { json, age, version } = await cache.recall(key);
      if (json === undefined) return { key, version };
      const result = JSON.parse(json);
      return { key, result: { ...result, headers: { ...result.headers, age: String(age) } } };
    });
  }

  function rememberRead({ key, version }, input, result) {
    return cached(async () => {
      const json = JSON.stringify(result);
      const single = incidentLookup(input);
      const answers = [{ key, json, incident: single && unlinkedIncident(result.data) }];
      // A list of whole incidents also answers later requests for each of them.
      const { fields, dateFormat } = input.query ?? {};
      if (input.operation === incidentList && !fields && !dateFormat && !input.binary && !input.headers &&
          Array.isArray(result.data) && result.data.length <= maxListedIncidents) {
        const headers = { "content-type": "application/json" };
        for (const record of result.data) {
          const json = JSON.stringify({ status: 200, ok: true, headers, data: record });
          for (const kind of ["id", "number"]) {
            if (typeof record?.[kind] !== "string") continue;
            const read = incidentRead(kind, record[kind]);
            answers.push({ key: await readKey(env, read, lookup(read.operation)), json, incident: unlinkedIncident(record) });
          }
        }
      }
      await cache.remember(version, answers);
    });
  }

  async function read(input, detail, signal) {
    const known = await lookUpRead(input, detail);
    if (known?.result) return known.result;
    const result = await request(input, detail, signal);
    if (known && sameIdentity && result.ok) await rememberRead(known, input, result);
    return result;
  }

  async function write(input, detail, signal, certain) {
    let result;
    try {
      result = await request(input, detail, signal, { certain });
      return result;
    } finally {
      // Even a failed or timed-out write may have changed something, unless TOPdesk refused the credentials.
      if (cache && result?.status !== 401 && result?.status !== 403) {
        await cached(() => cache.forget(writtenIncident(input)));
      }
    }
  }

  async function call(args, signal = new AbortController().signal, { fresh = false, certain = false } = {}) {
    const input = callInput.parse(args);
    const detail = lookup(input.operation, input.family);
    const session = sessions.has(input.operation);
    const reads = isRead(input.operation, detail.family);
    // The server's own reads belong to a change, so a dry run of it doesn't send them either.
    if (input.dryRun && (!reads || fresh)) return request(input, detail, signal, { preview: true });
    if (!access.allows(input.operation, detail.family)) {
      throw new Error("Can't use " + input.operation + ". " + access.refusal(input.operation, detail.family));
    }
    if (changingSession || (session && pendingGrant)) throw new Error("Wait for the authentication request to finish");
    if (fresh) return request(input, detail, signal);
    if (!session) return reads ? read(input, detail, signal) : write(input, detail, signal, certain);
    changingSession = true;
    sameIdentity = false;
    try {
      return await request(input, detail, signal);
    } finally {
      changingSession = false;
    }
  }

  return !cache ? call : Object.assign(call, {
    async recall(args) {
      const input = callInput.parse(args);
      const detail = lookup(input.operation, input.family);
      const known = isRead(input.operation, detail.family) ? await lookUpRead(input, detail) : undefined;
      return known && (known.result ?? null);
    }
  });
}
