import adapter from "@sveltejs/adapter-cloudflare";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

export default {
  preprocess: vitePreprocess(),
  kit: {
    adapter: adapter({ config: "wrangler.svelte.jsonc" }),
    // The deploy sets this to the commit. Otherwise it's the time, and staging and production would get
    // different builds of a commit, while Sentry has one set of source maps for it.
    version: { name: process.env.RELEASE },
    csp: {
      directives: { "default-src": ["self"], "style-src": ["self", "unsafe-inline"], "img-src": ["self", "data:"], "connect-src": ["self", "https://*.ingest.de.sentry.io"], "frame-ancestors": ["none"], "base-uri": ["none"], "form-action": ["self", "https://*.topdesk.net"] }
    }
  }
};
