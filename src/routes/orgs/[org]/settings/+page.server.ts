import { error, fail, redirect } from "@sveltejs/kit";
import { auditDayOptions } from "$lib/audit.js";
import {
  adminMembership,
  audit,
  formActor,
  hasTwoStep,
  signedIn,
  type Membership,
} from "$lib/server/dashboard";
import { orgStore } from "../../../../worker-connections.js";
import { forget } from "../../../../workos-copy.js";
import {
  deleteOrganization,
  listOrgMemberships,
  renameOrganization,
} from "../../../../workos.js";
import type { Actions, PageServerLoad } from "./$types";

const maxNameLength = 100;

/** The IDs of the organisation's members, whose copies name it. */
async function memberIds(env: Record<string, any>, orgId: string) {
  const memberships: Membership[] = await listOrgMemberships(env, orgId);
  return memberships.map(({ user_id }) => user_id);
}

export const load: PageServerLoad = async (event) => {
  const { isAdmin } = await event.parent();
  if (!isAdmin) error(403, "Only organisation admins can do that.");
  const { env } = await signedIn(event);
  const store = orgStore(env, event.params.org);
  const [auditDays, twoStepRequired]: [number, boolean] = await Promise.all([
    store.auditDays(),
    store.twoStepRequired(),
  ]);
  return { auditDays, twoStepRequired };
};

export const actions = {
  rename: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
    await adminMembership(env, user, orgId);
    const name = field("name");
    if (!name || name.length > maxNameLength)
      return fail(400, {
        message: `Enter a name of up to ${maxNameLength} characters.`,
      });
    await renameOrganization(env, orgId, name);
    await forget(env, ...(await memberIds(env, orgId)));
    await audit(env, orgId, user, "Renamed the organisation", { target: name });
    redirect(303, "/orgs/" + orgId + "/settings");
  },
  auditDays: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
    await adminMembership(env, user, orgId);
    const days = Number(field("days"));
    if (!auditDayOptions.includes(days))
      return fail(400, { auditMessage: "Choose one of the periods." });
    const store = orgStore(env, orgId);
    const previous: number = await store.auditDays();
    if (days !== previous) {
      await store.setAuditDays(days);
      await audit(env, orgId, user, "Changed how long the audit log is kept", {
        detail: `${previous} days to ${days} days`,
      });
    }
    redirect(303, "/orgs/" + orgId + "/settings");
  },
  twoStep: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
    await adminMembership(env, user, orgId);
    const on = field("required") === "yes";
    // Or they would lock themselves out.
    if (on && !(await hasTwoStep(event, orgId)))
      return fail(409, { needsTwoStep: true });
    const store = orgStore(env, orgId);
    if (on !== (await store.twoStepRequired())) {
      await store.requireTwoStep(on);
      await audit(
        env,
        orgId,
        user,
        on ? "Required two-step sign-in" : "Stopped requiring two-step sign-in",
      );
    }
    redirect(303, "/orgs/" + orgId + "/settings");
  },
  zeroRetention: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
    await adminMembership(env, user, orgId);
    const on = field("retention") === "zero";
    const store = orgStore(env, orgId);
    if (on !== (await store.zeroRetention())) {
      await store.changeZeroRetention(on);
      if (!on) await audit(env, orgId, user, "Turned off zero data retention");
    }
    redirect(303, "/orgs/" + orgId + "/settings");
  },
  delete: async (event) => {
    const { env, user, orgId } = await formActor(event);
    await adminMembership(env, user, orgId);
    // Close storage so nothing can be saved or used, delete in WorkOS, then erase.
    // If WorkOS refuses, reopen: the organisation keeps its environments.
    const store = orgStore(env, orgId);
    const members = await memberIds(env, orgId);
    await store.close();
    try {
      await deleteOrganization(env, orgId);
    } catch (cause) {
      await store.reopen();
      throw cause;
    }
    await store.removeAll();
    await forget(env, orgId, ...members);
    redirect(303, "/orgs");
  },
} satisfies Actions;
