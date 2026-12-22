import { error, fail, redirect } from "@sveltejs/kit";
import { actor, adminMembership, signedIn } from "$lib/server/dashboard";
import { knownScopes } from "../../../../../scopes.js";
import {
  environmentId,
  modes,
  orgStore,
  tenantName,
} from "../../../../../worker-connections.js";
import type { Actions, PageServerLoad, RequestEvent } from "./$types";

type Environment = {
  envId: string;
  name: string;
  label: string;
  url: string;
  mode: string;
  id: string;
  scopes: string[];
};

const maxCredentialLength = 1024;
const maxNameLength = 100;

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
  const { isAdmin } = await event.parent();
  if (!isAdmin) error(403, "Only organisation admins can do that.");
  const { env } = await signedIn(event);
  return { environment: await existing(env, event) };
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
    const fields = {
      name: text("name"),
      url: text("url"),
      mode: text("mode"),
      id: text("id"),
      scopes: form.getAll("scopes").map(String),
    };
    // Pasted credentials often carry a trailing space or newline, which TOPdesk rejects.
    const secret = text("secret").trim();
    if (fields.name.trim().length > maxNameLength)
      return fail(400, {
        fields,
        message: `Enter a name of up to ${maxNameLength} characters.`,
      });
    const url = URL.parse(fields.url.trim());
    const tenant =
      url && tenantName(url.hostname.slice(0, -".topdesk.net".length));
    if (!tenant || url.href !== "https://" + tenant + ".topdesk.net/")
      return fail(400, {
        fields,
        message: "Enter a TOPdesk SaaS URL like https://example.topdesk.net.",
      });
    if (!modes.includes(fields.mode))
      return fail(400, { fields, message: "Choose how TOPdesk acts." });
    const scopes = knownScopes(fields.mode, fields.scopes);
    if (!scopes.length)
      return fail(400, { fields, message: "Choose at least one scope." });
    if (
      !fields.id.trim() ||
      (!secret && !environment) ||
      fields.id.length > maxCredentialLength ||
      secret.length > maxCredentialLength
    )
      return fail(400, {
        fields,
        message: "Enter both credentials (up to 1,024 characters each).",
      });
    // Basic auth splits on the first colon, so an API account login name can't contain one.
    if (fields.mode === "account" && fields.id.includes(":"))
      return fail(400, {
        fields,
        message: "The login name can’t contain a colon.",
      });
    const result = await orgStore(env, orgId).saveEnvironment(
      environment?.envId ?? null,
      {
        name: fields.name.trim(),
        url: url.origin,
        mode: fields.mode,
        id: fields.id.trim(),
        scopes,
        secret,
      },
    );
    if (result.error === "duplicate")
      return fail(409, {
        fields,
        message:
          "Another environment already goes by that name. Give this one a name of its own.",
      });
    if (result.error === "secret")
      return fail(400, {
        fields,
        message:
          "Enter the secret or password again, because the URL, mode or ID changed.",
      });
    if (result.error === "missing") error(404, "Environment not found.");
    if (!result.token) redirect(303, "/orgs/" + orgId);
    return {
      token: orgId + "." + result.envId + "." + result.token,
      label: fields.name.trim() || url.host,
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
