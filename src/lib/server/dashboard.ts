import { error, redirect, type RequestEvent } from "@sveltejs/kit";
import { orgStore, storageReady } from "../../worker-connections.js";
import {
  copiedAccount,
  copiedDirectory,
  copiedTwoStep,
} from "../../workos-copy.js";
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

type FixedValue = string | number | boolean | { id?: string; name?: string };

/** A custom field of a kind of record that agents can set, or that blocks them, see `SettingsStore`. */
export type CustomSetting = {
  id: string;
  name: string;
  /** For agents. A setting that fills in has none. */
  description?: string;
  type: string;
  kind: string;
  /** Where the custom field is: a tab and number, or the field's ID for an asset. */
  tab?: number;
  number?: number;
  field?: string;
  /** Whether a value stays, is put back after the change, blocks changes, or is always the same. */
  behaviour: "keep" | "change" | "block" | "fill";
  /** What a setting that fills in puts in the field. */
  value?: FixedValue;
  /** When agents have to give a value, if they can. */
  choose?: "no" | "always" | "fields";
  fields?: string[];
};

/** The fixed value of a setting that fills in, as an admin types it. */
export function typedValue({ kind, value }: CustomSetting): string {
  if (value === undefined) return "";
  if (typeof value === "object") return value.id ?? value.name ?? "";
  return kind === "date" ? String(value).slice(0, 10) : String(value);
}

/** What admins hide from agents in an environment, see `environmentRedactions`. */
export type Redactions = {
  texts: string[];
  /** The countries whose numbers, dates and addresses are hidden, by code. */
  countries: string[];
  countryList: { code: string; label: string }[];
  words: string[];
  /** Questions of forms whose answers are hidden. */
  questions: string[];
  patterns: string[];
  /** From how many characters something can be a key. */
  codeLength: number;
  /** A kind can be an `option` of another one, `insteadOf` which it's then used, or have `lengths` to choose from. */
  kinds: {
    kind: string;
    label: string;
    insteadOf?: string;
    option?: string;
    lengths?: { default: number; min: number; max: number };
    byCountry?: boolean;
  }[];
  modules: {
    label: string;
    records: {
      type: string;
      label: string;
      /** Whether the values of its hidden fields are hidden in other fields too. */
      everywhere: boolean;
      hidden: { field: string; label: string }[];
    }[];
  }[];
};
/** The record types agents can read in an environment, and its asset fields, see `ModuleFinder`. */
export type FoundModules = {
  types: string[];
  assetFields: { field: string; label: string }[];
};

/** A field that admins of a TOPdesk can name, see `FieldNames`. */
export type NamedField = {
  field: string;
  /** Its name in TOPdesk, or null when that's unknown. */
  name: string | null;
  label: string;
};
export type OptionalField = NamedField & {
  tab: number;
  kind: string;
  number: number;
  /** Where it is, such as "Optional fields 1, text 1". */
  plain: string;
  /** False when TOPdesk says it isn't in use, and null when that's unknown. */
  used: boolean | null;
};

/** The fields of a type of record that admins of the TOPdesk can name. Reading those of assets can take a while. */
export async function namedFields(
  env: Env,
  orgId: string,
  host: string,
  type: string,
  user: string,
): Promise<(NamedField | OptionalField)[]> {
  const store = orgStore(env, orgId);
  if (type !== "asset") return store.fieldNames(host, type, user);
  const { assetFields }: FoundModules = await store.findModules(host, user);
  return assetFields.map((field) => ({ ...field, name: field.label }));
}

/** What an admin changed about what's hidden, for the audit log. */
export const hidingDetail = (added: string[], removed: string[]) =>
  [
    added.length && "hid " + added.join(", "),
    removed.length && "shows " + removed.join(", ") + " again",
  ]
    .filter(Boolean)
    .join("; ");

export type Account = { email: string | null; memberships: Membership[] };
export type Directory = {
  members: { id: string; userId: string; role: Role; email: string }[];
  invitations: { id: string; email: string }[];
};

/** The platform env when WorkOS sign-in and storage are configured, else null. */
export function dashboardEnv(event: RequestEvent): Env | null {
  const env = event.platform?.env ?? {};
  return authReady(env, event.url.origin) && storageReady(env) ? env : null;
}

export type Session = {
  user: string;
  sid: string | null;
  sso?: boolean;
  /** The organisation whose own SSO signed them in, if that's certain. */
  ssoOrg?: string | null;
};

/** Who is signed in, or null. Checked once per request. */
export function currentSession(
  event: RequestEvent,
  env: Env,
): Promise<Session | null> {
  return (event.locals.session ??= userSession(event.request, env));
}

/** The signed-in user, or a redirect to sign in. */
export async function signedIn(event: RequestEvent) {
  const env = dashboardEnv(event);
  if (!env) redirect(303, "/orgs");
  const session = await currentSession(event, env);
  if (!session) redirect(303, "/auth/login");
  return { env, user: session.user, session };
}

const waitUntil = (event: RequestEvent) => (promise: Promise<unknown>) =>
  event.platform?.ctx.waitUntil(promise);

/**
 * Whether the visitor may use an organisation that requires two-step sign-in. With the organisation's own SSO,
 * its identity provider takes care of that.
 */
export async function hasTwoStep(event: RequestEvent, orgId: string) {
  const { env, user, session } = await signedIn(event);
  return session.ssoOrg === orgId || copiedTwoStep(env, waitUntil(event), user);
}

/** Whether the organisation requires two-step sign-in and the visitor doesn't have it. */
export async function lacksTwoStep(event: RequestEvent, orgId: string) {
  const { env } = await signedIn(event);
  const required: boolean = await orgStore(env, orgId).twoStepRequired();
  return required && !(await hasTwoStep(event, orgId));
}

/** The signed-in user's email and memberships, from the copy. Asked once per request. */
export async function account(event: RequestEvent): Promise<Account> {
  const { env, user } = await signedIn(event);
  return (event.locals.account ??= copiedAccount(env, waitUntil(event), user));
}

/** The people in the route's organisation, from the copy. Check that the visitor is one of them first. */
export function directory(event: RequestEvent): Promise<Directory> {
  return copiedDirectory(
    event.platform?.env,
    waitUntil(event),
    event.params.org,
  );
}

/**
 * The email address of someone who may have left the organisation, from the copy. Their ID if WorkOS can't
 * say, so that a change is still logged.
 */
export async function emailOf(
  event: RequestEvent,
  userId: string,
): Promise<string> {
  const known: Account | null = await copiedAccount(
    event.platform?.env,
    waitUntil(event),
    userId,
  ).catch(() => null);
  return known?.email ?? userId;
}

/** Like `signedIn`, for requests by a page's own code: only admins of the route's organisation, from the copy. */
export async function signedInAdmin(event: RequestEvent) {
  const { env, user } = await signedIn(event);
  const { memberships } = await account(event);
  const isAdmin = memberships.some(
    ({ organization_id, role }) =>
      organization_id === event.params.org && role === "admin",
  );
  if (!isAdmin) error(403, "Only organisation admins can do that.");
  return { env, user };
}

/** Like `signedIn`, for form actions: rejects cross-site posts and expired sessions. */
export async function actor(event: RequestEvent) {
  if (event.request.headers.get("Origin") !== event.url.origin)
    error(403, "Submit the form from this site.");
  const env = dashboardEnv(event);
  if (!env) error(503, "Dashboard setup unavailable");
  const session = await currentSession(event, env);
  if (!session) error(401, "Sign in again to continue.");
  return { env, user: session.user, session };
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

/** The user's membership in the route's organisation, asked from WorkOS itself; 404 for everyone else. */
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
