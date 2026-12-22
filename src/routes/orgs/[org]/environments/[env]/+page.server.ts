import { error, fail, redirect } from "@sveltejs/kit";
import {
  actor,
  adminMembership,
  audit,
  formActor,
  signedIn,
  type Membership,
} from "$lib/server/dashboard";
import { knowledgeScope, knownScopes } from "../../../../../scopes.js";
import {
  environmentId,
  isShared,
  knowledgeIndex,
  knowledgeName,
  modes,
  orgStore,
  tenantName,
} from "../../../../../worker-connections.js";
import { getUser, listOrgMemberships } from "../../../../../workos.js";
import type { Actions, PageServerLoad, RequestEvent } from "./$types";

type Environment = {
  envId: string;
  name: string;
  label: string;
  url: string;
  mode: string;
  id: string;
  scopes: string[];
  /** Whether members without an entry in `members` get every scope or none. */
  everyone: boolean;
  /** Scopes an admin chose for a member, by user ID. */
  members: Record<string, string[]>;
  /** Whether knowledge search for this tenant reads with this environment. */
  knowledge: boolean;
  /** The label of the environment that knowledge search for this tenant reads with, if it's on. */
  knowledgeSource: string | null;
};

type KnowledgeStatus = {
  items: number;
  updatedAt: number | null;
  updating: boolean;
  failure: string | null;
  retryAt: number | null;
  outdated: {
    number: string;
    url: string | null;
    updatedAt: number;
    found: number;
  }[];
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
  const environment = await existing(env, event);
  if (!environment) return { environment, members: [], knowledge: null };
  const memberships: Membership[] = await listOrgMemberships(
    env,
    event.params.org,
  );
  const members = await Promise.all(
    memberships.map(async ({ user_id: userId }) => ({
      userId,
      email:
        ((await getUser(env, userId))?.email as string | undefined) ?? userId,
      scopes:
        environment.members[userId]?.filter((id) =>
          environment.scopes.includes(id),
        ) ?? null,
    })),
  );
  const status: KnowledgeStatus | null = environment.knowledge
    ? await knowledgeIndex(
        env,
        knowledgeName(event.params.org, environment.url),
      ).knowledgeStatus()
    : null;
  return {
    environment,
    members: members.sort((a, b) => a.email.localeCompare(b.email)),
    /** Null where knowledge search can't be turned on. */
    knowledge:
      isShared(environment.mode) && environment.scopes.includes(knowledgeScope)
        ? {
            on: environment.knowledge,
            source: environment.knowledgeSource,
            status,
          }
        : null,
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
    const fields = {
      name: text("name"),
      url: text("url"),
      mode: text("mode"),
      id: text("id"),
      scopes: form.getAll("scopes").map(String),
      everyone: form.has("everyone"),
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
    const saved = {
      name: fields.name.trim(),
      url: url.origin,
      mode: fields.mode,
      id: fields.id.trim(),
    };
    const result = await orgStore(env, orgId).saveEnvironment(
      environment?.envId ?? null,
      { ...saved, scopes, everyone: fields.everyone, secret },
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
    // The index may have stopped because of the old secret.
    if (environment?.knowledge && secret && !result.knowledgeOff)
      await orgStore(env, orgId).turnOnKnowledge(orgId, environment.envId);
    const changed = [
      ...(["name", "url", "mode", "id"] as const).filter(
        (key) => environment && saved[key] !== environment[key],
      ),
      ...(environment && secret ? ["secret"] : []),
      ...(!environment || scopes.join() !== environment.scopes.join()
        ? ["scopes: " + scopes.join(", ")]
        : []),
      ...(result.knowledgeOff ? ["knowledge search turned off"] : []),
    ];
    if (changed.length)
      await audit(
        env,
        orgId,
        user,
        environment ? "Changed an environment" : "Added an environment",
        {
          environment: saved.name || url.host,
          detail: changed.join("; "),
        },
      );
    if (!result.token) redirect(303, "/orgs/" + orgId);
    return {
      token: orgId + "." + result.envId + "." + result.token,
      label: saved.name || url.host,
    };
  },
  access: async (event) => {
    const { env, user, orgId, form, field } = await formActor(event);
    await adminMembership(env, user, orgId);
    const environment = await existing(env, event);
    if (!environment) error(404, "Environment not found.");
    const store = orgStore(env, orgId);
    const userId = field("userId");
    const access = field("access");
    if (!userId) {
      if (access !== "all" && access !== "none")
        return fail(400, { message: "Choose the default access." });
      await store.setDefaultAccess(environment.envId, access === "all");
      await audit(env, orgId, user, "Changed the default access", {
        environment: environment.label,
        detail: access === "all" ? "all scopes" : "no access",
      });
    } else {
      const memberships: Membership[] = await listOrgMemberships(env, orgId);
      if (!memberships.some(({ user_id }) => user_id === userId))
        return fail(404, { message: "This person is no longer a member." });
      const scopes = environment.scopes.filter((id) =>
        form.getAll("scopes").includes(id),
      );
      if (access === "custom" && !scopes.length)
        return fail(400, {
          message: "Choose at least one scope, or choose No access.",
        });
      if (!["default", "none", "custom"].includes(access))
        return fail(400, { message: "Choose their access." });
      await store.setMemberAccess(
        environment.envId,
        userId,
        access === "default" ? null : access === "none" ? [] : scopes,
      );
      await audit(env, orgId, user, "Changed a member's access", {
        environment: environment.label,
        target:
          ((await getUser(env, userId))?.email as string | undefined) ?? userId,
        detail:
          access === "default"
            ? "default"
            : access === "none"
              ? "no access"
              : scopes.join(", "),
      });
    }
    redirect(303, event.url.pathname);
  },
  knowledge: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
    await adminMembership(env, user, orgId);
    const environment = await existing(env, event);
    if (!environment) error(404, "Environment not found.");
    const store = orgStore(env, orgId);
    const about = { environment: environment.label };
    if (field("search") === "off") {
      if (await store.turnOffKnowledge(environment.envId))
        await audit(env, orgId, user, "Turned off knowledge search", about);
    } else {
      if (!(await store.turnOnKnowledge(orgId, environment.envId)))
        return fail(409, {
          message: "Knowledge search can't be turned on for this environment.",
        });
      if (!environment.knowledge)
        await audit(env, orgId, user, "Turned on knowledge search", about);
    }
    redirect(303, event.url.pathname);
  },
  delete: async (event) => {
    const { env, user } = await actor(event);
    const orgId = event.params.org;
    await adminMembership(env, user, orgId);
    const environment = await existing(env, event);
    if (environment) {
      await orgStore(env, orgId).removeEnvironment(environment.envId);
      await audit(env, orgId, user, "Deleted an environment", {
        environment: environment.label,
      });
    }
    redirect(303, "/orgs/" + orgId);
  },
} satisfies Actions;
