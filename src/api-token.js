const maxLength = 1024;
const unexpected = "TOPdesk didn't answer as expected, so the token wasn't saved. Try again later.";

/**
 * Checks a member's personal API token with one request to their environment's `url`. Returns null when
 * it works and belongs to a person, otherwise what to tell the member. Never includes the token or
 * TOPdesk's answer.
 */
export async function apiTokenProblem(url, loginName, token) {
  if (!loginName || !token || loginName.length > maxLength || token.length > maxLength) {
    return "Enter your login name and token (up to 1,024 characters each).";
  }
  // Basic auth splits on the first colon.
  if (loginName.includes(":")) return "The login name can't contain a colon.";
  try {
    const response = await fetch(new URL("/tas/api/operators/current", url), {
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      headers: { Accept: "application/json", Authorization: "Basic " + Buffer.from(loginName + ":" + token).toString("base64") }
    });
    if (response.status === 401 || response.status === 403) {
      return "TOPdesk refused this login name and token. Check both, and your TOPdesk account's API permissions.";
    }
    if (!response.ok) return unexpected;
    const operator = await response.json();
    if (typeof operator?.id !== "string") return unexpected;
    return operator.apiAccount === true ? "This login belongs to an API account. Use a token from your own TOPdesk account." : null;
  } catch {
    return unexpected;
  }
}
