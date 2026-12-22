/** How long a TOPdesk answer may be reused. Edits made in TOPdesk itself can stay unseen this long. */
export const maxAgeSeconds = 30;
// Lengths in characters, to stay well inside a Durable Object's 128 MB.
const maxEntryLength = 2 * 1024 * 1024;
const maxTotalLength = 16 * 1024 * 1024;

/**
 * Recent TOPdesk answers for one tenant, held in memory only. Keys name both the credentials and the
 * request, so one identity never sees another's answers, while a write by any of them clears them all.
 * The local server uses it directly and the hosted Worker through a Durable Object, so every argument
 * and result is plain data.
 */
export class ReadCache {
  #entries = new Map();
  #length = 0;
  #version = crypto.randomUUID();
  #sweeping = false;

  /** Returns `{ json, age }` for a fresh answer, otherwise the `{ version }` to pass to `remember`. */
  recall(key) {
    const entry = this.#entries.get(key);
    const age = entry && (Date.now() - entry.stored) / 1000;
    return age < maxAgeSeconds ? { json: entry.json, age: Math.floor(age) } : { version: this.#version };
  }

  /**
   * Stores answers unless a write happened since `version` was read, because they may predate it.
   * `incident` lists the ID and number of an incident that no write to another incident can change.
   */
  remember(version, answers) {
    if (version !== this.#version) return;
    for (const { key, json, incident = null } of answers) {
      if (json.length > maxEntryLength) continue;
      this.#delete(key);
      this.#entries.set(key, { json, incident, stored: Date.now() });
      this.#length += json.length;
    }
    // Entries are in the order they were stored, so the oldest go first.
    for (const key of this.#entries.keys()) {
      if (this.#length <= maxTotalLength) break;
      this.#delete(key);
    }
    this.#sweepLater();
  }

  /** Drops everything a write may have changed: all answers except other, unlinked incidents. */
  forget(incident = null) {
    this.#version = crypto.randomUUID();
    for (const [key, entry] of this.#entries) {
      if (!incident || !entry.incident || entry.incident.includes(incident)) this.#delete(key);
    }
  }

  #delete(key) {
    this.#length -= this.#entries.get(key)?.json.length ?? 0;
    this.#entries.delete(key);
  }

  // Expired answers leave memory on time, even when no further request arrives.
  #sweepLater() {
    if (this.#sweeping || !this.#entries.size) return;
    this.#sweeping = true;
    const [oldest] = this.#entries.values();
    const timer = setTimeout(() => {
      this.#sweeping = false;
      for (const [key, { stored }] of this.#entries) {
        if (Date.now() - stored < maxAgeSeconds * 1000) break;
        this.#delete(key);
      }
      this.#sweepLater();
    }, Math.max(0, oldest.stored + maxAgeSeconds * 1000 - Date.now()));
    timer.unref?.();
  }
}
