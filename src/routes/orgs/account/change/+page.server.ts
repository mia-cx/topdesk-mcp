import { fail, redirect, type RequestEvent } from "@sveltejs/kit";
import {
  changeActor,
  continueChange,
  detailsActor,
  finishChange,
  pendingChange,
  submittedChange,
  type Pending,
} from "$lib/server/account-change";
import { account } from "$lib/server/dashboard";
import { changeAccount, sendCode } from "../../../../workos-account.js";
import { forget, twoStepId } from "../../../../workos-copy.js";
import type { Actions, PageServerLoad } from "./$types";

const maxEmailLength = 254;

/** What the page asks for now. */
function step({ change, proof, newEmail }: Pending) {
  if (!proof) return "code";
  if (change !== "email") return change;
  return newEmail ? "newCode" : "newEmail";
}

export const load: PageServerLoad = async (event) => {
  const { pending } = await pendingChange(event);
  return {
    id: pending.id,
    change: pending.change,
    step: step(pending),
    newEmail: pending.newEmail ?? null,
  };
};

/** For a step that comes after the code sent to the current address. Without that, it starts over. */
async function provenChange(event: RequestEvent, actor = detailsActor) {
  const { env, user, field } = await actor(event);
  const { pending, token } = await submittedChange(event, field("id"));
  const { proof } = pending;
  if (!proof) redirect(303, "/orgs/account/change");
  return { env, user, field, pending, token, proof };
}

const enteredCode = (code: string) => code.replace(/\s/g, "");

/** Makes a new secret for an authenticator app. It's shown once and kept nowhere. */
async function enrol(
  event: RequestEvent,
  env: Record<string, any>,
  token: string,
  pending: Pending,
) {
  const factor = await changeAccount(env, token, "enrollTotp", {
    elevatedAccessToken: pending.proof,
  });
  if (factor.message) return fail(400, { message: factor.message as string });
  const { authenticationChallengeId, qrCode, secret } = factor;
  await continueChange(event, {
    ...pending,
    twoStepChallengeId: authenticationChallengeId,
  });
  return { app: { qrCode: qrCode as string, key: secret as string } };
}

export const actions = {
  /** Checks the code sent to the current address, and makes the change if nothing else is needed for it. */
  code: async (event) => {
    const { env, user, field } = await changeActor(event);
    const { pending, token } = await submittedChange(event, field("id"));
    const { elevatedAccessToken: proof, message } = await changeAccount(
      env,
      token,
      "verifyCurrentEmail",
      {
        authenticationChallengeId: pending.challengeId,
        code: enteredCode(field("code")),
      },
    );
    if (!proof) return fail(400, { message });
    const proven = { ...pending, proof };
    if (pending.change === "no-two-step" || pending.change === "passkey") {
      const removed = await (pending.change === "passkey"
        ? changeAccount(env, token, "deletePasskey", {
            elevatedAccessToken: proof,
            passkeyId: pending.passkeyId,
          })
        : changeAccount(env, token, "removeMfaFactor", {
            elevatedAccessToken: proof,
          }));
      if (removed.message) return fail(400, { message: removed.message });
      if (pending.change === "no-two-step") await forget(env, twoStepId(user));
      finishChange(event, pending.change);
    }
    await continueChange(event, proven);
    if (pending.change === "two-step") return enrol(event, env, token, proven);
    redirect(303, "/orgs/account/change");
  },
  resend: async (event) => {
    const { env, field } = await changeActor(event);
    const { pending, token } = await submittedChange(event, field("id"));
    const { challengeId, message } = await sendCode(env, token);
    if (!challengeId) return fail(400, { message });
    await continueChange(event, { ...pending, challengeId });
    redirect(303, "/orgs/account/change");
  },
  /** Sends a code to the new address. The current one stays in use until that code is entered. */
  newEmail: async (event) => {
    const { env, field, pending, token, proof } = await provenChange(event);
    const newEmail = field("email").trim().toLowerCase();
    if (!newEmail || newEmail.length > maxEmailLength)
      return fail(400, {
        email: newEmail,
        message: "Enter a valid email address.",
      });
    const { message } = await changeAccount(env, token, "sendEmailChange", {
      elevatedAccessToken: proof,
      newEmail,
    });
    if (message) return fail(400, { email: newEmail, message });
    await continueChange(event, { ...pending, newEmail });
    redirect(303, "/orgs/account/change");
  },
  newCode: async (event) => {
    const { env, user, field, token, proof } = await provenChange(event);
    const { memberships } = await account(event);
    const { message } = await changeAccount(env, token, "confirmEmailChange", {
      elevatedAccessToken: proof,
      code: enteredCode(field("code")),
    });
    if (message) return fail(400, { message });
    // The sidebar and the members lists show the new address from now on.
    const orgIds = memberships.map(({ organization_id }) => organization_id);
    await forget(env, user, ...orgIds);
    finishChange(event, "email");
  },
  password: async (event) => {
    const { env, field, token, proof } = await provenChange(event);
    const password = field("password");
    if (!password) return fail(400, { message: "Enter a password." });
    const { message } = await changeAccount(env, token, "createPassword", {
      elevatedAccessToken: proof,
      password,
    });
    if (message) return fail(400, { message });
    finishChange(event, "password");
  },
  /** Shows a new secret, because the page can't show the last one again. */
  enrol: async (event) => {
    const { env, pending, token } = await provenChange(event, changeActor);
    return enrol(event, env, token, pending);
  },
  twoStep: async (event) => {
    const { env, user, field, pending, token, proof } = await provenChange(
      event,
      changeActor,
    );
    const { message } = await changeAccount(env, token, "verifyTotp", {
      elevatedAccessToken: proof,
      authenticationChallengeId: pending.twoStepChallengeId,
      code: enteredCode(field("code")),
    });
    if (message) return fail(400, { message });
    await forget(env, twoStepId(user));
    finishChange(event, "two-step");
  },
} satisfies Actions;
