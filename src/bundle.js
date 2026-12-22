import { isConditional } from "./client.js";
import { incidentList, incidentLookup } from "./incidents.js";

// Long enough for calls started together to arrive, short next to one TOPdesk request.
const gatherMs = 15;
const sharedRead = /^GET (?!\/tas\/api\/log(?:in|out)\b)/;

/**
 * Wraps `call` for one script to save TOPdesk requests. Identical reads in flight share one request.
 * Incidents requested together, as in `Promise.all`, are first loaded into the read cache with one
 * list request, so `call.recall` must be there; an incident the list leaves out is requested by itself.
 * A script that uses several identities passes the same `inFlight` for each, with their name in `as`.
 */
export function bundleReads(call, inFlight = new Map(), as = null) {
  const waiting = { id: new Map(), number: new Map() };
  let refused = false;

  async function load(kind, signal) {
    const batch = waiting[kind];
    waiting[kind] = new Map();
    const values = [...batch.keys()].sort();
    try {
      if (values.length < 2 || refused) return;
      const response = await call({
        operation: incidentList,
        query: { query: kind + "=in=(" + values.map(value => '"' + value + '"').join(",") + ")", pageSize: values.length, all: true }
      }, signal);
      refused = !response.ok;
      if (refused) console.warn("TOPdesk refused an incident batch by " + kind + ": HTTP " + response.status);
    } catch (error) {
      refused = true;
      console.warn("Incident batch failed: " + error.message);
    } finally {
      for (const done of batch.values()) done();
    }
  }

  async function read(args, signal) {
    const lookup = call.recall && !refused && incidentLookup(args);
    if (lookup) {
      const recalled = await call.recall(args);
      if (recalled) return recalled;
      // Without a cache to load into, a list request would only come on top of the single ones.
      if (recalled === undefined) return call(args, signal);
      const batch = waiting[lookup.kind];
      if (!batch.size) setTimeout(load, gatherMs, lookup.kind, signal);
      await new Promise(resolve => {
        const others = batch.get(lookup.value);
        batch.set(lookup.value, () => { others?.(); resolve(); });
      });
    }
    return call(args, signal);
  }

  return async function bundled(args, signal) {
    if (!sharedRead.test(args?.operation)) {
      // A read that started before a write or sign-in must not answer one that comes after it.
      inFlight.clear();
      try {
        return await call(args, signal);
      } finally {
        inFlight.clear();
      }
    }
    if (isConditional(args)) return call(args, signal);
    const key = JSON.stringify([as, args]);
    if (!inFlight.has(key)) {
      const pending = read(args, signal).finally(() => {
        if (inFlight.get(key) === pending) inFlight.delete(key);
      });
      inFlight.set(key, pending);
    }
    return inFlight.get(key);
  };
}
