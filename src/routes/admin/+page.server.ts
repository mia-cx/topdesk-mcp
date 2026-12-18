import { error, fail, redirect } from "@sveltejs/kit";
import { adminSession, authReady } from "../../workos.js";
import {
  connectionStore,
  storageReady,
  tenantName,
} from "../../worker-connections.js";
import type { Actions, PageServerLoad, RequestEvent } from "./$types";

type Environment = { key: string; url: string; id: string };
type FormError = { message: string; fields?: { url: string; id: string } };

function ready(event: RequestEvent) {
  const env = event.platform?.env ?? {};
  return authReady(env, event.url.origin) && storageReady(env) ? env : null;
}

async function authenticated(event: RequestEvent) {
  if (event.request.headers.get("Origin") !== event.url.origin)
    error(403, "Submit the form from this site.");
  const env = ready(event);
  if (!env) error(503, "Admin setup unavailable");
  const session = await adminSession(event.request, env);
  if (!session) error(401, "Sign in before changing environments.");
  return {
    store: connectionStore(env, session.user),
    user: session.user as string,
  };
}

export const load: PageServerLoad = async (event) => {
  const env = ready(event);
  const session = env && (await adminSession(event.request, env));
  const environments: Environment[] =
    env && session ? await connectionStore(env, session.user).list() : [];
  return {
    ready: Boolean(env),
    signedIn: Boolean(session),
    environments,
    origin: event.url.origin,
    view: event.url.searchParams.has("add")
      ? "add"
      : event.url.searchParams.has("edit")
        ? "edit"
        : event.url.searchParams.has("delete")
          ? "delete"
          : null,
    selected: environments.find(
      (record) =>
        record.key ===
        (event.url.searchParams.get("edit") ??
          event.url.searchParams.get("delete")),
    ),
  };
};

export const actions = {
  default: async (event) => {
    const { store, user } = await authenticated(event);
    const form = await event.request.formData();
    const key = form.get("key");
    if (form.get("intent") === "delete") {
      if (typeof key !== "string" || !(await store.remove(key)))
        return fail<FormError>(404, {
          message: "This environment no longer exists.",
        });
      redirect(303, "/admin");
    }
    const urlValue = form.get("url");
    const id = form.get("id");
    const secret = form.get("secret");
    const fields = {
      url: typeof urlValue === "string" ? urlValue : "",
      id: typeof id === "string" ? id : "",
    };
    const url = URL.parse(fields.url);
    const name =
      url && tenantName(url.hostname.slice(0, -".topdesk.net".length));
    if (!name || url.href !== "https://" + name + ".topdesk.net/") {
      return fail<FormError>(400, {
        message: "Enter a TOPdesk SaaS URL like https://example.topdesk.net.",
        fields,
      });
    }
    if (
      !fields.id.trim() ||
      typeof secret !== "string" ||
      !secret.trim() ||
      fields.id.length > 1024 ||
      secret.length > 1024
    ) {
      return fail<FormError>(400, {
        message: "Enter both OAuth credentials (up to 1,024 characters each).",
        fields,
      });
    }
    const result = await store.save(
      user,
      { url: url.origin, id: fields.id, secret },
      typeof key === "string" && key ? key : undefined,
    );
    if (result.error === "duplicate")
      return fail<FormError>(409, {
        message: "That TOPdesk environment is already on your list.",
        fields,
      });
    if (result.error === "missing")
      return fail<FormError>(404, {
        message: "This environment no longer exists.",
        fields,
      });
    return {
      token: result.token as string,
      environment: url.origin,
      fields: undefined,
    };
  },
} satisfies Actions;
