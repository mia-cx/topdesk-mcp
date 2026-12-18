import { parentPort, workerData } from "node:worker_threads";
import { getQuickJS } from "quickjs-emscripten";

// One disposable WebAssembly interpreter per script. The parent owns HTTP and credentials.
const engine = await getQuickJS();
const vm = engine.newContext();
vm.runtime.setMemoryLimit(48 * 1024 * 1024);
vm.runtime.setMaxStackSize(512 * 1024);
let deadline;
vm.runtime.setInterruptHandler(() => Date.now() >= deadline);
const pending = new Map();
let sequence = 0;

for (const kind of ["search", "call"]) {
  vm.newFunction(kind, json => {
    if (vm.typeof(json) !== "string") throw new Error("Expected JSON input");
    if (++sequence > 20) throw new Error("Code mode allows 20 calls per script");
    const deferred = vm.newPromise();
    pending.set(sequence, deferred);
    parentPort.postMessage({ kind, id: sequence, json: vm.getString(json) });
    return deferred.handle;
  }).consume(fn => vm.setProp(vm.global, "_" + kind, fn));
}

const source = [
  "(async () => {",
  "const search = async (args = {}) => JSON.parse(await _search(JSON.stringify(args)));",
  "const call = async args => JSON.parse(await _call(JSON.stringify(args)));",
  "const result = await (async () => {", workerData, "})();",
  "return JSON.stringify(result ?? null);",
  "})()"
].join("\n");

let script;
function run(reply) {
  // Time spent waiting for the tenant is covered by the parent's wall-clock limit.
  deadline = Date.now() + 1500;
  try {
    if (!reply) {
      script = vm.unwrapResult(vm.evalCode(source));
    } else {
      const deferred = pending.get(reply.id);
      pending.delete(reply.id);
      if (reply.error) vm.newError(reply.error).consume(error => deferred.reject(error));
      else vm.newString(reply.json).consume(value => deferred.resolve(value));
    }
    vm.unwrapResult(vm.runtime.executePendingJobs());
    const state = vm.getPromiseState(script);
    if (state.type === "pending") {
      if (!pending.size) throw new Error("Script is waiting on an unresolved promise");
      return;
    }
    const json = vm.unwrapResult(state).consume(value => vm.getString(value));
    if (pending.size) throw new Error("Await all calls before returning");
    parentPort.postMessage({ done: true, result: JSON.parse(json) });
  } catch (error) {
    parentPort.postMessage({ error: String(error?.message ?? error) || "Script failed" });
  }
}

parentPort.on("message", run);
run();
