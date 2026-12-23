const entities = {
  __proto__: null,
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", euro: "€", deg: "°", middot: "·", bull: "•", hellip: "…",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", szlig: "ß",
  ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009", shy: "\u00ad", zwj: "\u200d", zwnj: "\u200c", lrm: "\u200e", rlm: "\u200f"
};
// Combining marks, for entities such as &eacute; and &Uuml;.
const accents = {
  acute: "\u0301", grave: "\u0300", circ: "\u0302", tilde: "\u0303", uml: "\u0308", ring: "\u030a", cedil: "\u0327"
};
const blockTag = /^\/?(?:br|p|div|li|ul|ol|tr|td|th|table|h[1-6])\b/i;

// About 450 tokens of Dutch or English. The embedding model takes far more, but a short piece says one thing.
const maxPartLength = 1700;
const maxKeywordLength = 500;
const excerptLength = 300;
const excerptLead = 100;

function decodeEntity(entity, decimal, hex, name) {
  if (!name) {
    const code = decimal ? Number(decimal) : Number.parseInt(hex, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  }
  const [, letter, accent] = /^([a-z])([a-z]+)$/i.exec(name) ?? [];
  return entities[name] ?? (accents[accent] ? (letter + accents[accent]).normalize("NFC") : entity);
}

const entity = /&(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z]{2,8});/iy;
const readablePiece = /<(?<tag>[a-z/!][^<>]*)>|(?<entity>&(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z]{2,8});)|(?<space>\s+)|(?<special>\p{Cf}|\p{Pd})|[^<&\s\p{Cf}\p{Pd}]+|[<&]/giu;
/**
 * A character as people read it between `before` and `after`, where any dash or space will do. Nothing for soft
 * hyphens, direction marks and the like. Only a long dash between two words stays, because a hyphen would join them.
 */
const asRead = (character, before, after) => character.replace(/\p{Cf}/gu, "").replace(/\s/g, " ")
  .replace(/\p{Pd}/gu, dash => /[\u2014\u2015]/.test(dash) && [before, after].every(other => /\p{L}/u.test(other)) ? dash : "-");
const [newline, space] = ["\n", " "].map(character => character.charCodeAt(0));

/**
 * How TOPdesk's HTML reads, as `text`. A block starts a line, other formatting is left out, and characters are
 * simplified by `asRead`. `source(at)` says which part of `html` the character at that place stands for, as
 * `[start, end]`, which is empty for the start of a line. Answers can be megabytes, so it keeps numbers only.
 */
export function readable(html, keepLines = false) {
  const codes = new Uint16Array(html.length);
  const starts = new Uint32Array(html.length);
  let length = 0;
  const add = (code, start) => {
    if (code === space && codes[length - 1] === space) return;
    codes[length] = code;
    starts[length++] = start;
  };
  for (const { index, 0: piece, groups } of html.matchAll(readablePiece)) {
    if (groups.tag !== undefined) {
      if (blockTag.test(groups.tag)) add(newline, index);
    } else if (groups.space) add(keepLines && piece.includes("\n") ? newline : space, index);
    else if (groups.entity || groups.special) {
      const decoded = asRead(groups.special ?? decodedEntity(piece), String.fromCharCode(codes[length - 1] ?? space), html[index + piece.length] ?? "");
      for (let at = 0; at < decoded.length; at++) add(decoded.charCodeAt(at), index);
    } else for (let at = 0; at < piece.length; at++) add(piece.charCodeAt(at), index + at);
  }
  return {
    text: Buffer.from(codes.buffer, 0, length * 2).toString("utf16le"),
    source(at) {
      const start = starts[at];
      if (codes[at] === newline) return [start, start];
      entity.lastIndex = start;
      return [start, start + (html[start] === "&" && entity.exec(html)?.[0].length || 1)];
    }
  };
}

/** Decodes the entities in a text. */
const decodedEntity = text => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, decodeEntity);

/** The text of TOPdesk's HTML, with a line for each block. */
export function plainText(html = "") {
  const [start, ...pieces] = html.split("<");
  let text = start;
  for (const piece of pieces) {
    const end = piece.indexOf(">");
    // A "<" that opens no tag is text.
    if (end < 0 || !/^[a-z/!]/i.test(piece)) text += "<" + piece;
    else text += (blockTag.test(piece) ? "\n" : "") + piece.slice(end + 1);
  }
  return decodedEntity(text)
    .split("\n").map(line => line.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}

/** Splits a knowledge item's description and content into pieces of at most `maxPartLength`, at least one. */
export function textParts({ description, content }) {
  let rest = [plainText(description), plainText(content)].filter(Boolean).join("\n");
  const parts = [];
  while (rest.length > maxPartLength) {
    // Prefer the end of a line, then of a sentence, then of a word, as long as the piece stays at least half full.
    const cut = ["\n", ". ", " "].map(end => rest.lastIndexOf(end, maxPartLength - 1) + 1)
      .find(index => index > maxPartLength / 2) ?? maxPartLength;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return [...parts, rest];
}

/** What to embed for each part: the title in front of every one, and the keywords in the first. */
export const embeddingTexts = ({ title = "", keywords = "" }, parts) => parts.map((part, index) =>
  [title, index === 0 && keywords.slice(0, maxKeywordLength), part].filter(Boolean).join("\n"));

/** Lower case without diacritics. */
const fold = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * The distinct words of a text. Something like `ERR-1234` counts as its pieces and as `err1234`, so it's
 * found however it's written.
 */
export function words(text) {
  const found = fold(text).match(/[\p{L}\p{N}]+(?:[-_./:][\p{L}\p{N}]+)*/gu) ?? [];
  return [...new Set(found.flatMap(word => {
    const pieces = word.split(/[-_./:]/);
    return pieces.length > 1 ? [...pieces, pieces.join("")] : pieces;
  }))];
}

/** What a word of the query counts for, by where an item has it. In part is `reset` in `wachtwoordreset`. */
export const wordWeights = { title: 3, titleInPart: 1.5, body: 1 };
const minPartLength = 4;
const minStemLength = 5;

/** Whether a word of a title has the query's `word` in it, or is what that starts with, as in `resetten` and `reset`. */
export const matchesInPart = (word, term) => word !== term && (word.length >= minPartLength && term.includes(word) ||
  term.length >= minStemLength && word.startsWith(term));

/** What a place in a list counts for when lists are combined, by reciprocal rank fusion with its usual constant. */
export const rankScore = rank => 1 / (61 + rank);

/**
 * Scores items by the words of the query that they have. `found` has a map per word, from an item to the
 * word's weight in it, and `total` is the number of items. A rare word counts for more, and an item needs at
 * least one word that few others have, or the rarest one of the query.
 */
export function scoreByWords(found, total) {
  const byRarity = found.filter(({ size }) => size).sort((a, b) => a.size - b.size);
  const rare = Math.max(5, total / 20, byRarity[0]?.size ?? 0);
  const scores = new Map();
  for (const weights of byRarity) {
    const rarity = Math.log(1 + total / weights.size);
    for (const [item, weight] of weights) {
      if (weights.size <= rare || scores.has(item)) scores.set(item, (scores.get(item) ?? 0) + weight * rarity);
    }
  }
  return scores;
}

/** A short passage around the words that match `query`, or else the start of the part that `closest` numbers. */
export function excerpt(parts, query, closest = 0) {
  const wanted = words(query).filter(word => word.length > 2).sort((a, b) => b.length - a.length);
  const matches = parts.map(part => wanted.filter(word => fold(part).includes(word)));
  // Longer words say more, so the part with the most matching letters wins.
  const scores = matches.map(found => found.join("").length);
  const best = Math.max(...scores);
  const index = scores[closest] === best ? closest : scores.indexOf(best);
  const text = parts[index].replaceAll("\n", " ");
  const [longest] = matches[index];
  const at = longest ? fold(text).indexOf(longest) : 0;
  const start = at > excerptLead ? Math.min(text.indexOf(" ", at - excerptLead) + 1, at) : 0;
  const cut = text.length > start + excerptLength;
  const passage = text.slice(start, start + excerptLength);
  return (start ? "…" : "") + (cut ? passage.slice(0, passage.lastIndexOf(" ") + 1 || undefined).trim() + "…" : passage);
}
