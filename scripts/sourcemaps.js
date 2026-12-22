import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Gives Sentry the source maps of the last build, for the release in the first argument. Sentry finds them by
// file name, so the scripts stay as they were deployed.
const [release] = process.argv.slice(2);
if (!release) throw new Error("Usage: npm run sourcemaps -- <release>");
const env = { SENTRY_ORG: "mia-cx", SENTRY_PROJECT: "topdesk-mcp", ...process.env };

/** Makes a map name its sources from the root of the repository, such as `src/worker.js`. */
function tidy(file) {
  const map = JSON.parse(readFileSync(file, "utf8"));
  map.sources = map.sources.map(source => "/" + decodeURIComponent(source).replace(/^(\.\.?\/)+/, ""));
  writeFileSync(file, JSON.stringify(map));
}

for (const directory of [".scratch/dist", ".svelte-kit/cloudflare"]) {
  for (const file of readdirSync(directory, { recursive: true })) if (file.endsWith(".map")) tidy(join(directory, file));
  execFileSync("sentry", ["sourcemap", "upload", directory, "--release", release, "--no-rewrite"], { env, stdio: "inherit" });
}
