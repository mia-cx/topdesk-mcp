import { Fault } from "./fault.js";
import { copyOf, getUser, listInvitations, listOrgMemberships, listOrgUsers, listUserMemberships, sessionSeconds } from "./workos.js";
import { twoStepOn } from "./workos-account.js";

const copyKey = "workosCopy";
const endedKey = "endedSessions";
const freshMs = 30_000;
const keptMs = 24 * 3600_000;

/**
 * What WorkOS last said about one user or organisation, so that opening a page doesn't wait for WorkOS.
 * Each has a Durable Object of its own, see `copied`. It's deleted a day after it was last refreshed.
 * A user's object also knows which of their sessions they ended, because the session cookie can't.
 */
export class WorkosCopy {
  #version = crypto.randomUUID();

  constructor(ctx) {
    this.ctx = ctx;
  }

  /** Returns `{ value, at }` when there's a copy, and always the `version` to pass to `rememberWorkos`. */
  async recallWorkos() {
    return { ...await this.ctx.storage.get(copyKey), version: this.#version };
  }

  /** Stores an answer, unless a change was made since `version` was read, because it may predate that. */
  async rememberWorkos(version, value) {
    if (version !== this.#version) return;
    const at = Date.now();
    await Promise.all([this.ctx.storage.put(copyKey, { value, at }), this.ctx.storage.setAlarm(at + keptMs)]);
  }

  async forgetWorkos() {
    this.#version = crypto.randomUUID();
    await this.ctx.storage.delete(copyKey);
    if (!await this.ctx.storage.get(endedKey)) await this.ctx.storage.deleteAlarm();
  }

  /** Ends the session `sid`, or every session that started before now except `keep`. Remembered until their cookies expire. */
  async endSessions({ sid, keep }) {
    const now = Date.now();
    const { ids = {}, others } = await this.ctx.storage.get(endedKey) ?? {};
    const recent = Object.entries(ids).filter(([, at]) => at > now - sessionSeconds * 1000);
    await Promise.all([
      this.ctx.storage.put(endedKey, sid
        ? { ids: { ...Object.fromEntries(recent), [sid]: now }, others }
        : { ids: Object.fromEntries(recent), others: { keep, at: now } }),
      this.ctx.storage.setAlarm(now + keptMs)
    ]);
  }

  async sessionEnded(sid, startedAt) {
    const { ids = {}, others } = await this.ctx.storage.get(endedKey) ?? {};
    return Object.hasOwn(ids, sid) || Boolean(others && others.keep !== sid && startedAt <= others.at);
  }

  /** The alarm. Returns false when this object holds no copy. */
  async expireWorkos() {
    const deleted = await Promise.all([copyKey, endedKey].map(key => this.ctx.storage.delete(key)));
    return deleted.includes(true);
  }
}

/**
 * The copy of what `load` answers for `id`, or the answer itself when there's no copy yet. A copy older than
 * half a minute is still used, and refreshed after the response with `waitUntil`. So a change made in WorkOS
 * itself shows up one page later. If refreshing fails the copy is dropped, so that nobody keeps access they
 * may have lost. The dashboard's own changes call `forget`. A copy for which `usable` is false doesn't
 * count anymore once it's that old.
 */
async function copied(env, waitUntil, id, load, usable = () => true) {
  const copy = copyOf(env, id);
  const { value, at, version } = await copy.recallWorkos();
  const refresh = async () => {
    const answer = await load();
    await copy.rememberWorkos(version, answer);
    return answer;
  };
  const old = Date.now() - at > freshMs;
  if (value === undefined || (old && !usable(value))) return refresh();
  if (old) {
    waitUntil(refresh().catch(async error => {
      console.error(new Fault("Refreshing the copy from WorkOS failed", { cause: error }));
      await copy.forgetWorkos();
    }));
  }
  return value;
}

/** A user's `email`, null if unknown, and `memberships`. Only for showing pages: changes check WorkOS itself. */
export const copiedAccount = (env, waitUntil, userId) => copied(env, waitUntil, userId, async () => {
  const [memberships, user] = await Promise.all([listUserMemberships(env, userId), getUser(env, userId)]);
  return { email: user?.email ?? null, memberships };
});

/** Under which `id` to `forget` whether a user has two-step sign-in. */
export const twoStepId = userId => "two-step:" + userId;

/** Whether the user has two-step sign-in on. An old no is asked again, so nobody stays out who just turned it on. */
export const copiedTwoStep = (env, waitUntil, userId) =>
  copied(env, waitUntil, twoStepId(userId), () => twoStepOn(env, userId), on => on);

/** An organisation's `members`, each `{ id, userId, role, email }`, and pending `invitations`, each `{ id, email }`. */
export const copiedDirectory = (env, waitUntil, organizationId) => copied(env, waitUntil, organizationId, async () => {
  const [memberships, users, invitations] = await Promise.all([
    listOrgMemberships(env, organizationId), listOrgUsers(env, organizationId), listInvitations(env, organizationId)
  ]);
  const emails = new Map(users.map(({ id, email }) => [id, email]));
  return {
    members: memberships.map(({ id, user_id: userId, role }) => ({ id, userId, role, email: emails.get(userId) ?? userId })),
    invitations: invitations.map(({ id, email }) => ({ id, email }))
  };
});

/**
 * Makes a new copy for someone who just signed in. That can also have accepted an invite, so the copies of
 * their organisations that don't have them yet are dropped.
 */
export async function copyAtSignIn(env, waitUntil, userId) {
  await forget(env, userId);
  const { memberships } = await copiedAccount(env, waitUntil, userId);
  await Promise.all(memberships.map(async ({ organization_id: id }) => {
    const { value } = await copyOf(env, id).recallWorkos();
    if (value && !value.members.some(member => member.userId === userId)) await forget(env, id);
  }));
}

/** Drops the copies for these users and organisations, after a change to them. */
export const forget = (env, ...ids) => Promise.all(ids.map(id => copyOf(env, id).forgetWorkos()));
