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
    }
    interface Platform {
      env: Record<string, any>;
    }
  }
}

export {};
