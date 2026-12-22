import * as Sentry from "@sentry/cloudflare";
import { dataCollection, scrubEvent, scrubName, scrubSpan } from "./lib/scrub.js";

// Without Dedupe, which drops a fault that happens twice in a row, although each one's code was shown to someone.
const integrations = new Set(["EventFilters", "FunctionToString", "LinkedErrors", "HttpServer", "RequestData"]);

/** Sentry's settings for the Worker and its Durable Objects. Without PUBLIC_SENTRY_DSN nothing is sent. */
const options = env => ({
  dsn: env.PUBLIC_SENTRY_DSN,
  environment: env.PUBLIC_SENTRY_ENVIRONMENT,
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
  beforeSend: scrubEvent,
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

/** What `monitored` needs, for one MCP request. `actor` is null for direct TOPdesk credentials. */
export function connectionMonitor(actor) {
  if (actor) Sentry.setTag("organisation", actor.orgId);
  return {
    time: (name, run) => Sentry.startSpan({ name, op: "topdesk" }, run),
    report: error => Sentry.isEnabled() ? Sentry.captureException(error) : null
  };
}
