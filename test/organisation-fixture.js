import { createHash, randomBytes } from "node:crypto";
import { Response } from "miniflare";
import { fakeWorkos, origin, startWorker } from "./worker-fixture.js";

export const users = {
  ada: { id: "user_ADA", email: "ada@example.com" },
  bo: { id: "user_BO", email: "bo@example.com" },
  stranger: { id: "user_STRANGER", email: "stranger@example.com" }
};

/**
 * An organisation where Ada is admin and Bo a member. The `stranger` is signed in but in no organisation. `addEnvironment` adds a shared sign-in method, for
 * acme.topdesk.net unless `url` says otherwise, that can read and write tasks or has the `scopes` given.
 * `tenantPath` is the page of the environment it belongs to. `connect` signs an MCP client in to it through the approval screen. A
 * user-delegated environment first needs `connectTopdesk`. `topdesk(request, url)` answers for TOPdesk.
 */
export async function organisation(t, topdesk = (request, url) => url.pathname === "/oauth/token"
  ? Response.json({ access_token: "app-token", token_type: "Bearer", expires_in: 3600 })
  : Response.json([{ number: "I-42" }]), extraEnv = {}) {
  const workos = fakeWorkos(users);
  const worker = startWorker(t, workos, topdesk, extraEnv);
  const { post, page, request, cookie, signIn } = worker;
  const { session: ada } = await signIn("ada");
  const org = (await post("/orgs", ada, { name: "Acme" })).headers.get("location");
  await post(org + "/members?/invite", ada, { email: users.bo.email, role: "member" });
  const membership = workos.accept(users.bo.email);
  const { session: bo } = await signIn("bo");
  const { session: stranger } = await signIn("stranger");
  const addEnvironment = async ({ scopes = ["tasks.read", "tasks.write"], ...fields }) => {
    const { host } = new URL(fields.url ?? "https://acme.topdesk.net");
    const saved = await post(org + "/environments/new?/save&environment=" + host, ada, [
      ...Object.entries({ url: "https://acme.topdesk.net", mode: "application", id: "app", secret: "secret", ...fields }),
      ...scopes.map(scope => ["scopes", scope])
    ]);
    const [, envId, secret] = (await saved.text()).match(/org_\w+\.(env_[a-f0-9]{24})\.([\w-]{43})/);
    return { path: org + "/environments/" + envId, tenantPath: org + "/environments/" + host, envId, token: [org.slice("/orgs/".length), envId, secret].join(".") };
  };
  /** Signs a member in to TOPdesk for a user-delegated environment, with `code` as TOPdesk's authorization code. */
  const connectTopdesk = async (session, { envId }, code) => {
    const start = await post(org + "?/connect", session, { envId });
    const state = new URL(start.headers.get("location")).searchParams.get("state");
    await request("/oauth/callback?" + new URLSearchParams({ code, state }), {
      headers: { Cookie: [session, cookie(start, "__Host-topdesk-connect")].join("; ") }
    });
  };

  const register = await request("/oauth/register", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Claude", redirect_uris: ["http://127.0.0.1:43210/callback"], token_endpoint_auth_method: "none"
    })
  });
  const { client_id } = await register.json();
  const redirect_uri = "http://127.0.0.1:43210/callback";
  const token = async params => {
    const response = await request("/oauth/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id, ...params })
    });
    return { status: response.status, ...await response.json() };
  };
  /** The approval screen as this user sees it: its HTML and the choices it offers. */
  const approval = async session => {
    const code_verifier = randomBytes(32).toString("base64url");
    const response = await request("/oauth/authorize?" + new URLSearchParams({
      response_type: "code", client_id, redirect_uri, state: "s", code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(code_verifier).digest("base64url")
    }), { headers: { Cookie: session } });
    const html = await response.text();
    return {
      html,
      choices: Array.from(html.matchAll(/name="environment" value="([^"]+)"/g), match => match[1]),
      nonce: html.match(/name="nonce" value="([^"]+)"/)[1],
      cookies: [session, cookie(response, "__Host-topdesk-oauth")].join("; "),
      code_verifier
    };
  };
  /** Gives the client its tokens, for the answer to an approval. */
  const exchange = (approved, { code_verifier }) => token({
    grant_type: "authorization_code", code: new URL(approved.headers.get("location")).searchParams.get("code"), redirect_uri, code_verifier
  });
  /** Approves an environment in the approval screen and returns the client's tokens. */
  const connect = async (session, { envId }) => {
    const { choices, nonce, cookies, code_verifier } = await approval(session);
    const approved = await request("/oauth/authorize", {
      method: "POST", headers: { Accept: "text/html", Origin: origin, Cookie: cookies },
      body: new URLSearchParams({ nonce, environment: choices.find(choice => choice.includes(envId)) })
    });
    return exchange(approved, { code_verifier });
  };
  const refresh = refresh_token => token({ grant_type: "refresh_token", refresh_token });
  const rpc = (headers, method, params = {}) => request("/mcp", {
    method: "POST",
    headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
  });
  /** The tools a client sees with these headers, or the HTTP status that refused it. */
  const tools = async headers => {
    const response = await rpc(headers, "tools/list");
    if (response.status !== 200) return response.status;
    return (await response.json()).result.tools.map(tool => tool.name)
      .filter(name => ["list_incidents", "create_incident"].includes(name));
  };
  const bearer = ({ access_token }) => tools({ Authorization: "Bearer " + access_token });
  const use = async (headers, name, args) => (await (await rpc(headers, "tools/call", { name, arguments: args })).json()).result;
  return { request, cookie, signIn, exchange, runtime: worker.runtime, rpc, use, ada, bo, stranger, org, membership, workos, post, page, addEnvironment, connectTopdesk, approval, connect, refresh, tools, bearer };
}
