import tailwindcss from "@tailwindcss/vite";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";

// The deploy gives the source maps to Sentry. The Worker's own map builds on the ones of the dashboard.
export default defineConfig({ plugins: [tailwindcss(), sveltekit()], build: { sourcemap: true } });
