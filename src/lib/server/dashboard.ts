import { error, redirect, type RequestEvent } from "@sveltejs/kit";
import { orgStore, storageReady } from "../../worker-connections.js";
import { authReady, getMembership, userSession } from "../../workos.js";

type Env = Record<string, any>;
export type Role = "admin" | "member";
export type Membership = {
  id: string;
  role: Role;
  user_id: string;
  organization_id: string;
  organization_name: string;
};

/** One way to sign in to an environment, as an admin sees it. See `TopdeskConnectionStore`. */
export type Method = {
  envId: string;
  name: string;
  label: string;
  url: string;
  /** The TOPdesk host, which says which environment it belongs to. */
  host: string;
  mode: string;
  id: string;
  version: string;
  scopes: string[];
  /** Whether members without an entry in `members` get every scope or none. */
  everyone: boolean;
  /** Scopes an admin chose for a member, by user ID. */
  members: Record<string, string[]>;
  /** Whether semantic search for its environment reads with this method. */
  knowledge: boolean;
};

/** The platform env when WorkOS sign-in and storage are configured, else null. */
export function dashboardEnv(event: RequestEvent): Env | null {
  const env = event.platform?.env ?? {};
  return authReady(env, event.url.origin) && storageReady(env) ? env : null;
}

/** The signed-in user, or a redirect to sign in. */
export async function signedIn(event: RequestEvent) {
  const env = dashboardEnv(event);
  if (!env) redirect(303, "/orgs");
  const session = await userSession(event.request, env);
  if (!session) redirect(303, "/auth/login");
  return { env, user: session.user as string };
}

/** Like `signedIn`, for form actions: rejects cross-site posts and expired sessions. */
export async function actor(event: RequestEvent) {
  if (event.request.headers.get("Origin") !== event.url.origin)
    error(403, "Submit the form from this site.");
  const env = dashboardEnv(event);
  if (!env) error(503, "Dashboard setup unavailable");
  const session = await userSession(event.request, env);
  if (!session) error(401, "Sign in again to continue.");
  return { env, user: session.user as string };
}

/** `actor` plus the route's organisation its form data and a reader for trimmed form fields. */
export async function formActor(event: RequestEvent) {
  const { env, user } = await actor(event);
  const form = await event.request.formData();
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  return { env, user, orgId: event.params.org as string, form, field };
}

/** Adds a change made on the dashboard to the organisation's audit log. */
export function audit(
  env: Env,
  orgId: string,
  userId: string,
  action: string,
  about: {
    environment?: string;
    target?: string;
    detail?: string;
  } = {},
): Promise<unknown> {
  return orgStore(env, orgId).recordAudit([{ userId, action, ...about }]);
}

/** The user's membership in the route's organisation; 404 for everyone else. */
export async function membership(
  env: Env,
  user: string,
  orgId: string,
): Promise<Membership> {
  const member = await getMembership(env, user, orgId);
  if (!member) error(404, "Organisation not found.");
  return member;
}

/** Like `membership`, but only admins may continue. */
export async function adminMembership(env: Env, user: string, orgId: string) {
  const member = await membership(env, user, orgId);
  if (member.role !== "admin")
    error(403, "Only organisation admins can do that.");
  return member;
}
