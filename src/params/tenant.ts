import type { ParamMatcher } from "@sveltejs/kit";

/** An environment is known by its TOPdesk host. */
export const match: ParamMatcher = (param) => param.endsWith(".topdesk.net");
