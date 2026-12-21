import { error, fail, redirect } from "@sveltejs/kit";
import { actor, adminMembership, signedIn } from "$lib/server/dashboard";
import {
  environmentId,
  modes,
  orgStore,
  tenantName,
} from "../../../../../worker-connections.js";
import type { Actions, PageServerLoad, RequestEvent } from "./$types";

type Environment = { envId: string; url: string; mode: string; id: string };

const maxCredentialLength = 1024;

/** The environment this route edits, or null for `/environments/new`. */
async function existing(
  env: Record<string, any>,
  { params }: Pick<RequestEvent, "params">,
) {
  const { org, env: envId } = params;
  if (envId === "new") return null;
  const environments: Environment[] = environmentId.test(envId)
    ? await orgStore(env, org).listEnvironments()
    : [];
  const environment = environments.find((item) => item.envId === envId);
  if (!environment) error(404, "Environment not found.");
  return environment;
}

export const load: PageServerLoad = async (event) => {
  const { env, user } = await signedIn(event);
  const member = await adminMembership(env, user, event.params.org);
  return {
    organisation: { id: event.params.org, name: member.organization_name },
    environment: await existing(env, event),
    confirmDelete: event.url.searchParams.has("delete"),
  };
};

export const actions = {
  save: async (event) => {
    const { env, user } = await actor(event);
    const orgId = event.params.org;
    await adminMembership(env, user, orgId);
    const environment = await existing(env, event);
    const form = await event.request.formData();
    const text = (name: string) => {
      const value = form.get(name);
      return typeof value === "string" ? value : "";
    };
    const fields = { url: text("url"), mode: text("mode"), id: text("id") };
    const secret = text("secret");
    const url = URL.parse(fields.url.trim());
    const name =
      url && tenantName(url.hostname.slice(0, -".topdesk.net".length));
    if (!name || url.href !== "https://" + name + ".topdesk.net/")
      return fail(400, {
        fields,
        message: "Enter a TOPdesk SaaS URL like https://example.topdesk.net.",
      });
    if (!modes.includes(fields.mode))
      return fail(400, { fields, message: "Choose how TOPdesk acts." });
    if (
      !fields.id.trim() ||
      !secret.trim() ||
      fields.id.length > maxCredentialLength ||
      secret.length > maxCredentialLength
    )
      return fail(400, {
        fields,
        message: "Enter both credentials (up to 1,024 characters each).",
      });
    // Basic auth splits on the first colon, so a login name can't contain one.
    if (fields.mode === "standalone" && fields.id.includes(":"))
      return fail(400, {
        fields,
        message: "The API account login name can’t contain a colon.",
      });
    const result = await orgStore(env, orgId).saveEnvironment(
      environment?.envId ?? null,
      { url: url.origin, mode: fields.mode, id: fields.id.trim(), secret },
    );
    if (result.error === "duplicate")
      return fail(409, {
        fields,
        message: "This organisation already has that TOPdesk environment.",
      });
    if (result.error === "missing") error(404, "Environment not found.");
    if (!result.token) redirect(303, "/orgs/" + orgId);
    return {
      token: orgId + "." + result.envId + "." + result.token,
      url: url.origin,
    };
  },
  delete: async (event) => {
    const { env, user } = await actor(event);
    const orgId = event.params.org;
    await adminMembership(env, user, orgId);
    const environment = await existing(env, event);
    if (environment)
      await orgStore(env, orgId).removeEnvironment(environment.envId);
    redirect(303, "/orgs/" + orgId);
  },
} satisfies Actions;
