import { about } from "./countries.js";

const day = "(?:0?[1-9]|[12]\\d|3[01])";
const month = "(?:0?[1-9]|1[0-2])";
const year = "(?:19|20)\\d{2}";
const months = Array.from({ length: 12 }, (_, index) => new Date(Date.UTC(2026, index, 15)));
const escaped = text => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

/** The names of the months in a language, both by themselves and after a day, which can have another ending. */
function monthNames(language) {
  const names = ["long", "short"].flatMap(width => [{ month: width }, { month: width, day: "numeric" }].flatMap(options => {
    const written = new Intl.DateTimeFormat(language, { ...options, timeZone: "UTC", calendar: "gregory" });
    return months.map(month => written.formatToParts(month).find(({ type }) => type === "month").value);
  }));
  return names.map(name => name.toLowerCase().replace(/\.$/, "")).filter(name => /\p{L}{2}/u.test(name));
}

/** Whether people in a country write the month before the day. */
const monthFirst = (language, code) => new Intl.DateTimeFormat(language.split("-")[0] + "-" + code, { dateStyle: "short", timeZone: "UTC" })
  .formatToParts(months[0]).find(({ type }) => type === "month" || type === "day").type === "month";

// Short names that are ordinary words in another language, so those need a year.
const ordinary = ["out", "set", "des", "ago", "pro"];

/** The patterns for dates as people write them in these countries, for a regular expression with the `iu` flags. */
export function datePatterns(codes) {
  const countries = about(codes);
  const names = [...new Set(["en", ...countries.flatMap(({ languages }) => languages)].flatMap(monthNames).concat("mrt", "sept"))]
    .sort((first, second) => second.length - first.length);
  const oneOf = list => "(?:" + list.map(escaped).join("|") + ")(?![\\p{L}\\p{M}])\\.?";
  const [any, clear] = [oneOf(names), oneOf(names.filter(name => !ordinary.includes(name)))];
  const start = "(?<![\\p{L}\\p{N}])";
  const of = "(?:[ -]|,? (?:of|de|del|di) )";
  const [ordinal, mark] = ["(?:\\.|e|er|st|nd|rd|th|\u00ba|\u00b0|\ub144)?", "[-/.]"];
  return [
    // A year in front, also as Hungarians and Koreans write it.
    "(?<!\\d)" + year + "(?<mark>[-/.])" + month + "\\k<mark>" + day + "(?!\\d)", "(?<!\\d)" + year + "\\. ?" + month + "\\. ?" + day + "\\.?(?!\\d)",
    // With dots only a full year, because 10.0.12 is more often a version or an address.
    "(?<![\\d.])" + day + "(?:(?<mark>[-/])" + month + "\\k<mark>(?:\\d{4}|\\d{2})|\\. ?" + month + "\\. ?\\d{4})(?!\\d)",
    "(?<!\\d)" + day + ordinal + of + any + of + "\\d{4}(?!\\d)", "(?<!\\d)" + day + ordinal + of + clear + "(?:,?(?: |-)\\d{4}(?!\\d))?",
    start + clear + " " + day + "(?:st|nd|rd|th)?(?![\\p{L}\\d])(?:,? \\d{4}(?!\\d))?",
    "(?<!\\d)" + year + "\\.? " + any + " " + day + "\\.?(?!\\d)",
    "(?:\\d{4}|\\d{2}) ?[\u5e74\ub144] ?\\d{1,2} ?[\u6708\uc6d4] ?\\d{1,2} ?[\u65e5\uc77c\u53f7\u865f]",
    ...(countries.some(({ code, languages: [language] }) => monthFirst(language, code)) ?
      ["(?<![\\d.])" + month + "(?<mark>[-/])" + day + "\\k<mark>(?:\\d{4}|\\d{2})(?!\\d)"] : [])
  ];
}
