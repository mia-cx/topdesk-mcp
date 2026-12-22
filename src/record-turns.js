import { normalize } from "./incidents.js";

// Longer than the four requests of one change can take together. It only counts when a turn was never ended.
const maxTurnMs = 90_000;

/**
 * Lets the changes to one TOPdesk record take turns, because they would otherwise see each other's temporary
 * values, see `customSettings`. The hosted server has one per tenant, in the same Durable Object as the read
 * cache, so that separate MCP requests wait for each other too. It's held in memory only.
 */
export class RecordTurns {
  #turns = new Map();

  /**
   * Waits for the earlier changes to any of these `{ type, value }` records, and returns the ID to pass to
   * `endTurn`. A record can be named by ID or by number, so those wait for each other too.
   */
  async takeTurn(records) {
    const keys = records.map(({ type, value }) => ({ type, value: normalize(value), byId: /^[0-9a-f]{32}$/.test(normalize(value)) }));
    const overlaps = turn => turn.keys.some(other => keys.some(({ type, value, byId }) =>
      other.type === type && (other.byId !== byId || other.value === value)));
    const earlier = [...this.#turns.values()].filter(overlaps);
    const id = crypto.randomUUID();
    const { promise, resolve } = Promise.withResolvers();
    this.#turns.set(id, { keys, done: promise, end: resolve });
    await Promise.all(earlier.map(({ done }) => done));
    setTimeout(() => this.endTurn(id), maxTurnMs).unref?.();
    return id;
  }

  endTurn(id) {
    this.#turns.get(id)?.end();
    this.#turns.delete(id);
  }
}
