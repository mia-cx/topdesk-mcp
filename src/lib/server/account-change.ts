import { error, redirect, type RequestEvent } from "@sveltejs/kit";
import { open, seal } from "../../sealed.js";
import { accountChangeAllowed } from "../../rate-limits.js";
import { actor, signedIn, type Session } from "./dashboard";

/** A change to how someone signs in, which starts with a code sent to their current email address. */
export const changes = [
  "email",
  "password",
  "two-step",
  "no-two-step",
  "passkey",
] as const;
export type Change = (typeof changes)[number];

/** How far a change is. It's sealed in a cookie, so nobody can skip a step, and holds what WorkOS needs for the next one. */
export type Pending = {
  /** Tells it apart from another change that somebody started in another tab. */
  id: string;
  change: Change;
  passkeyId?: string;
  challengeId: string;
  /** From WorkOS, once the code sent to the current address was right. WorkOS checks it with every change. */
  proof?: string;
  newEmail?: string;
  twoStepChallengeId?: string;
};

/** How someone signs in, see `accountDetails`. */
export type AccountDetails = {
  firstName: string;
  lastName: string;
  /** Whether it's set, or null when this server doesn't offer it. */
  password: boolean | null;
  twoStep: boolean | null;
  passkeys: { id: string; added: string; used: string | null }[];
  sessions: {
    id: string;
    isCurrent: boolean;
    device: string;
    place: string | null;
    used: string;
  }[];
};

const changeCookie = "__Host-topdesk-change";
// Apart from the rest, because a browser drops a cookie of more than 4 KB.
const tokenCookie = "__Host-topdesk-change-token";
const seconds = 600;
const options = {
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "lax" as const,
};

/** Whether someone's organisation signs them in, and so manages their details. */
export const isManaged = ({ sso }: Session) => sso !== false;

/** Like `actor`, for changes to one's own account, with a reader for form fields as they were entered. */
export async function accountActor(event: RequestEvent) {
  const signedInAs = await actor(event);
  if (!(await accountChangeAllowed(signedInAs.env, signedInAs.user)))
    error(429, "Too many changes. Try again in a minute.");
  const form = await event.request.formData();
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value : "";
  };
  return { ...signedInAs, field };
}

/**
 * Stops people whose organisation manages their details, except for their two-step sign-in: another
 * organisation they're in can require that.
 */
export function checkManaged(session: Session, change?: Change) {
  if (isManaged(session) && change !== "two-step" && change !== "no-two-step")
    error(403, "Your organisation manages your details.");
}

/** Like `accountActor`, but not for people whose organisation manages their details. */
export async function detailsActor(event: RequestEvent) {
  const signedInAs = await accountActor(event);
  checkManaged(signedInAs.session);
  return signedInAs;
}

/** Like `detailsActor`, for the steps that two-step sign-in has too. */
export async function changeActor(event: RequestEvent) {
  const signedInAs = await accountActor(event);
  const { env, session } = signedInAs;
  const current = await saved(event, env, session, changeCookie);
  checkManaged(session, current?.pending.change);
  return signedInAs;
}

async function save(
  event: RequestEvent,
  env: Record<string, any>,
  name: string,
  value: object,
) {
  const expires = Date.now() + seconds * 1000;
  event.cookies.set(
    name,
    await seal(env.WORKOS_COOKIE_PASSWORD, name, { ...value, expires }),
    { ...options, maxAge: seconds },
  );
}

/** Reads a cookie of `save`, if it's from this session. */
async function saved(
  event: RequestEvent,
  env: Record<string, any>,
  session: Session,
  name: string,
) {
  const value = await open(
    env.WORKOS_COOKIE_PASSWORD,
    name,
    event.cookies.get(name),
  );
  return value?.expires > Date.now() &&
    value.user === session.user &&
    value.sid === session.sid
    ? value
    : null;
}

/** Starts a change, with the WorkOS token to use until it's done. */
export async function startChange(
  event: RequestEvent,
  pending: Omit<Pending, "id">,
  token: string,
) {
  const { env, session } = await signedIn(event);
  const { user, sid } = session;
  await save(event, env, tokenCookie, { user, sid, token });
  await continueChange(event, { ...pending, id: crypto.randomUUID() });
}

export async function continueChange(event: RequestEvent, pending: Pending) {
  const { env, session } = await signedIn(event);
  const { user, sid } = session;
  await save(event, env, changeCookie, { user, sid, pending });
}

/** The change in progress, or a redirect to the account page. */
export async function pendingChange(event: RequestEvent) {
  const { env, session } = await signedIn(event);
  const change = await saved(event, env, session, changeCookie);
  const access = await saved(event, env, session, tokenCookie);
  if (!change || !access) redirect(303, "/orgs/account");
  return {
    pending: change.pending as Pending,
    token: access.token as string,
  };
}

/** Like `pendingChange`, for a form of the change with this `id`. A form of an earlier one shows the page again. */
export async function submittedChange(event: RequestEvent, id: string) {
  const change = await pendingChange(event);
  if (change.pending.id !== id) redirect(303, "/orgs/account/change");
  return change;
}

/** Ends the change and says on the account page what was done. */
export function finishChange(event: RequestEvent, done: string): never {
  event.cookies.delete(changeCookie, options);
  event.cookies.delete(tokenCookie, options);
  redirect(303, "/orgs/account?done=" + done);
}
