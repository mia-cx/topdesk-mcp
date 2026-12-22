import { lookup } from "./catalog.js";

function details(operation) {
  try {
    return lookup(operation);
  } catch {
    return null;
  }
}

/**
 * Whether an error is a fault rather than a message for the client. The server's own messages are plain
 * Errors and wrong arguments are ZodErrors, so anything else is a bug, a timeout or a lost connection.
 */
const isFault = error => error?.constructor !== Error && !["ZodError", "AbortError"].includes(error?.name);

/**
 * Wraps `call` to time each TOPdesk operation and report faults. `monitor` has `time(name, run)`,
 * `done({ operation, outcome, milliseconds })`, which hears how each call went, and `report(error, call)`,
 * which returns a code to find the report by, or null. The client gets that code too.
 */
export function monitored(call, monitor) {
  async function run(args, signal, how, operation, parameters) {
    const started = Date.now();
    const done = outcome => monitor.done({ operation, outcome, milliseconds: Date.now() - started });
    try {
      const result = await call(args, signal, how);
      done((result.status ?? "dry run") + (result.headers?.age ? " from cache" : ""));
      return result;
    } catch (error) {
      const code = isFault(error) && monitor.report(error, {
        operation, milliseconds: Date.now() - started, parameters, dryRun: Boolean(args.dryRun)
      });
      done(code ? "fault" : "refused");
      throw code ? new Error(error.message + " (error code " + code + ")") : error;
    }
  }
  const timed = (args, signal, how) => {
    const known = details(args.operation);
    const operation = known ? args.operation : "Unknown operation";
    // Only the names that TOPdesk documents. The values can say what someone was looking for.
    const parameters = known?.parameters?.map(({ name }) => name).filter(name => Object.hasOwn(args.query ?? {}, name));
    return monitor.time(operation, () => run(args, signal, how, operation, parameters));
  };
  return call.recall ? Object.assign(timed, { recall: call.recall }) : timed;
}
