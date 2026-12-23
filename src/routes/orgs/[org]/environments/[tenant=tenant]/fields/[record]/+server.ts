import { error, json } from "@sveltejs/kit";
import { namedFields, signedInAdmin } from "$lib/server/dashboard";
import { orgStore } from "../../../../../../../worker-connections.js";
import type { RequestHandler } from "./$types";

/** The names of a record's fields, for a custom setting whose type of record an admin just chose. */
export const GET: RequestHandler = async (event) => {
  const { env, user } = await signedInAdmin(event);
  const { org, tenant, record } = event.params;
  const methods: { host: string }[] = await orgStore(env, org).listMethods();
  if (!methods.some(({ host }) => host === tenant))
    error(404, "Environment not found.");
  return json(await namedFields(env, org, tenant, record, user));
};
