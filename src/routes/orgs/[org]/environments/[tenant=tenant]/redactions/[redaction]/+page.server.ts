import { error, fail, redirect } from "@sveltejs/kit";
import {
  adminMembership,
  audit,
  formActor,
  signedIn,
  type Redaction,
} from "$lib/server/dashboard";
import { orgStore } from "../../../../../../../worker-connections.js";
import type { Actions, PageServerLoad, RequestEvent } from "./$types";

const environmentPath = ({ params }: Pick<RequestEvent, "params">) =>
  "/orgs/" + params.org + "/environments/" + params.tenant;

export const load: PageServerLoad = async (event) => {
  const { isAdmin } = await event.parent();
  if (!isAdmin) error(403, "Only organisation admins can do that.");
  const { env } = await signedIn(event);
  const { org, tenant, redaction: id } = event.params;
  const store = orgStore(env, org);
  const [{ redactions }, options, methods] = await Promise.all([
    store.environmentSettings(tenant),
    store.redactionOptions(),
    store.listMethods(),
  ]);
  if (!methods.some(({ host }: { host: string }) => host === tenant))
    error(404, "Environment not found.");
  const redaction: Redaction | null =
    redactions.find((item: Redaction) => item.id === id) ?? null;
  if (!redaction && id !== "new") error(404, "Redaction not found.");
  return {
    host: tenant,
    redaction,
    ...(options as {
      kinds: { kind: string; label: string }[];
      types: { type: string; label: string }[];
      fieldNames: string[];
    }),
  };
};

export const actions = {
  save: async (event) => {
    const { env, user, orgId, field, form } = await formActor(event);
    await adminMembership(env, user, orgId);
    const { tenant, redaction: id } = event.params;
    const values = {
      kind: field("kind"),
      field: field("field"),
      type: field("type") === "all" ? "" : field("type"),
      // Spaces can be part of a pattern.
      pattern: String(form.get("pattern") ?? ""),
    };
    const {
      error: message,
      name,
      changed,
    } = await orgStore(env, orgId).saveRedaction(
      tenant,
      id === "new" ? null : id,
      values,
    );
    if (message) return fail(400, { values, message });
    if (changed)
      await audit(
        env,
        orgId,
        user,
        id === "new" ? "Added a redaction" : "Changed a redaction",
        { environment: tenant, target: name },
      );
    redirect(303, environmentPath(event));
  },
  delete: async (event) => {
    const { env, user, orgId } = await formActor(event);
    await adminMembership(env, user, orgId);
    const { tenant, redaction: id } = event.params;
    const name = await orgStore(env, orgId).removeRedaction(tenant, id);
    if (name)
      await audit(env, orgId, user, "Deleted a redaction", {
        environment: tenant,
        target: name,
      });
    redirect(303, environmentPath(event));
  },
} satisfies Actions;
