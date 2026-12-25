import * as Sentry from "@sentry/browser";
import type { HandleClientError } from "@sveltejs/kit/hooks";
import { page } from "$app/state";
import {
  PUBLIC_SENTRY_DSN,
  PUBLIC_SENTRY_ENVIRONMENT,
  PUBLIC_SENTRY_RELEASE,
} from "$app/env/public";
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
  dsn: PUBLIC_SENTRY_DSN,
  environment: PUBLIC_SENTRY_ENVIRONMENT,
  release: PUBLIC_SENTRY_RELEASE,
  dataCollection,
  integrations: (defaults) =>
    defaults.filter(({ name }) => integrations.includes(name)),
  maxBreadcrumbs: 0,
  beforeSend: (event, hint) =>
    isSilent() ? null : (scrubEvent(event, hint) as Sentry.ErrorEvent),
});

export const handleError: HandleClientError = ({ kind, error }) =>
  kind !== "unknown" || !Sentry.isEnabled() || isSilent()
    ? undefined
    : {
        code: Sentry.captureException(error, {
          contexts: { page: { route: page.route.id } },
        }),
      };
