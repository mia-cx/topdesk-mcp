import { error, fail, redirect } from "@sveltejs/kit";
import {
  actor,
  adminMembership,
  audit,
  formActor,
  signedIn,
  typedValue,
  type CustomSetting,
  type Method,
  type Redactions,
  waitUntil,
} from "$lib/server/dashboard";
import { knowledgeScope } from "../../../../../scopes.js";
import {
  isShared,
  knowledgeIndex,
  knowledgeName,
  orgStore,
} from "../../../../../worker-connections.js";
import type { Actions, PageServerLoad, RequestEvent } from "./$types";

type KnowledgeStatus = {
  items: number;
  updatedAt: number | null;
  updating: boolean;
  failure: string | null;
  retryAt: number | null;
  outdated: {
    number: string;
    url: string | null;
    updatedAt: number;
    found: number;
  }[];
};

/** The sign-in methods of the environment this route is about. */
async function methodsHere(
  env: Record<string, any>,
  { params }: Pick<RequestEvent, "params">,
) {
  const all: Method[] = await orgStore(env, params.org).listMethods();
  const methods = all
    .filter(({ host }) => host === params.tenant)
    // The one members use as themselves first.
    .sort(
      (a, b) =>
        Number(isShared(a.mode)) - Number(isShared(b.mode)) ||
        a.label.localeCompare(b.label),
    );
  if (!methods.length) error(404, "Environment not found.");
  return methods;
}

/** The methods semantic search can read with. */
const readers = (methods: Method[]) =>
  methods.filter(
    ({ mode, scopes }) => isShared(mode) && scopes.includes(knowledgeScope),
  );

export const load: PageServerLoad = async (event) => {
  const { isAdmin } = await event.parent();
  if (!isAdmin) error(403, "Only organisation admins can do that.");
  const { env, user } = await signedIn(event);
  const methods = await methodsHere(env, event);
  const reader = methods.find(({ knowledge }) => knowledge);
  const status: KnowledgeStatus | null = reader
    ? await knowledgeIndex(
        env,
        knowledgeName(event.params.org, reader.url),
      ).knowledgeStatus()
    : null;
  const {
    settings,
    instructions,
    types,
  }: {
    settings: CustomSetting[];
    instructions: string;
    types: { type: string; label: string }[];
  } = await orgStore(env, event.params.org).environmentSettings(
    event.params.tenant,
  );
  const redactions: Redactions = await orgStore(
    env,
    event.params.org,
  ).environmentRedactions(event.params.tenant);
  // Asking TOPdesk takes a moment, so it's done before the admin opens the page that needs it.
  waitUntil(event)(
    orgStore(env, event.params.org).findModules(event.params.tenant, user),
  );
  return {
    host: event.params.tenant,
    instructions,
    settings: settings.map((setting) => {
      const { id, name, description, type, kind, value } = setting;
      const fixed =
        kind === "boolean" ? (value ? "Yes" : "No") : typedValue(setting);
      return {
        id,
        name,
        description: description ?? "Always filled in with: " + fixed,
        records: types.find((option) => option.type === type)?.label ?? type,
      };
    }),
    hidden: [
      ...redactions.kinds
        .filter(({ kind }) => redactions.texts.includes(kind))
        .map(({ label }) => label),
      ...redactions.patterns,
      ...redactions.modules
        .flatMap(({ records }) => records)
        .filter(({ hidden }) => hidden.length)
        .map(
          ({ label, hidden }) =>
            label +
            ": " +
            hidden.length +
            (hidden.length === 1 ? " field" : " fields"),
        ),
    ],
    methods: methods.map(({ envId, label, mode, everyone, members }) => {
      const chosen = Object.values(members);
      const some = chosen.filter((scopes) => scopes.length).length;
      return {
        envId,
        label,
        mode,
        access: everyone
          ? chosen.length
            ? "Everyone, with exceptions"
            : "Everyone"
          : some
            ? some === 1
              ? "1 person"
              : some + " people"
            : "Nobody",
      };
    }),
    search: {
      reader: reader?.label ?? null,
      readers: readers(methods).map(({ envId, label }) => ({ envId, label })),
      status,
    },
  };
};

export const actions = {
  knowledge: async (event) => {
    const { env, user, orgId, field } = await formActor(event);
    await adminMembership(env, user, orgId);
    const methods = await methodsHere(env, event);
    const store = orgStore(env, orgId);
    const current = methods.find(({ knowledge }) => knowledge);
    const about = { environment: event.params.tenant };
    if (field("search") === "off") {
      if (current && (await store.turnOffKnowledge(current.envId)))
        await audit(env, orgId, user, "Turned off semantic search", about);
    } else {
      const possible = readers(methods);
      const reader =
        current ??
        possible.find(({ envId }) => envId === field("method")) ??
        possible[0];
      if (!reader || !(await store.turnOnKnowledge(orgId, reader.envId)))
        return fail(409, {
          message:
            "Semantic search needs an application integration or API account that can read knowledge items.",
        });
      if (!current)
        await audit(env, orgId, user, "Turned on semantic search", {
          ...about,
          target: reader.label,
        });
    }
    redirect(303, event.url.pathname);
  },
  instructions: async (event) => {
    const { env, user, orgId, form } = await formActor(event);
    await adminMembership(env, user, orgId);
    // Browsers send every line break as two characters. Spaces at the start can mean something in Markdown.
    const instructions = String(form.get("instructions") ?? "")
      .replaceAll("\r\n", "\n")
      .trimEnd();
    const { error: message, changed } = await orgStore(
      env,
      orgId,
    ).saveInstructions(event.params.tenant, instructions);
    if (message) return fail(400, { message, instructions });
    if (changed)
      await audit(
        env,
        orgId,
        user,
        instructions
          ? "Changed the instructions for agents"
          : "Removed the instructions for agents",
        { environment: event.params.tenant },
      );
    redirect(303, event.url.pathname);
  },
  delete: async (event) => {
    const { env, user } = await actor(event);
    const orgId = event.params.org;
    await adminMembership(env, user, orgId);
    await methodsHere(env, event);
    await orgStore(env, orgId).removeEnvironment(event.params.tenant);
    await audit(env, orgId, user, "Deleted an environment", {
      environment: event.params.tenant,
    });
    redirect(303, "/orgs/" + orgId);
  },
} satisfies Actions;
