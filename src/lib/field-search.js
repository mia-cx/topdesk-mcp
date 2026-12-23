// What TOPdesk calls them elsewhere, so that people find them by those names too.
/** @type {Record<string, string>} */
const otherNames = {
  caller: "customer client klant aanmelder melder",
  callerBranch: "customer client klant vestiging",
  requester: "customer client klant aanvrager",
  operator: "behandelaar"
};

/** The words somebody searches for. */
export const searchWords = (/** @type {string} */ search) => search.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * The fields that have every word in one of their names: `label` is what people see, `plain` what it's called without
 * a name of its own, and `field` what TOPdesk's API calls it.
 * @template {{ field: string, label: string, plain?: string }} Field
 * @param {Field[]} fields
 * @param {string[]} words
 */
export const findFields = (fields, words) => fields.filter(({ field, label, plain = "" }) => {
  const names = [label, plain, field, otherNames[field.split(".")[0]]].join(" ").toLowerCase();
  return words.every(word => names.includes(word));
});
