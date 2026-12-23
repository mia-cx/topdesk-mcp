import { error, fail, redirect } from "@sveltejs/kit";
import {
  adminMembership,
  audit,
  formActor,
  hidingDetail,
  signedIn,
  type FoundModules,
  type OptionalField,
  type Redactions,
} from "$lib/server/dashboard";
import { orgStore } from "../../../../../../../worker-connections.js";
import type { Actions, PageServerLoad } from "./$types";

type RecordType = {
  label: string;
  groups: {
    label: string;
    main: boolean;
    /** The field that hides all of them, when they're a part of the record. */
    whole: string | null;
    fields: { field: string; label: string }[];
  }[];
  /** The tabs with optional fields. */
  tabs: {
    field: string;
    label: string;
    kinds: { kind: string; label: string }[];
  }[];
};

export const load: PageServerLoad = async (event) => {
  const { isAdmin } = await event.parent();
  if (!isAdmin) error(403, "Only organisation admins can do that.");
  const { env, user } = await signedIn(event);
  const { org, tenant, record: type } = event.params;
  const store = orgStore(env, org);
  const [methods, record]: [{ host: string }[], RecordType | null] =
    await Promise.all([store.listMethods(), store.recordType(type)]);
  if (!record || !methods.some(({ host }) => host === tenant))
    error(404, "Page not found.");
  const redactions: Redactions = await store.environmentRedactions(tenant);
  const saved = redactions.modules
    .flatMap(({ records }) => records)
    .find((item) => item.type === type);
  const hidden = saved?.hidden ?? [];
  if (type === "asset") {
    // Each TOPdesk has its own fields for assets.
    const { assetFields }: FoundModules = await store.findModules(tenant, user);
    const known = new Set(assetFields.map(({ field }) => field));
    const fields = [
      ...hidden.filter(({ field }) => !known.has(field)),
      ...assetFields,
    ];
    record.groups = fields.length
      ? [{ label: "Fields", main: true, whole: null, fields }]
      : [];
  }
  const optional: OptionalField[] = await store.fieldNames(tenant, type, user);
  return {
    host: tenant,
    type,
    ...record,
    tabs: record.tabs.map((tab) => ({
      ...tab,
      kinds: tab.kinds.map((kind) => ({
        ...kind,
        fields: optional.filter(({ field }) =>
          field.startsWith(tab.field + "." + kind.kind),
        ),
      })),
    })),
    hidden: hidden.map(({ field }) => field),
    everywhere: saved?.everywhere ?? false,
  };
};

export const actions = {
  default: async (event) => {
    const { env, user, orgId, form } = await formActor(event);
    await adminMembership(env, user, orgId);
    const { tenant, record: type } = event.params;
    const store = orgStore(env, orgId);
    const record: RecordType | null = await store.recordType(type);
    if (!record) error(404, "Page not found.");
    const fields = form.getAll("fields").map(String);
    const everywhere = form.has("everywhere");
    const {
      error: message,
      added,
      removed,
    } = await store.saveHiddenFields(tenant, type, fields, everywhere);
    if (message) return fail(400, { fields, everywhere, message });
    if (added.length || removed.length)
      await audit(env, orgId, user, "Changed redaction", {
        environment: tenant,
        target: record.label,
        detail: hidingDetail(
          await store.loggedFields(tenant, type, added),
          await store.loggedFields(tenant, type, removed),
        ),
      });
    redirect(303, "/orgs/" + orgId + "/environments/" + tenant + "/redaction");
  },
} satisfies Actions;
