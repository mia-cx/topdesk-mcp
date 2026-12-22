import type { ParamMatcher } from "@sveltejs/kit";

/** A sign-in method's ID, or `new`. */
export const match: ParamMatcher = (param) =>
  param === "new" || param.startsWith("env_");
