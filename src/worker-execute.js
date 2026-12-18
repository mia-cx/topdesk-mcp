import { RpcTarget } from "cloudflare:workers";

// Only JSON crosses the isolate boundary. Credentials and limits live in the parent.
class Tools extends RpcTarget {
  #count = 0;
  #call;
  #discover;
  #signal;

  constructor(call, signal, discover) {
    super();
    this.#call = call;
    this.#discover = discover;
    this.#signal = signal;
  }

  async invoke(kind, json) {
    this.#signal.throwIfAborted();
    if (++this.#count > 20) throw new Error("Code mode allows 20 calls per script");
    if (typeof json !== "string") throw new Error("Expected JSON");
    const args = JSON.parse(json);
    if (kind === "search") return JSON.stringify(this.#discover(args));
    if (kind === "call") return JSON.stringify(await this.#call(args, this.#signal));
    throw new Error("Unknown tool");
  }
}

export async function executeWorker(loader, code, call, signal, discover) {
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
            let pending = 0;
            const invoke = async (kind, args) => {
              pending++;
              try {
                return JSON.parse(await tools.invoke(kind, JSON.stringify(args)));
              } finally {
                pending--;
              }
            };
            const search = (args = {}) => invoke("search", args);
            const call = args => invoke("call", args);
            const result = await (async () => {
              ${code}
            })();
            if (pending) throw new Error("Await all calls before returning");
            return JSON.stringify(result ?? null);
          }
        }`
    }
  });
  const aborted = new Promise((_, reject) => {
    deadline.addEventListener("abort", () => reject(deadline.reason), { once: true });
  });
  try {
    const result = worker.getEntrypoint().run(new Tools(call, deadline, discover));
    return JSON.parse(await Promise.race([result, aborted]));
  } finally {
    stop.abort();
  }
}
