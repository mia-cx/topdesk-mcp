import { error, fail, redirect } from "@sveltejs/kit";
import {
  adminMembership,
  audit,
  formActor,
  namedFields,
  signedIn,
  typedValue,
  type CustomSetting,
} from "$lib/server/dashboard";
import { orgStore } from "../../../../../../../worker-connections.js";
import type { Actions, PageServerLoad, RequestEvent } from "./$types";

/** What the audit log calls the properties that changed. */
const changeLabels: Record<string, string> = {
  type: "records",
  behaviour: "what it does",
  choose: "when it's required",
  fields: "when it's required",
};

const environmentPath = ({ params }: Pick<RequestEvent, "params">) =>
  "/orgs/" + params.org + "/environments/" + params.tenant;

export const load: PageServerLoad = async (event) => {
  const { isAdmin } = await event.parent();
  if (!isAdmin) error(403, "Only organisation admins can do that.");
  const { env, user } = await signedIn(event);
  const { org, tenant, setting: id } = event.params;
  const store = orgStore(env, org);
  const [{ settings, types }, methods] = await Promise.all([
    store.environmentSettings(tenant),
    store.listMethods(),
  ]);
  if (!methods.some(({ host }: { host: string }) => host === tenant))
    error(404, "Environment not found.");
  const setting: CustomSetting | null =
    settings.find((item: CustomSetting) => item.id === id) ?? null;
  if (!setting && id !== "new") error(404, "Setting not found.");
  const type = setting?.type ?? "incident";
  return {
    host: tenant,
    /** The names of the fields that the page starts with. It asks for others itself, because those can take longer. */
    named: {
      type,
      fields:
        type === "asset"
          ? null
          : await namedFields(env, org, tenant, type, user),
    },
    setting: setting && { ...setting, value: typedValue(setting) },
    types: types as {
      type: string;
      label: string;
      kinds: string[];
      byName: boolean;
    }[],
  };
};

export const actions = {
  save: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
    await adminMembership(env, user, orgId);
    const { tenant, setting: id } = event.params;
    const values = {
      name: field("name"),
      description: field("description"),
      type: field("type"),
      kind: field("kind"),
      tab: Number(field("tab")),
      number: Number(field("number")),
      field: field("field"),
      behaviour: field("behaviour"),
      value: field("value"),
      choose: field("choose"),
      fields: field("fields")
        .split(/[\s,]+/)
        .filter(Boolean),
    };
    const { error: message, changed } = await orgStore(env, orgId).saveSetting(
      tenant,
      id === "new" ? null : id,
      values,
    );
    if (message) return fail(400, { values, message });
    if (id === "new" || changed.length)
      await audit(
        env,
        orgId,
        user,
        id === "new" ? "Added a custom setting" : "Changed a custom setting",
        {
          environment: tenant,
          target: values.name,
          detail:
            id === "new"
              ? undefined
              : [
                  ...new Set(
                    changed.map((key: string) => changeLabels[key] ?? key),
                  ),
                ].join(", "),
        },
      );
    redirect(303, environmentPath(event));
  },
  delete: async (event) => {
    const { env, user, orgId } = await formActor(event);
    await adminMembership(env, user, orgId);
    const { tenant, setting: id } = event.params;
    const name = await orgStore(env, orgId).removeSetting(tenant, id);
    if (name)
      await audit(env, orgId, user, "Deleted a custom setting", {
        environment: tenant,
        target: name,
      });
    redirect(303, environmentPath(event));
  },
} satisfies Actions;
