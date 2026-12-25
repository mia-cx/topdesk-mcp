import { defineParams } from "@sveltejs/kit/params";

export const params = defineParams({
  /** A sign-in method's ID, or `new`. */
  method: (param) =>
    param === "new" || param.startsWith("env_") ? param : undefined,
  /** An environment is known by its TOPdesk host. */
  tenant: (param) => (param.endsWith(".topdesk.net") ? param : undefined),
});
