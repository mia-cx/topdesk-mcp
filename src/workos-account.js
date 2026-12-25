import { copyOf, workosRequest } from "./workos.js";

/**
 * What a successful mutation answers with, and the fields needed from it. WorkOS answers a refusal with
 * another type, see `refusals`. https://workos.com/docs/widgets-api
 */
const mutations = {
  updateProfile: ["ProfileUpdated"],
  verifyCurrentEmail: ["CurrentEmailVerified", "elevatedAccessToken"],
  sendEmailChange: ["EmailChangeSent"],
  confirmEmailChange: ["EmailChangeConfirmed"],
  createPassword: ["PasswordCreated"],
  updatePassword: ["PasswordUpdated"],
  enrollTotp: ["TotpFactor", "authenticationChallengeId qrCode secret"],
  verifyTotp: ["TotpVerified"],
  removeMfaFactor: ["MfaFactorRemoved"],
  deletePasskey: ["PasskeyDeleted"],
  revokeSession: ["SessionRevoked"],
  revokeAllSessions: ["AllSessionsRevoked"]
};

/** What was asked for is already so. */
const alreadyDone = new Set(["NoMfaFactorsEnrolled", "PasskeyNotFound", "SessionNotFound"]);

const wrongCode = "That code isn't right.";
const oldCode = "That code doesn't work any more. Send a new one.";
const startAgain = "That took too long. Cancel and start again.";
const refusals = {
  VerificationCodeIncorrect: wrongCode,
  VerificationCodeExpired: oldCode,
  VerificationCodePreviouslyUsed: oldCode,
  VerificationTooManyAttempts: oldCode,
  EmailChangeCodeIncorrect: wrongCode,
  EmailChangeCodeExpired: oldCode,
  EmailChangeCodePreviouslyUsed: oldCode,
  EmailChangeTooManyAttempts: oldCode,
  TotpVerificationFailed: wrongCode,
  ElevatedAccessTokenExpired: startAgain,
  ElevatedAccessTokenInvalid: startAgain,
  IdentityVerificationExpired: startAgain,
  IdentityVerificationInvalid: startAgain,
  NoPendingEmailChange: startAgain,
  DailyEmailQuotaExceeded: "Too many codes were sent today. Try again tomorrow.",
  EmailManagedByProvider: "Your organisation manages this email address.",
  EmailChangeNotAvailable: "This email address can't be changed.",
  EmailNotAvailable: "You can't use that email address.",
  InvalidEmail: "Enter a valid email address.",
  IncorrectPassword: "Your current password isn't right.",
  UserAlreadyHasPassword: "You already have a password.",
  TotpAlreadyEnrolled: "Two-step sign-in is already on."
};

/** Why a password was refused. Each says one thing, for the `code` WorkOS gives. */
const passwordProblems = {
  password_too_short: ({ minimumLength }) => `Use at least ${minimumLength} characters.`,
  password_too_long: ({ maximumLength }) => `Use at most ${maximumLength} characters.`,
  password_missing_character_type: ({ characterType }) =>
    `Add a ${{ Lowercase: "lowercase letter", Uppercase: "capital letter", Number: "number" }[characterType] ?? "symbol"}.`,
  password_pwned: () => "This password is in a known data breach. Choose another one.",
  password_reused: () => "You used this password before. Choose another one.",
  password_too_weak: () => "This password is too easy to guess.",
  password_contains_email: () => "Leave your email address out of your password."
};

function refusal({ __typename: type, violations = [] }) {
  if (type !== "PasswordPolicyViolation") return refusals[type] ?? "That didn't work. Try again later.";
  const problems = violations.map(violation => passwordProblems[violation.code]?.(violation)).filter(Boolean);
  return [...new Set(problems)].join(" ") || "Choose a stronger password.";
}

/**
 * A token to manage this user's own sign-in with, for an hour. WorkOS ties it to the user, so nothing done
 * with it can reach anyone else. It works for someone without an organisation too.
 */
export async function accountToken(env, userId) {
  const { token } = await workosRequest(env, "widgets/token", { method: "POST", body: { user_id: userId } });
  return token;
}

async function ask(env, token, query, variables) {
  const { data, errors } = await workosRequest(env, "client/graphql", { method: "POST", token, body: { query, variables } });
  // The messages can repeat what was entered, so they stay out of the error.
  if (errors?.length || !data) throw new Error("WorkOS account request failed");
  return data;
}

/** Makes a change to the user's own account. Returns the fields listed in `mutations`, or a `message` when refused. */
export async function changeAccount(env, token, name, input) {
  const [success, fields] = mutations[name];
  const type = name[0].toUpperCase() + name.slice(1) + "Input";
  const violations = name.endsWith("Password")
    ? "... on PasswordPolicyViolation { violations { code minimumLength maximumLength characterType } }" : "";
  const { [name]: result } = await ask(env, token, `mutation($input: ${type}!) { ${name}(input: $input) {
    __typename ${fields ? `... on ${success} { ${fields} }` : ""} ${violations} } }`, { input });
  return result.__typename === success || alreadyDone.has(result.__typename) ? result : { message: refusal(result) };
}

/** Ends one session of the user, here at once and at WorkOS, so it isn't in the list anymore. Returns a `message` when refused. */
export async function endSession(env, userId, sessionId) {
  const result = await changeAccount(env, await accountToken(env, userId), "revokeSession", { sessionId });
  if (!result.message) await copyOf(env, userId).endSessions({ sid: sessionId });
  return result;
}

/** Emails a code to the user's current address. Returns the `challengeId` it answers, or a `message` when refused. */
export async function sendCode(env, token) {
  const { sendVerificationCode: result } = await ask(env, token,
    "mutation { sendVerificationCode { __typename ... on VerificationCodeSent { authenticationChallengeId } } }");
  return result.__typename === "VerificationCodeSent"
    ? { challengeId: result.authenticationChallengeId } : { message: refusal(result) };
}

/** A browser and system, such as "Firefox on Windows". Other browsers name Chrome and Safari too, so those come last. */
function device(userAgent = "") {
  const first = names => names.find(([, pattern]) => pattern.test(userAgent))?.[0];
  const browser = first([["Edge", /Edg/], ["Opera", /OPR/], ["Firefox", /Firefox|FxiOS/], ["Chrome", /Chrome|CriOS/], ["Safari", /Safari/]]);
  const system = first([["iPhone", /iPhone/], ["iPad", /iPad/], ["Android", /Android/], ["Windows", /Windows/], ["macOS", /Mac OS X/], ["Linux", /Linux/]]);
  return [browser, system].filter(Boolean).join(" on ") || "Unknown device";
}

/** Whether the user has two-step sign-in turned on. AuthKit then asks for a code when they sign in. */
export async function twoStepOn(env, userId) {
  const { me } = await ask(env, await accountToken(env, userId), "{ me { mfaEnabled } }");
  return me.mfaEnabled === true;
}

/** How the user signs in, and where they're signed in. `sessionId` is the session that asks. */
export async function accountDetails(env, userId, sessionId) {
  const { me, authenticationSettings: settings, passkeys, sessions } = await ask(env, await accountToken(env, userId), `{
    me { firstName lastName passwordSet mfaEnabled }
    authenticationSettings { passwordAuthEnabled mfaEnabled }
    passkeys { id createdAt lastVerifiedAt }
    sessions { id userAgent createdAt lastActivityAt currentLocation { cityName countryISOCode } }
  }`);
  return {
    firstName: me.firstName ?? "",
    lastName: me.lastName ?? "",
    password: settings.passwordAuthEnabled ? me.passwordSet : null,
    twoStep: settings.mfaEnabled ? me.mfaEnabled : null,
    passkeys: passkeys.map(({ id, createdAt, lastVerifiedAt }) => ({ id, added: createdAt, used: lastVerifiedAt })),
    sessions: sessions.map(({ id, userAgent, createdAt, lastActivityAt, currentLocation: place }) => ({
      id, isCurrent: id === sessionId, device: device(userAgent ?? ""), used: lastActivityAt ?? createdAt,
      place: place && [place.cityName, place.countryISOCode].filter(Boolean).join(", ")
    })).sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent) || b.used.localeCompare(a.used))
  };
}
