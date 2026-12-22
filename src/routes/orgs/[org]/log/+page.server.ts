import { error } from "@sveltejs/kit";
import { directory, emailOf, signedIn } from "$lib/server/dashboard";
import { orgStore } from "../../../../worker-connections.js";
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
  if (outcome === "blocked") return { ok: false, text: "Blocked by a setting" };
  if (outcome === "setting") return { ok: false, text: "Setting needed" };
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
  const { members } = await directory(event);
  const emails = new Map(members.map(({ userId, email }) => [userId, email]));
  const former = new Set(
    entries.map(({ userId }) => userId).filter((id) => id && !emails.has(id)),
  );
  await Promise.all(
    [...former].map(async (id) => emails.set(id!, await emailOf(event, id!))),
  );
  return {
    reads,
    older: older && older.at + "-" + older.id,
    days,
    paged: before !== null,
    entries: entries.map((entry) => ({
      ...entry,
      who: (entry.userId && emails.get(entry.userId)) || null,
      result: result(entry),
    })),
  };
};
