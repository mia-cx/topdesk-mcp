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

/** Labels to filter reports by. */
const tagFields = ["organisation", "connection", "mode", "tool", "operation"];

/** What was going on, by context. Names and numbers only: see `connectionMonitor`, `monitored` and `Fault`. */
const contextFields = {
  trace: traceFields,
  connection: ["environment", "client", "scopes", "apiToken", "knowledgeSearch"],
  call: ["milliseconds", "parameters", "dryRun", "earlier"],
  page: ["route", "action"],
  details: ["step", "request", "status", "contentType", "bytes", "pass", "language", "start", "size", "failures", "texts"]
};

/** What these may look like, because TOPdesk decides what's in them. Anything else becomes "other". */
const patterns = {
  contentType: /^(application\/(json|xml|pdf|octet-stream|x\.topdesk-[a-z0-9-]{1,40}\+json)|text\/(html|plain|xml))$/,
  language: /^[a-z]{2,3}(-([A-Z]{2}|[A-Z][a-z]{3}))?$/
};
const checked = values => Object.fromEntries(Object.entries(values)
  .map(([key, value]) => [key, patterns[key]?.test(value) === false ? "other" : value]));

const pick = (object, keys) =>
  Object.fromEntries(keys.filter(key => object[key] !== undefined).map(key => [key, object[key]]));

/** Error messages can quote what was being read, such as JSON from TOPdesk, so quoted text goes. */
const scrubText = text => text
  ?.replace(/"[^"]*"?|'[^']*'|`[^`]*`/g, "[...]")
  .replace(/\S+@\S+/g, "[...]")
  .replace(/\?\S*/g, "")
  .slice(0, 300);

/** A page or request name without its query, IDs and TOPdesk hosts, so that one page has one name. */
export const scrubName = name => name?.replace(/[?#].*$/, "").replace(/\/(org|env|set)_\w+/g, "/:$1")
  .replace(/\/[\w-]+(\.|%2e)topdesk(\.|%2e)net/gi, "/:tenant");

/**
 * Stack frames of the Worker only have the path of its file, which becomes a URL that Sentry can look up a
 * source map by. In the browser they have one already.
 */
const scrubFrame = frame => {
  if (!frame.filename?.endsWith(".js") || /^https?:/.test(frame.filename)) return frame;
  const file = "app:///" + frame.filename.split("/").at(-1);
  return { ...frame, filename: file, abs_path: file };
};

/** The details of a `Fault` and of the ones that caused it. The outermost one wins. */
function faultDetails(error) {
  const found = [];
  for (let current = error; current && found.length < 5; current = current.cause) found.unshift(current.details);
  return Object.assign({}, ...found);
}

/** `hint.originalException` is the error that the event is about, if any. */
export function scrubEvent(event, hint) {
  const { exception, message, transaction, request, tags } = event;
  const contexts = { ...event.contexts, details: faultDetails(hint?.originalException) };
  return {
    ...pick(event, eventFields),
    // Otherwise Sentry adds the sender's country and city, which it derives from their IP address.
    sdk: { ...event.sdk, settings: { infer_ip: "never" } },
    ...(message && { message: scrubText(message) }),
    ...(transaction && { transaction: scrubName(transaction) }),
    ...(request && { request: { method: request.method, url: scrubName(request.url) } }),
    contexts: Object.fromEntries(Object.entries(contextFields).filter(([name]) => contexts[name])
      .map(([name, fields]) => [name, checked(pick(contexts[name], fields))])),
    ...(tags && { tags: pick(tags, tagFields) }),
    ...(exception && {
      exception: { values: exception.values?.map(value => ({
        ...value, value: scrubText(value.value), ...(value.stacktrace && {
          stacktrace: { ...value.stacktrace, frames: value.stacktrace.frames?.map(scrubFrame) }
        })
      })) }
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
