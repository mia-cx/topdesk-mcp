import { lookup } from "./catalog.js";

function isKnown(operation) {
  try {
    return Boolean(lookup(operation));
  } catch {
    return false;
  }
}

/**
 * Whether an error is a fault rather than a message for the client. The server's own messages are plain
 * Errors and wrong arguments are ZodErrors, so anything else is a bug, a timeout or a lost connection.
 */
const isFault = error => error?.constructor !== Error && !["ZodError", "AbortError"].includes(error?.name);

/**
 * Wraps `call` to time each TOPdesk operation and report faults. `monitor` has `time(name, run)` and
 * `report(error)`, which returns a code to find the report by, or null. The client gets that code too.
 */
export function monitored(call, monitor) {
  async function run(args, signal) {
    try {
      return await call(args, signal);
    } catch (error) {
      const code = isFault(error) && monitor.report(error);
      throw code ? new Error(error.message + " (error code " + code + ")") : error;
    }
  }
  const timed = (args, signal) =>
    monitor.time(isKnown(args.operation) ? args.operation : "Unknown operation", () => run(args, signal));
  return call.recall ? Object.assign(timed, { recall: call.recall }) : timed;
}
