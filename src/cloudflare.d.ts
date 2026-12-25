/** The parts of the Workers runtime that the dashboard uses. */
declare module "cloudflare:workers" {
  export const env: Record<string, any>;
  export function waitUntil(promise: Promise<unknown>): void;
}
