import { error, fail, redirect } from "@sveltejs/kit";
import {
  adminMembership,
  audit,
  formActor,
  hidingDetail,
  signedIn,
  type FoundModules,
  type Redactions,
} from "$lib/server/dashboard";
import { orgStore } from "../../../../../../worker-connections.js";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = async (event) => {
  const { isAdmin } = await event.parent();
  if (!isAdmin) error(403, "Only organisation admins can do that.");
  const { env, user } = await signedIn(event);
  const { org, tenant } = event.params;
  const store = orgStore(env, org);
  const methods: { host: string }[] = await store.listMethods();
  if (!methods.some(({ host }) => host === tenant))
    error(404, "Environment not found.");
  const [redactions, found]: [Redactions, FoundModules] = await Promise.all([
    store.environmentRedactions(tenant),
    store.findModules(tenant, user),
  ]);
  const {
    texts,
    countries,
    countryList,
    words,
    questions,
    patterns,
    codeLength,
    kinds,
    modules,
  } = redactions;
  const labels = new Map(
    found.assetFields.map(({ field, label }) => [field, label]),
  );
  // What's hidden already stays in sight, also when TOPdesk doesn't answer for it anymore.
  const shown = ({ type, hidden }: { type: string; hidden: unknown[] }) =>
    found.types.includes(type) || hidden.length > 0;
  return {
    host: tenant,
    texts,
    countries,
    countryList,
    words,
    questions,
    patterns,
    codeLength,
    kinds,
    modules: modules
      .map(({ label, records }) => ({
        label,
        records: records.filter(shown).map(({ type, label, hidden }) => ({
          type,
          label,
          hidden: hidden.map(({ field, label }) => labels.get(field) ?? label),
        })),
      }))
      .filter(({ records }) => records.length),
    missing: modules.flatMap(({ records }) =>
      records
        .filter((record) => !shown(record))
        .map(({ type, label }) => ({ type, label })),
    ),
  };
};

export const actions = {
  default: async (event) => {
    const { env, user, orgId, form } = await formActor(event);
    await adminMembership(env, user, orgId);
    const { tenant } = event.params;
    /** What was entered in a text box with one thing per line. */
    const lines = (name: string) =>
      String(form.get(name) ?? "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    const values = {
      texts: form.getAll("texts").map(String),
      countries: form.getAll("countries").map(String),
      words: lines("words"),
      questions: lines("questions"),
      // It's only in the form while its kind of text is ticked.
      codeLength: form.has("codeLength")
        ? Number(form.get("codeLength"))
        : undefined,
      // Spaces can be part of a pattern.
      patterns: form.getAll("patterns").map(String).filter(Boolean),
    };
    const {
      error: message,
      added,
      removed,
    } = await orgStore(env, orgId).saveHiddenTexts(tenant, values);
    if (message) return fail(400, { values, message });
    if (added.length || removed.length)
      await audit(env, orgId, user, "Changed redaction", {
        environment: tenant,
        target: "Text",
        detail: hidingDetail(added, removed),
      });
    redirect(303, "/orgs/" + orgId + "/environments/" + tenant);
  },
} satisfies Actions;
