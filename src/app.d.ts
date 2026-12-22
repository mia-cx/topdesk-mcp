declare global {
  namespace App {
    interface Error {
      message: string;
      /** Finds the report of a fault in Sentry. */
      code?: string;
    }
    interface Locals {
      /** Whether the organisation the page is about has zero data retention. */
      zeroRetention?: boolean;
      /** The signed-in user's account, once something on the page asked for it. */
      account?: Promise<import("$lib/server/dashboard").Account>;
    }
    interface Platform {
      env: Record<string, any>;
      ctx: { waitUntil(promise: Promise<unknown>): void };
    }
  }
}

export {};
