import { execFileSync } from "node:child_process";
import adapter from "@sveltejs/adapter-cloudflare";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

export default {
  preprocess: vitePreprocess(),
  kit: {
    adapter: adapter({ config: "wrangler.svelte.jsonc" }),
    // Instead of the time, so that staging and production get the same build of a commit, and Sentry can use
    // the source maps of either.
    version: { name: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim() },
    csp: {
      directives: { "default-src": ["self"], "style-src": ["self", "unsafe-inline"], "connect-src": ["self", "https://*.ingest.de.sentry.io"], "frame-ancestors": ["none"], "base-uri": ["none"], "form-action": ["self", "https://*.topdesk.net"] }
    }
  }
};
