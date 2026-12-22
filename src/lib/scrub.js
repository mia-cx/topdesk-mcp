/** Everything Sentry could collect by itself is off. What's left goes through `scrubEvent` and `scrubSpan`. */
export const dataCollection = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  frameContextLines: 0
};
/**
 * What may be sent to Sentry. Errors and timings go through these functions in the Worker and in the
 * browser, which keep only what's listed here, so ticket contents, search terms, credentials, email
 * addresses and IP addresses stay out.
 */
const eventFields = ["event_id", "timestamp", "platform", "level", "logger", "release", "environment",
  "sdkProcessingMetadata", "fingerprint", "debug_meta", "type"];
const traceFields = ["trace_id", "span_id", "parent_span_id", "op", "status"];
const spanAttributes = /^(sentry\.(op|origin|source|environment|release|sample_rate|segment\.id|sdk\.(name|version))|http\.(request\.method|response\.status_code))$/;

const pick = (object, keys) =>
  Object.fromEntries(keys.filter(key => object[key] !== undefined).map(key => [key, object[key]]));

/** Error messages can quote what was being read, such as JSON from TOPdesk, so quoted text goes. */
const scrubText = text => text
  ?.replace(/"[^"]*"?|'[^']*'|`[^`]*`/g, "[...]")
  .replace(/\S+@\S+/g, "[...]")
  .replace(/\?\S*/g, "")
  .slice(0, 300);

/** A page or request name without its query and IDs, so that one page has one name. */
export const scrubName = name => name?.replace(/[?#].*$/, "").replace(/\/(org|env)_\w+/g, "/:$1");

export function scrubEvent(event) {
  const { exception, message, transaction, request, contexts, tags } = event;
  return {
    ...pick(event, eventFields),
    // Otherwise Sentry adds the sender's country and city, which it derives from their IP address.
    sdk: { ...event.sdk, settings: { infer_ip: "never" } },
    ...(message && { message: scrubText(message) }),
    ...(transaction && { transaction: scrubName(transaction) }),
    ...(request && { request: { method: request.method, url: scrubName(request.url) } }),
    ...(contexts?.trace && { contexts: { trace: pick(contexts.trace, traceFields) } }),
    ...(tags && { tags: pick(tags, ["organisation"]) }),
    ...(exception && {
      exception: { values: exception.values?.map(value => ({ ...value, value: scrubText(value.value) })) }
    })
  };
}

export function scrubSpan(span) {
  const attributes = Object.fromEntries(Object.entries(span.attributes ?? {}).filter(([key]) => spanAttributes.test(key)));
  const segment = span.attributes?.["sentry.segment.name"];
  if (segment) {
    attributes["sentry.segment.name"] = typeof segment === "string"
      ? scrubName(segment)
      : { ...segment, value: scrubName(segment.value) };
  }
  return { ...span, name: scrubName(span.name), attributes, links: undefined };
}
