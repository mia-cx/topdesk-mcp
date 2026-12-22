import { redirect } from "@sveltejs/kit";
import { audit, formActor, membership, signedIn } from "$lib/server/dashboard";
import { canWrite } from "../../../../scopes.js";
import { orgStore } from "../../../../worker-connections.js";
import type { Actions, PageServerLoad } from "./$types";

type Grant = {
  grantId: string;
  clientId: string;
  clientName: string;
  connectedAt: number;
  usedAt: number;
  label: string;
  scopes: string[];
  /** The names of the shared sign-in methods it may act as too. */
  also: string[];
};

const day = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The MCP clients the signed-in member connected in this organisation, last used first. */
export const load: PageServerLoad = async (event) => {
  await event.parent();
  const { env, user } = await signedIn(event);
  const grants: Grant[] = await orgStore(env, event.params.org).listGrants(
    user,
  );
  return {
    clients: grants
      .sort((a, b) => b.usedAt - a.usedAt)
      .map(
        ({ grantId, clientId, clientName, label, scopes, also, ...times }) => ({
          grantId,
          name: clientName,
          // A client chooses its own name, but its metadata URL shows whose it is.
          host: clientId.startsWith("https://") ? new URL(clientId).host : null,
          environment: label,
          also: also.join(", "),
          access: !scopes.length
            ? "No access"
            : canWrite(scopes)
              ? "Read and write"
              : "Read only",
          connected: day(times.connectedAt),
          used: day(times.usedAt),
        }),
      ),
  };
};

export const actions = {
  revoke: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
    await membership(env, user, orgId);
    const revoked = await orgStore(env, orgId).revokeGrant(
      user,
      field("grantId"),
    );
    if (revoked)
      await audit(env, orgId, user, "Revoked an MCP client", {
        target: revoked.clientName,
        environment: revoked.environment,
      });
    redirect(303, event.url.pathname);
  },
} satisfies Actions;
