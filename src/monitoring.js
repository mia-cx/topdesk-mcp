import { AsyncLocalStorage } from "node:async_hooks";
import * as Sentry from "@sentry/cloudflare";
import { dataCollection, scrubEvent, scrubName, scrubSpan } from "./lib/scrub.js";

// Without Dedupe, which drops a fault that happens twice in a row, although each one's code was shown to someone.
const integrations = new Set(["EventFilters", "FunctionToString", "LinkedErrors", "HttpServer", "RequestData"]);

const silentTag = "silent";

/** Sentry's settings for the Worker and its Durable Objects. Without PUBLIC_SENTRY_DSN nothing is sent. */
const options = env => ({
  dsn: env.PUBLIC_SENTRY_DSN,
  environment: env.PUBLIC_SENTRY_ENVIRONMENT,
  // The commit, set by the deploy, which gives Sentry the source maps under the same name.
  release: env.PUBLIC_SENTRY_RELEASE,
  // Every request is timed on staging, and one in ten in production.
  tracesSampleRate: env.PUBLIC_SENTRY_ENVIRONMENT === "production" ? 0.1 : 1,
  dataCollection,
  // Every small read and write of a Durable Object would be a timing of its own.
  ignoreSpans: [{ op: "db" }, { op: "db.query" }],
  integrations: defaults => [
    ...defaults.filter(({ name }) => integrations.has(name)),
    Sentry.captureConsoleIntegration({ levels: ["error"] })
  ],
  // TOPdesk and WorkOS don't get Sentry's trace headers.
  tracePropagationTargets: [],
  maxBreadcrumbs: 0,
  beforeSend: (event, hint) => event.tags?.[silentTag] ? null : scrubEvent(event, hint),
  beforeSendSpan: scrubSpan
});

/** Reports faults of a Worker's `fetch` and times its requests, named by page. */
export const monitorWorker = ({ fetch }) => Sentry.withSentry(options, {
  fetch(request, env, ctx) {
    const span = Sentry.getActiveSpan();
    if (span) Sentry.updateSpanName(span, request.method + " " + scrubName(new URL(request.url).pathname));
    return fetch(request, env, ctx);
  }
});
export const monitorObject = Class => Sentry.instrumentDurableObjectWithSentry(options, Class);

/**
 * Keeps the request, call or alarm that's running now out of Sentry, for an organisation with zero data
 * retention. All of them share one Sentry client, so it can't be turned off for just this one.
 */
export function stopReports() {
  Sentry.getIsolationScope().setTag(silentTag, true);
  const span = Sentry.getActiveSpan();
  if (!span) return;
  for (const timing of new Set([span, Sentry.getRootSpan(span)])) {
    // Sentry sends what is sampled when it ends, and what starts inside it follows its parent.
    const context = timing.spanContext();
    timing.spanContext = () => ({ ...context, traceFlags: 0 });
  }
}

/** Whether faults in what's running now reach Sentry, so that a code can be given for them. */
export const isReporting = () => Sentry.isEnabled() && !Sentry.getIsolationScope().getScopeData().tags[silentTag];

/** Labels the reports of what's running now with the organisation it's for. */
export const reportFor = orgId => Sentry.getIsolationScope().setTag("organisation", orgId);

// Anyone can register a client under any name, so only these are sent as they are.
const knownClients = ["Claude", "ChatGPT", "Copilot", "Cursor", "Visual Studio Code", "Windsurf", "Zed", "Gemini", "MCP Inspector"];
const clientName = name => name && (knownClients.find(known => name.includes(known)) ?? "Other");

const maxEarlier = 20;

/**
 * What `monitored` needs, for one MCP request. Its reports say how the client is connected and what it did
 * before. `actor` is null for direct TOPdesk credentials, and `config` is the TOPdesk client config. A call
 * through another sign-in method than the connection's own is reported with that one's `mode`.
 */
export function connectionMonitor(actor, config, knowledgeSearch) {
  const scope = Sentry.getIsolationScope();
  // Calls from a script come in from its own isolate, where Sentry doesn't know this request.
  const inRequest = AsyncLocalStorage.snapshot();
  const earlier = [];
  if (actor) reportFor(actor.orgId);
  scope.setTags({ connection: actor ? actor.userId ? "MCP sign-in" : "Header token" : "Own credentials", mode: actor?.mode });
  scope.setContext("connection", {
    environment: actor?.envId, client: actor?.userId && clientName(actor.client), scopes: config?.TOPDESK_SCOPES,
    apiToken: Boolean(actor?.mode === "delegated" && config.TOPDESK_API_KEY), knowledgeSearch
  });
  return {
    tool: name => scope.setTag("tool", name),
    time: (name, run) => inRequest(() => Sentry.startSpan({ name, op: "topdesk" }, run)),
    done({ operation, outcome, milliseconds }) {
      earlier.push(operation + ": " + outcome + " in " + milliseconds + " ms");
      if (earlier.length > maxEarlier) earlier.shift();
    },
    report: (error, { operation, mode, ...call }) => isReporting()
      ? Sentry.captureException(error, { tags: { operation, ...(mode && { mode }) }, contexts: { call: { ...call, earlier: [...earlier] } } })
      : null
  };
}
