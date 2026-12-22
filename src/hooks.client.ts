import * as Sentry from "@sentry/browser";
import type { HandleClientError } from "@sveltejs/kit";
import { env } from "$env/dynamic/public";
import { dataCollection, scrubEvent } from "$lib/scrub.js";

// Without Dedupe, as in monitoring.js.
const integrations = [
  "EventFilters",
  "FunctionToString",
  "GlobalHandlers",
  "LinkedErrors",
];

// Errors only: no timings, clicks, sessions or recordings from the browser.
Sentry.init({
  dsn: env.PUBLIC_SENTRY_DSN,
  environment: env.PUBLIC_SENTRY_ENVIRONMENT,
  dataCollection,
  integrations: (defaults) =>
    defaults.filter(({ name }) => integrations.includes(name)),
  maxBreadcrumbs: 0,
  beforeSend: scrubEvent as (event: Sentry.ErrorEvent) => Sentry.ErrorEvent,
});

export const handleError: HandleClientError = ({ error, status, message }) =>
  status < 500 || !Sentry.isEnabled()
    ? { message }
    : { message, code: Sentry.captureException(error) };
