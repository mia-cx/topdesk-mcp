import * as Sentry from "@sentry/browser";
import type { HandleClientError } from "@sveltejs/kit";
import { page } from "$app/state";
import { env } from "$env/dynamic/public";
import { dataCollection, scrubEvent } from "$lib/scrub.js";

// Without Dedupe, as in monitoring.js.
const integrations = [
  "EventFilters",
  "FunctionToString",
  "GlobalHandlers",
  "LinkedErrors",
];

/** An organisation's pages report nothing until it's known that it has no zero data retention. */
const isSilent = () =>
  /^\/orgs\/org_/.test(location.pathname) && page.data?.zeroRetention !== false;

// Errors only: no timings, clicks, sessions or recordings from the browser.
Sentry.init({
  dsn: env.PUBLIC_SENTRY_DSN,
  environment: env.PUBLIC_SENTRY_ENVIRONMENT,
  release: env.PUBLIC_SENTRY_RELEASE,
  dataCollection,
  integrations: (defaults) =>
    defaults.filter(({ name }) => integrations.includes(name)),
  maxBreadcrumbs: 0,
  beforeSend: (event, hint) =>
    isSilent() ? null : (scrubEvent(event, hint) as Sentry.ErrorEvent),
});

export const handleError: HandleClientError = ({ error, status, message }) =>
  status < 500 || !Sentry.isEnabled() || isSilent()
    ? { message }
    : {
        message,
        code: Sentry.captureException(error, {
          contexts: { page: { route: page.route.id } },
        }),
      };
