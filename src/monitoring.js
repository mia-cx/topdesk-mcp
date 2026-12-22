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
  beforeSend: event => event.tags?.[silentTag] ? null : scrubEvent(event),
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

/** What `monitored` needs, for one MCP request. `actor` is null for direct TOPdesk credentials. */
export function connectionMonitor(actor) {
  if (actor) Sentry.setTag("organisation", actor.orgId);
  return {
    time: (name, run) => Sentry.startSpan({ name, op: "topdesk" }, run),
    report: error => isReporting() ? Sentry.captureException(error) : null
  };
}
