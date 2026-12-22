/**
 * Something that shouldn't happen, with what's needed to find out why. The `details` go to Sentry, as far as
 * `faultDetails` in lib/scrub.js lists them: what was being done and how it went, never what TOPdesk or a
 * person wrote.
 */
export class Fault extends Error {
  name = "Fault";

  constructor(message, { cause, ...details } = {}) {
    super(message, { cause });
    this.details = details;
  }
}

/** TOPdesk couldn't be reached, didn't answer in time or sent something unreadable. */
export class TopdeskFault extends Fault {
  name = "TopdeskFault";
}
