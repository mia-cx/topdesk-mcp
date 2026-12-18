import { Worker } from "node:worker_threads";
import { search } from "./catalog.js";

let active = 0;

export async function execute(code, call, signal = new AbortController().signal, discover = search) {
  signal.throwIfAborted();
  if (active >= 4) throw new Error("Too many concurrent scripts");
  const worker = new Worker(new URL("./sandbox.js", import.meta.url), {
    workerData: code, env: {}, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 96 }
  });
  active++;
  const stop = new AbortController();
  const abort = () => stop.abort(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(() => stop.abort(new Error("Code mode exceeded 30 seconds")), 30000);
  try {
    return await new Promise((resolve, reject) => {
      stop.signal.addEventListener("abort", () => reject(stop.signal.reason), { once: true });
      worker.on("error", reject);
      worker.on("exit", () => reject(new Error("Code mode worker stopped")));
      let count = 0;
      worker.on("message", async message => {
        if (stop.signal.aborted) return;
        if (message.error) return reject(new Error(message.error));
        if (message.done) return resolve(message.result);
        if (++count > 20) return reject(new Error("Code mode allows 20 calls per script"));
        try {
          const args = JSON.parse(message.json);
          const result = message.kind === "search" ? discover(args) : await call(args, stop.signal);
          if (!stop.signal.aborted) worker.postMessage({ id: message.id, json: JSON.stringify(result) });
        } catch (error) {
          if (!stop.signal.aborted) worker.postMessage({ id: message.id, error: error.message });
        }
      });
    });
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
    stop.abort();
    await worker.terminate();
    active--;
  }
}
