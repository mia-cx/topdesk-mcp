import { defineEnvVars } from "@sveltejs/kit/env";

// Without a schema a variable is required, and the Worker doesn't start without it.
const optional = { public: true, schema: (value?: string) => value };

/** What the browser needs to report faults to Sentry. */
export const variables = defineEnvVars({
  PUBLIC_SENTRY_DSN: optional,
  PUBLIC_SENTRY_ENVIRONMENT: optional,
  PUBLIC_SENTRY_RELEASE: optional,
});
