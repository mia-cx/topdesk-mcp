import { RpcTarget } from "cloudflare:workers";
import { search } from "./catalog.js";

// Only JSON crosses the isolate boundary. Credentials and limits live in the parent.
class Tools extends RpcTarget {
  #count = 0;
  #call;
  #signal;

  constructor(call, signal) {
    super();
    this.#call = call;
    this.#signal = signal;
  }

  async invoke(kind, json) {
    this.#signal.throwIfAborted();
    if (++this.#count > 20) throw new Error("Code mode allows 20 calls per script");
    if (typeof json !== "string") throw new Error("Expected JSON");
    const args = JSON.parse(json);
    if (kind === "search") return JSON.stringify(search(args));
    if (kind === "call") return JSON.stringify(await this.#call(args, this.#signal));
    throw new Error("Unknown tool");
  }
}

export async function executeWorker(loader, code, call, signal) {
  const stop = new AbortController();
  const deadline = AbortSignal.any([signal, stop.signal, AbortSignal.timeout(30000)]);
  deadline.throwIfAborted();
  const worker = loader.load({
    compatibilityDate: "2026-10-01",
    globalOutbound: null,
    limits: { cpuMs: 1500 },
    mainModule: "script.js",
    modules: {
      "script.js": `
        import { WorkerEntrypoint } from "cloudflare:workers";
        export default class extends WorkerEntrypoint {
          async run(tools) {
            const search = async (args = {}) => JSON.parse(await tools.invoke("search", JSON.stringify(args)));
            const call = async args => JSON.parse(await tools.invoke("call", JSON.stringify(args)));
            const result = await (async () => {
              ${code}
            })();
            return JSON.stringify(result ?? null);
          }
        }`
    }
  });
  const aborted = new Promise((_, reject) => {
    deadline.addEventListener("abort", () => reject(deadline.reason), { once: true });
  });
  try {
    const result = worker.getEntrypoint().run(new Tools(call, deadline));
    return JSON.parse(await Promise.race([result, aborted]));
  } finally {
    stop.abort();
  }
}
