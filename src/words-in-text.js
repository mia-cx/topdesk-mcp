export const [wordStart, wordEnd] = ["(?<![\\p{L}\\p{N}])", "(?![\\p{L}\\p{N}\\p{M}])"];

/** The text without accents, and with the same length. */
export const withoutAccents = text => /[^\x00-\x7f]/.test(text) ? text.replace(/[^\x00-\x7f]/gu, character => {
  if (character === "\u2019") return "'";
  const base = character.normalize("NFD").replace(/\p{M}/gu, "");
  return base.length === character.length ? base : character;
}) : text;
const escaped = text => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
/** A word as a part of a pattern, where an accent can also be a character of its own. */
export const wordPattern = word => withoutAccents(word.normalize("NFC")).trim().split(/\s+/)
  .map(part => escaped(part).replace(/\p{L}/gu, "$&\\p{M}*")).join("\\s+");
export const oneOf = patterns => "(?:" + [...new Set(patterns)].sort((a, b) => b.length - a.length).join("|") + ")";
const matching = pattern => function* (text) {
  for (const { index, 0: match } of withoutAccents(text).matchAll(pattern)) yield [index, index + match.length];
};

/** Finds these words and phrases, whatever their capitals and accents, but not inside another word. They can overlap. */
export function wordFinder(words) {
  const pattern = new RegExp(wordStart + oneOf(words.map(wordPattern)) + wordEnd, "giu");
  return function* (text) {
    const plain = withoutAccents(text);
    pattern.lastIndex = 0;
    for (let match; (match = pattern.exec(plain));) {
      const { index, 0: { length } } = match;
      // Others can use the pattern before this goes on.
      yield [index, index + length];
      // A character can be two units long, and from halfway one the pattern would find the same again.
      pattern.lastIndex = index + String.fromCodePoint(plain.codePointAt(index)).length;
    }
  };
}

const particles = ["van", "von", "de", "den", "der", "het", "'t", "ten", "ter", "te", "la", "le", "du", "di", "el", "al", "bin"];
const between = "(?:[\\s,._-]+(?:" + particles.join("|") + "|\\p{L}\\.))*[\\s,._-]+";
/**
 * Finds people by the names TOPdesk has for them, in any order and with initials or "van der" in between. One
 * name by itself needs its capital, because many are words too.
 */
export function* nameFinders(names) {
  const parts = names.flatMap(name => name.split(/[\s,]+/)).filter(part => /^\p{Lu}[\p{L}\p{M}'\u2019-]+$/u.test(part));
  if (!parts.length) return;
  const any = oneOf(parts.map(wordPattern));
  yield matching(new RegExp(wordStart + any + "(?:" + between + any + ")+(?:'?s)?" + wordEnd, "giu"));
  yield matching(new RegExp(wordStart + oneOf(parts.flatMap(part => [part, part.toUpperCase()]).map(wordPattern)) + "(?:'?s)?" + wordEnd, "gu"));
}

/** A name with a capital for each part, also when somebody typed it without them or in capitals only. */
export const capitalised = name => name.split(" ").map(word => {
  const lower = word.toLowerCase();
  if (word.includes(".") || particles.includes(lower) || (word !== lower && word !== word.toUpperCase())) return word;
  return lower.replace(/(?:^|-)\p{L}/gu, letter => letter.toUpperCase());
}).join(" ");
