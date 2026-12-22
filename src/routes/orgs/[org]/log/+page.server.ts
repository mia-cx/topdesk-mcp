import { error } from "@sveltejs/kit";
import { signedIn } from "$lib/server/dashboard";
import { orgStore } from "../../../../worker-connections.js";
import { getUser } from "../../../../workos.js";
import type { PageServerLoad } from "./$types";

type Entry = {
  id: number;
  at: number;
  userId: string | null;
  client: string | null;
  environment: string | null;
  action: string;
  operation: string | null;
  target: string | null;
  detail: string | null;
  outcome: string | null;
};

/** What the log says about how a TOPdesk operation ended. Dashboard changes are only logged once done. */
function result({ operation, outcome }: Entry) {
  if (!operation) return { ok: true, text: "Done" };
  if (outcome === "refused") return { ok: false, text: "Outside scopes" };
  if (outcome === "failed") return { ok: false, text: "No answer" };
  if (outcome === "incomplete") return { ok: false, text: "Not fully done" };
  if (!outcome) return { ok: false, text: "Unknown" };
  if (outcome === "429") return { ok: false, text: "Too many requests" };
  const ok = outcome.startsWith("2") || outcome === "304";
  return { ok, text: ok ? "Done" : "TOPdesk error " + outcome };
}

/** A page of the organisation's audit log: changes only, unless `?show=all` adds everything MCP read. */
export const load: PageServerLoad = async (event) => {
  const { isAdmin } = await event.parent();
  if (!isAdmin) error(403, "Only organisation admins can do that.");
  const { env } = await signedIn(event);
  const params = event.url.searchParams;
  const reads = params.get("show") === "all";
  // `before` is the time and ID of the last entry on the previous page.
  const [, at, id] =
    params.get("before")?.match(/^(\d{1,15})-(\d{1,15})$/) ?? [];
  const before = at ? { at: Number(at), id: Number(id) } : null;
  const {
    entries,
    older,
    days,
  }: {
    entries: Entry[];
    older: { at: number; id: number } | null;
    days: number;
  } = await orgStore(env, event.params.org).listAudit({
    before,
    reads,
  });
  const userIds = [...new Set(entries.map(({ userId }) => userId))];
  const emails = new Map(
    await Promise.all(
      userIds.map(
        async (id) =>
          [id, id && ((await getUser(env, id))?.email ?? id)] as const,
      ),
    ),
  );
  return {
    reads,
    older: older && older.at + "-" + older.id,
    days,
    paged: before !== null,
    entries: entries.map((entry) => ({
      ...entry,
      who: (emails.get(entry.userId) as string | null) ?? null,
      result: result(entry),
    })),
  };
};
