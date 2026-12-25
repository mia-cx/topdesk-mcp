import adapter from "@sveltejs/adapter-cloudflare";
import tailwindcss from "@tailwindcss/vite";
import { sveltekit } from "@sveltejs/kit/vite";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    tailwindcss(),
    sveltekit({
      preprocess: vitePreprocess(),
      adapter: adapter({ config: "wrangler.svelte.jsonc" }),
      alias: { $lib: "src/lib" },
      // The deploy sets this to the commit. Otherwise it's the time, and staging and production would get
      // different builds of a commit, while Sentry has one set of source maps for it.
      version: { name: process.env.RELEASE },
      csp: {
        directives: { "default-src": ["self"], "style-src": ["self", "unsafe-inline"], "img-src": ["self", "data:"], "connect-src": ["self", "https://*.ingest.de.sentry.io"], "frame-ancestors": ["none"], "base-uri": ["none"], "form-action": ["self", "https://*.topdesk.net"] }
      }
    })
  ],
  // The deploy gives the source maps to Sentry. The Worker's own map builds on the ones of the dashboard.
  build: { sourcemap: true }
});
