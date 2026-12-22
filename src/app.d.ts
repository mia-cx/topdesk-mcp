declare global {
  namespace App {
    interface Error {
      message: string;
      /** Finds the report of a fault in Sentry. */
      code?: string;
    }
    interface Platform {
      env: Record<string, any>;
    }
  }
}

export {};
