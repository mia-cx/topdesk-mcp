import { error, fail, redirect } from "@sveltejs/kit";
import {
  actor,
  adminMembership,
  audit,
  directory,
  emailOf,
  formActor,
  signedIn,
  type Membership,
  type Method,
} from "$lib/server/dashboard";
import { knownScopes } from "../../../../../scopes.js";
import {
  environmentId,
  isShared,
  methodName,
  modes,
  orgStore,
  tenantName,
} from "../../../../../worker-connections.js";
import { listOrgMemberships } from "../../../../../workos.js";
import type { Actions, PageServerLoad, RequestEvent } from "./$types";

const maxCredentialLength = 1024;
const maxNameLength = 100;

/** The sign-in method this route edits, or null for a new one, and the others of its environment. */
async function existing(
  env: Record<string, any>,
  { params, url }: Pick<RequestEvent, "params" | "url">,
) {
  const { org, env: envId } = params;
  const methods: Method[] = await orgStore(env, org).listMethods();
  const method =
    envId !== "new" && environmentId.test(envId)
      ? methods.find((item) => item.envId === envId)
      : null;
  if (method === undefined || (envId !== "new" && !method))
    error(404, "Sign-in method not found.");
  // A new one can be for an environment that's already there.
  const host = method?.host ?? url.searchParams.get("environment");
  const others = methods.filter(
    (item) => item.host === host && item.envId !== envId,
  );
  return { method: method ?? null, others };
}

export const load: PageServerLoad = async (event) => {
  const { isAdmin } = await event.parent();
  if (!isAdmin) error(403, "Only organisation admins can do that.");
  const { env } = await signedIn(event);
  const { method, others } = await existing(env, event);
  const environment = method ?? others[0];
  const place = {
    environment: environment
      ? { url: environment.url, host: environment.host }
      : null,
    others: others.map(({ mode }) => mode),
  };
  if (!method) return { ...place, method, members: [] };
  const people = await directory(event);
  const members = people.members.map(({ userId, email }) => ({
    userId,
    email,
    scopes:
      method.members[userId]?.filter((id) => method.scopes.includes(id)) ??
      null,
  }));
  return {
    ...place,
    method,
    members: members.sort((a, b) => a.email.localeCompare(b.email)),
  };
};

export const actions = {
  save: async (event) => {
    const { env, user } = await actor(event);
    const orgId = event.params.org;
    await adminMembership(env, user, orgId);
    const { method } = await existing(env, event);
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
    /** Shows the form again. With an `environment`, it's now for adding a method to that one. */
    const refuse = (
      status: number,
      message: string,
      environment: { url: string; host: string } | null = null,
    ) =>
      fail(status, {
        fields: environment ? { ...fields, everyone: false } : fields,
        message,
        environment,
      });
    // Pasted credentials often carry a trailing space or newline, which TOPdesk rejects.
    const secret = text("secret").trim();
    if (fields.name.trim().length > maxNameLength)
      return refuse(400, `Enter a name of up to ${maxNameLength} characters.`);
    const url = URL.parse(fields.url.trim());
    const tenant =
      url && tenantName(url.hostname.slice(0, -".topdesk.net".length));
    if (!tenant || url.href !== "https://" + tenant + ".topdesk.net/")
      return refuse(
        400,
        "Enter a TOPdesk SaaS URL like https://example.topdesk.net.",
      );
    if (!modes.includes(fields.mode))
      return refuse(400, "Choose how TOPdesk acts.");
    const scopes = knownScopes(fields.mode, fields.scopes);
    if (!scopes.length) return refuse(400, "Choose at least one scope.");
    if (
      !fields.id.trim() ||
      (!secret && !method) ||
      fields.id.length > maxCredentialLength ||
      secret.length > maxCredentialLength
    )
      return refuse(
        400,
        "Enter both credentials (up to 1,024 characters each).",
      );
    // Basic auth splits on the first colon, so an API account login name can't contain one.
    if (fields.mode === "account" && fields.id.includes(":"))
      return refuse(400, "The login name can’t contain a colon.");
    const saved = {
      name: fields.name.trim(),
      url: url.origin,
      mode: fields.mode,
      id: fields.id.trim(),
    };
    const store = orgStore(env, orgId);
    // Someone who adds a new environment may not know that it's there already, and that everyone gets this method too.
    if (
      !method &&
      isShared(fields.mode) &&
      fields.everyone &&
      event.url.searchParams.get("environment") !== url.host
    ) {
      const methods: Method[] = await store.listMethods();
      if (methods.some(({ host }) => host === url.host))
        return refuse(
          409,
          "This environment already exists, so this adds a sign-in method to it. Enter the secret again and choose who gets access.",
          { url: url.origin, host: url.host },
        );
    }
    const result = await store.saveMethod(method?.envId ?? null, {
      ...saved,
      scopes,
      everyone: fields.everyone,
      secret,
      shownId: text("shownId"),
    });
    if (result.error === "duplicate")
      return refuse(
        409,
        "This environment already has a sign-in method by that name. Give this one a name of its own.",
      );
    if (result.error === "delegated")
      return refuse(
        409,
        "This environment already has a user-delegated integration.",
      );
    if (result.error === "stale")
      return refuse(
        409,
        "Somebody changed the login name or client ID after you opened this page. Check it and save again.",
      );
    if (result.error === "secret")
      return refuse(
        400,
        "No secret or password is saved for this kind of sign-in method yet, so enter it.",
      );
    if (result.error === "missing") error(404, "Sign-in method not found.");
    // The index may have stopped because of the old credentials.
    if (
      method?.knowledge &&
      (secret || saved.id !== method.id) &&
      !result.knowledgeOff
    )
      await orgStore(env, orgId).turnOnKnowledge(orgId, method.envId);
    const changed = [
      ...(["name", "url", "mode", "id"] as const).filter(
        (key) => method && saved[key] !== method[key],
      ),
      ...(method && secret ? ["secret"] : []),
      ...(!method || scopes.join() !== method.scopes.join()
        ? ["scopes: " + scopes.join(", ")]
        : []),
      ...(result.knowledgeOff ? ["semantic search turned off"] : []),
    ];
    if (changed.length)
      await audit(
        env,
        orgId,
        user,
        method ? "Changed a sign-in method" : "Added a sign-in method",
        {
          environment: url.host,
          target: methodName(saved),
          detail: changed.join("; "),
        },
      );
    if (!result.token)
      redirect(303, "/orgs/" + orgId + "/environments/" + url.host);
    return {
      token: orgId + "." + result.envId + "." + result.token,
      label: methodName(saved),
      host: url.host,
    };
  },
  access: async (event) => {
    const { env, user, orgId, form, field } = await formActor(event);
    await adminMembership(env, user, orgId);
    const { method } = await existing(env, event);
    if (!method) error(404, "Sign-in method not found.");
    const about = { environment: method.host };
    const store = orgStore(env, orgId);
    const userId = field("userId");
    const access = field("access");
    if (!userId) {
      if (access !== "all" && access !== "none")
        return fail(400, { message: "Choose the default access." });
      await store.setDefaultAccess(method.envId, access === "all");
      await audit(env, orgId, user, "Changed the default access", {
        ...about,
        target: method.label,
        detail: access === "all" ? "all scopes" : "no access",
      });
    } else {
      const memberships: Membership[] = await listOrgMemberships(env, orgId);
      if (!memberships.some(({ user_id }) => user_id === userId))
        return fail(404, { message: "This person is no longer a member." });
      const scopes = method.scopes.filter((id) =>
        form.getAll("scopes").includes(id),
      );
      if (access === "custom" && !scopes.length)
        return fail(400, {
          message: "Choose at least one scope, or choose No access.",
        });
      if (!["default", "none", "custom"].includes(access))
        return fail(400, { message: "Choose their access." });
      await store.setMemberAccess(
        method.envId,
        userId,
        access === "default" ? null : access === "none" ? [] : scopes,
      );
      await audit(env, orgId, user, "Changed a member's access", {
        ...about,
        target: (await emailOf(event, userId)) + " for " + method.label,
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
  delete: async (event) => {
    const { env, user } = await actor(event);
    const orgId = event.params.org;
    await adminMembership(env, user, orgId);
    const { method, others } = await existing(env, event);
    if (method) {
      await orgStore(env, orgId).removeMethod(method.envId);
      await audit(env, orgId, user, "Deleted a sign-in method", {
        environment: method.host,
        target: method.label,
      });
    }
    redirect(
      303,
      "/orgs/" +
        orgId +
        (method && others.length ? "/environments/" + method.host : ""),
    );
  },
} satisfies Actions;
