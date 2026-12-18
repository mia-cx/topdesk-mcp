import { parse } from "yaml";
import { gzipSync } from "node:zlib";
import { writeFile, rename } from "node:fs/promises";
import assert from "node:assert/strict";

const portal = "https://developers.topdesk.com";

async function download(path) {
  const url = new URL(path, portal);
  assert.equal(url.origin, portal);
  const response = await fetch(url, { signal: AbortSignal.timeout(30000), redirect: "error" });
  if (!response.ok) throw new Error(url + " returned " + response.status);
  return response.text();
}

// Read the same version menu as the explorer, without running downloaded code.
async function specifications() {
  const shell = await download("/js/explorer.js");
  const route = shell.match(/name:"explorer",path:"\/explorer",component:.*?\.then/);
  assert(route, "TOPdesk changed its explorer loader");
  const chunks = [...route[0].matchAll(/\.e\((\d+)\)/g)];
  const menu = {};
  for (const [, id] of chunks.reverse()) {
    const script = await download("/js/" + id + ".js");
    for (const [, json] of script.matchAll(/JSON\.parse\('(\{[^']+?\})'\)/g)) {
      if (json.includes('"versions":[') && json.includes('"fileName":')) {
        Object.assign(menu, JSON.parse(json));
      }
    }
    if (menu.incident && menu.oauth) break;
  }
  const home = await download("/js/home.js");
  const families = [...home.matchAll(/href:"explorer\/\?page=([\w-]+)"/g)].map(m => m[1]);
  assert(families.length >= 17 && families.every(key => menu[key]), "Incomplete API menu");
  const files = {};
  for (const [key, { versions }] of Object.entries(menu)) {
    if (key === "knowledge-base") {
      for (const version of versions) files[version.key] = version.fileName;
    } else {
      files[key] = versions[0].fileName;
    }
  }
  return files;
}

async function reporting() {
  const page = await download("/odata_ui/");
  const index = page.match(/src="(\/odata_ui\/assets\/index-[\w-]+\.js)"/);
  assert(index, "OData dictionary index missing");
  const bundle = await download(index[1]);
  const app = bundle.match(/import\("\.\/(the-app-[\w-]+\.js)"\)/);
  assert(app, "OData dictionary bundle missing");
  const source = await download("/odata_ui/assets/" + app[1]);
  const rows = source.match(/Table Name\tColumn Name\tType of data\tLinks to table\tDescriptions\r?\n([^\x60]+)/);
  assert(rows, "OData dictionary format changed");
  const tables = Object.create(null);
  for (const row of rows[1].trimEnd().split(/\r?\n/)) {
    const [name, field, type, link] = row.split("\t");
    assert(name && field && type, "Invalid reporting field in " + name);
    tables[name] ??= Object.create(null);
    tables[name][field] = link ? { type, link } : { type };
  }
  return tables;
}

function normalize(spec) {
  const base = (spec.basePath ?? spec.servers?.[0].url ?? "").replace(/^https?:\/\/[^/]+/, "");
  function resolve(value) {
    if (!value?.$ref) return value;
    const target = value.$ref.slice(2).split("/").reduce((node, key) => node?.[key], spec);
    assert(target, "Missing definition " + value.$ref);
    return target;
  }

  const operations = {};
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const [verb, op] of Object.entries(item)) {
      if (verb === "parameters" || verb.startsWith("x-")) continue;
      assert.match(verb, /^(get|post|put|patch|delete|head|options)$/);
      const route = base + path;
      assert.match(route, /^\/(?!\/)[^?#\\]+$/);
      const parameters = [...item.parameters ?? [], ...op.parameters ?? []].map(resolve)
        .filter(p => p.name.toLowerCase() !== "authorization");
      const request = resolve(op.requestBody);
      const responses = {};
      for (const [status, response] of Object.entries(op.responses)) {
        if (!status.startsWith("2")) continue;
        const { schema, content } = resolve(response);
        responses[status] = content ?? schema ?? {};
      }
      const media = request ? Object.keys(request.content) : op.consumes ?? spec.consumes ?? [];
      const key = verb.toUpperCase() + " " + route;
      operations[key] = {
        summary: op.summary ?? op.operationId ?? op.description?.split("\n")[0]?.slice(0, 150) ?? key,
        operationId: op.operationId,
        tags: op.tags,
        parameters,
        request,
        media,
        produces: op.produces ?? spec.produces,
        responses,
        deprecated: op.deprecated,
        swagger: spec.swagger
      };
    }
  }
  return { operations, definitions: spec.definitions, components: { schemas: spec.components?.schemas } };
}

const files = await specifications();
const modules = {};
for (const [name, file] of Object.entries(files)) {
  assert.match(file, /^[\w.-]+\.(json|yaml)$/);
  const text = await download("/swagger/" + file);
  const spec = file.endsWith(".json") ? JSON.parse(text) : parse(text);
  modules[name] = normalize(spec);
  console.log(name, file, Object.keys(modules[name].operations).length);
}
const tables = await reporting();
const routes = new Set(Object.values(modules).flatMap(m => Object.keys(m.operations)));
const fields = Object.values(tables).reduce((count, t) => count + Object.keys(t).length, 0);
console.log(routes.size, "distinct operations,", Object.keys(tables).length, "tables,", fields, "fields");
assert(routes.size >= 606 && Object.keys(tables).length >= 388 && fields >= 2592,
  "Coverage dropped. Check upstream changes before replacing the snapshot.");

const json = JSON.stringify({ files, modules, tables }, (key, value) => {
  if (key === "description" && typeof value === "string") return value.slice(0, 350);
  if (key === "examples" || key.startsWith("x-")) return undefined;
  return value;
});
const tmp = new URL("../catalog.json.gz.tmp", import.meta.url);
await writeFile(tmp, gzipSync(json, { level: 9 }));
await rename(tmp, new URL("../catalog.json.gz", import.meta.url));
