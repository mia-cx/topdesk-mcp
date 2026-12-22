import adapter from "@sveltejs/adapter-cloudflare";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

export default {
  preprocess: vitePreprocess(),
  kit: {
    adapter: adapter({ config: "wrangler.svelte.jsonc" }),
    csp: {
      directives: { "default-src": ["self"], "style-src": ["self", "unsafe-inline"], "connect-src": ["self", "https://*.ingest.de.sentry.io"], "frame-ancestors": ["none"], "base-uri": ["none"], "form-action": ["self", "https://*.topdesk.net"] }
    }
  }
};
