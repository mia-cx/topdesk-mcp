import { error, fail, redirect } from "@sveltejs/kit";
import {
  accountActor,
  changes,
  checkManaged,
  detailsActor,
  isManaged,
  startChange,
  type AccountDetails,
} from "$lib/server/account-change";
import { account, lacksTwoStep, signedIn } from "$lib/server/dashboard";
import {
  accountDetails,
  accountToken,
  changeAccount,
  endSession,
  sendCode,
} from "../../../workos-account.js";
import { copyOf } from "../../../workos.js";
import type { Actions, PageServerLoad } from "./$types";

const maxNameLength = 100;
const sessionIdPattern = /^session_[a-z0-9_]{1,64}$/i;

/** What was just done, by the `done` in the address. */
const results: Record<string, string> = {
  name: "Name saved.",
  email: "Email address changed.",
  password: "Password saved.",
  "two-step": "Two-step sign-in is on.",
  "no-two-step": "Two-step sign-in is off.",
  passkey: "Passkey removed.",
  session: "That session is signed out.",
  sessions: "Every other session is signed out.",
};

export const load: PageServerLoad = async (event) => {
  const { env, user, session } = await signedIn(event);
  // Not awaited, so that the page doesn't wait for WorkOS.
  const details: Promise<AccountDetails> = accountDetails(
    env,
    user,
    session.sid,
  );
  details.catch(() => {});
  const { memberships } = await account(event);
  const required = event.url.searchParams.get("required");
  const requiring = memberships.find(
    ({ organization_id }) => organization_id === required,
  );
  return {
    /** Someone whose organisation signs them in only needs it for another one, and then the link says so. */
    offersTwoStep: !isManaged(session) || required !== null,
    /** The organisation that sent them here to turn on two-step sign-in. */
    requiredBy:
      requiring && (await lacksTwoStep(event, requiring.organization_id))
        ? requiring.organization_name
        : null,
    managed: isManaged(session),
    done: results[event.url.searchParams.get("done") ?? ""] ?? null,
    details,
  };
};

export const actions = {
  name: async (event) => {
    const { env, user, field } = await detailsActor(event);
    const [firstName, lastName] = ["firstName", "lastName"].map((name) =>
      field(name).trim(),
    );
    if (Math.max(firstName.length, lastName.length) > maxNameLength)
      return fail(400, {
        about: "name",
        message: `Enter names of up to ${maxNameLength} characters.`,
      });
    const token = await accountToken(env, user);
    const { message } = await changeAccount(env, token, "updateProfile", {
      firstName,
      lastName,
    });
    if (message) return fail(400, { about: "name", message });
    redirect(303, "/orgs/account?done=name");
  },
  /** Changes a password by giving the current one. Someone without a password starts with `start`. */
  password: async (event) => {
    const { env, user, field } = await detailsActor(event);
    const currentPassword = field("currentPassword");
    const newPassword = field("newPassword");
    if (!currentPassword || !newPassword)
      return fail(400, {
        about: "password",
        message: "Enter your current password and a new one.",
      });
    const token = await accountToken(env, user);
    const { message } = await changeAccount(env, token, "updatePassword", {
      currentPassword,
      newPassword,
    });
    if (message) return fail(400, { about: "password", message });
    redirect(303, "/orgs/account?done=password");
  },
  /** Starts a change that needs a code from the current email address first. */
  start: async (event) => {
    const { env, user, session, field } = await accountActor(event);
    const change = changes.find((name) => name === field("change"));
    checkManaged(session, change);
    if (!change) error(400, "Choose what to change.");
    const token = await accountToken(env, user);
    const { challengeId, message } = await sendCode(env, token);
    if (!challengeId) return fail(400, { about: change, message });
    const passkeyId = field("passkeyId") || undefined;
    await startChange(event, { change, challengeId, passkeyId }, token);
    redirect(303, "/orgs/account/change");
  },
  /** Signs out one other session, or all of them. */
  endSession: async (event) => {
    const { env, user, session, field } = await accountActor(event);
    const sessionId = field("sessionId");
    if (sessionId && !sessionIdPattern.test(sessionId))
      error(400, "Choose a session to sign out.");
    // WorkOS keeps the session from signing in again by itself. The dashboard has a session of its own.
    if (sessionId) {
      const { message } = await endSession(env, user, sessionId);
      if (message) return fail(400, { about: "session", message });
    } else {
      const token = await accountToken(env, user);
      const { message } = await changeAccount(env, token, "revokeAllSessions", {
        currentSessionId: session.sid,
      });
      if (message) return fail(400, { about: "session", message });
      await copyOf(env, user).endSessions({ keep: session.sid });
    }
    redirect(303, "/orgs/account?done=" + (sessionId ? "session" : "sessions"));
  },
} satisfies Actions;
