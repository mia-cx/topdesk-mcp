export const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
/**
 * Returns a function that finds where `source` matches a text and `valid` accepts it, as `[start, end]`. IDs never
 * count, also those in links. Like all finders it gives them one by one, because a large text can have very many.
 */
function finder(source, flags = "", valid = () => true) {
  const pattern = new RegExp(uuid + "|(?<found>" + source + ")", "g" + flags);
  return function* (text) {
    for (const { index, groups: { found } } of text.matchAll(pattern)) if (found && valid(found)) yield [index, index + found.length];
  };
}

/** A Dutch citizen service number has a check digit, which keeps most other numbers of nine digits out. */
function isBsn(text) {
  const digits = text.replace(/\D/g, "");
  const sum = [...digits].reduce((sum, digit, index) => sum + digit * (index === 8 ? -1 : 9 - index), 0);
  return Number(digits) > 0 && sum % 11 === 0;
}

function isIban(text) {
  const plain = text.replaceAll(" ", "");
  const digits = [...plain.slice(4) + plain.slice(0, 4)].map(character => parseInt(character, 36)).join("");
  return BigInt(digits) % 97n === 1n;
}

/** Words after an IBAN can look like a part of it, so this tries ever shorter ones. */
function* ibans(text) {
  for (const { index, 0: match } of text.matchAll(/(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}/g)) {
    for (let end = match.length; end >= 15; end--) {
      if (match[end - 1] === " " || /^[A-Z0-9]/.test(match.slice(end)) || !isIban(match.slice(0, end))) continue;
      yield [index, index + end];
      break;
    }
  }
}

const day = "(?:0?[1-9]|[12]\\d|3[01])";
const month = "(?:0?[1-9]|1[0-2])";
const monthName = "(?:jan(?:uar[iy])?|feb(?:ruar[iy])?|maart|march|mrt|mar|apr(?:il)?|mei|may|jun[ie]?|jul[iy]?|aug(?:ust(?:us)?)?|" +
  "sep(?:t(?:ember)?)?|o[ck]t(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?";
const dates = [
  "(?<!\\d)(?:19|20)\\d{2}(?<mark>[-/.])" + month + "\\k<mark>" + day + "(?!\\d)",
  // With dots only a full year, because 10.0.12 is more often a version or an address.
  "(?<![\\d.])" + day + "(?:(?<mark>[-/])" + month + "\\k<mark>(?:\\d{4}|\\d{2})|\\." + month + "\\.\\d{4})(?!\\d)",
  "(?<!\\d)" + day + "(?:e|st|nd|rd|th)?[ -](?:of )?" + monthName + "(?:,?[ -]\\d{4}(?!\\d))?",
  "\\b" + monthName + " " + day + "(?:st|nd|rd|th)?\\b(?:,? \\d{4}(?!\\d))?"
].map(source => finder(source, "i"));

const atDomain = /@[\p{L}\p{M}\p{N}-]+(?:\.[\p{L}\p{M}\p{N}-]+)+/gu;
const beforeAt = /^[\p{L}\p{M}\p{N}.!#$%&'*+/=?^_`{|}~-]$/u;
const maxQuoted = 64;
// Anything can be between quotes, also an @ or a quote with a backslash.
const quotedName = new RegExp('"(?:[^"\\\\\\n]|\\\\.){1,' + maxQuoted + '}"$');
/** The last character before `end`, which can be two units long. */
const lastCharacter = (text, end) => /[\udc00-\udfff]/.test(text[end - 1]) ? text.slice(Math.max(0, end - 2), end) : text[end - 1];

/**
 * Finds e-mail addresses, or only the name in them with `keepDomain`. It goes back from each @ over everything a
 * name may have in it, also when that takes the start of a link along. Addresses can follow each other directly.
 */
const addresses = keepDomain => function* (text) {
  let previous = { at: -1, end: 0 };
  for (const { index: at, 0: found } of text.matchAll(atDomain)) {
    const from = (limit, part = beforeAt) => {
      let start = at;
      for (let character; start > limit && part.test(character = lastCharacter(text, start));) start -= character.length;
      return start;
    };
    const quoted = quotedName.exec(text.slice(Math.max(0, at - 2 * maxQuoted - 2), at));
    let start = quoted ? at - quoted[0].length : from(previous.end);
    // What looked like the end of the previous domain is this name.
    if (start === at) start = from(previous.at + 1);
    // Something else is right in front of the @, such as a symbol, so then it's everything since the last space.
    if (start === at) start = from(previous.end, /[^\s<>]/);
    const end = at + found.length;
    if (start < at) yield [start, keepDomain ? at : end];
    previous = { at, end };
  }
};

// TOPdesk also writes IDs without dashes.
const cardPattern = new RegExp(uuid + "|(?<![\\da-f])[\\da-f]{32}(?![\\da-f])|(?<card>" + /(?<!\d)(?:\d{4}(?<four>[ -]?)\d{4}\k<four>\d{4}\k<four>\d{4}(?:\k<four>\d{3})?|3\d{3}(?<six>[ -]?)\d{6}\k<six>\d{4,5}|4\d{12})(?!\d)/.source + ")", "gi");
/** Finds card numbers, but not in IDs. Three digits after one can be a part of it, or its security code. */
function* cards(text) {
  let from = 0;
  for (let found; cardPattern.lastIndex = from, found = cardPattern.exec(text);) {
    const { index, 0: { length }, groups: { card } } = found;
    // Another number in front of the card can look like its first digits, so the next one can start inside this one.
    from = index + (card ? 1 : length);
    if (!card) continue;
    const number = [card, card.replace(/[ -]\d{3}$/, "")].find(isCard);
    if (number) yield [index, index + number.length];
  }
}

/** A Luhn check digit, and a start that says which kind of card it is, because other long numbers have one too. */
function isCard(text) {
  const digits = text.replace(/\D/g, "");
  const sum = [...digits].reverse().reduce((sum, digit, index) => sum + (index % 2 ? [0, 2, 4, 6, 8, 1, 3, 5, 7, 9][digit] : Number(digit)), 0);
  return sum % 10 === 0 && /^(?:4(?:\d{12}|\d{15}|\d{18})|(?:5[0-8]|6\d|2[2-7]|35)\d{14}|3[47]\d{13}|3[068]\d{12})$/.test(digits);
}

// With a colon after it, it's a time.
const houseNumber = "\\d{1,5}(?:[ -]?[a-zA-Z](?![\\p{L}\\p{N}])|-\\d{1,4})?(?![\\p{L}\\p{N}]|[:.]\\d)";
// 1024 MB looks like one, so that needs a house number. In lower case every postcode does, and 1024mb never is one.
const postcode = "[1-9]\\d{3} ?(?!S[ADS])[A-Z]{2}(?![\\p{L}\\p{N}])";
const lowerPostcode = "[1-9]\\d{3}(?!s[ads]|[kmgt]b|hz|kw|pk)[a-z]{2}";
const addressPattern = "(?<![\\p{L}\\p{N}])(?:(?:" + houseNumber + ",?\\s{1,3})?" + postcode + "(?: " + houseNumber + ")?|" + lowerPostcode + " " + houseNumber + "|" + houseNumber + ",?\\s{1,3}" + lowerPostcode + "(?![\\p{L}\\p{N}]))";
const isAddress = text => !/^\d{4} ?(?:[KMGT]B|HZ|KW|PK)$/.test(text);

// What people write in front of a password, in the languages of TOPdesk's customers. These can also end a longer word.
const passwordWords = [
  "wachtwoord(?:en)?", "wagwoord", "wachtwurd", "paswoord", "wachtzin", "toegangs(?:code|sleutel)", "pincode", "inlogcode", "beveiligingscode", "verificatiecode",
  "herstel(?:code|sleutel)", "(?:api|geheime)[ _-]?sleutel", "passwords?", "passwd", "passcode", "pass[ -]?phrase", "api[ _-]?(?:key|token|secret)",
  "(?:client|app|shared)[ _-]?secret", "(?:access|secret|private|recovery|security)[ _-]?key", "(?:access|security|verification|recovery|login|unlock)[ _-]?code",
  "(?:access|auth|bearer|refresh)[ _-]?token", "passwort", "passw(?:\u00f6|oe)rter", "kennwort", "kennw(?:\u00f6|oe)rter", "zugangscode", "sicherheitscode",
  "mots? de passe", "code d['\u2019]acc\u00e8s", "contrase(?:\u00f1|n)as?", "parola d['\u2019]ordine", "palavra[ -]passe", "adgangskode", "kodeord", "passord", "l\u00f6senord", "salasana",
  "jelsz\u00f3", "lozinka", "slapta\u017eodis", "parool", "kata sandi", "m\u1eadt kh\u1ea9u", "\u03ba\u03c9\u03b4\u03b9\u03ba\u03cc\u03c2", "\u043f\u0430\u0440\u043e\u043b\u044c", "\u043f\u0430\u0440\u043e\u043b\u0430",
  "\u0643\u0644\u0645\u0629 (?:\u0627\u0644\u0645\u0631\u0648\u0631|\u0627\u0644\u0633\u0631)", "\u05e1\u05d9\u05e1\u05de\u05d4", "\u5bc6\u7801", "\u5bc6\u78bc", "\u30d1\u30b9\u30ef\u30fc\u30c9", "\ube44\ubc00\ubc88\ud638"
];
const shortPasswordWords = [
  "ww", "wachtw", "wwoord", "pw", "pwd", "psw", "pswd", "pass", "pin", "mdp", "clave", "senha", "has\u0142o", "heslo", "geslo", "parol[aei\u0103]", "[s\u015f]ifre", "kennw", "psk", "otp", "token", "secret"
];
const passwordWord = new RegExp("(?:" + passwordWords.join("|") + "|(?<![\\p{L}\\p{N}])(?:" + shortPasswordWords.join("|") + "))\\d?(?![\\p{L}\\p{N}])", "giu");
// Between the word and a colon, such as "for Outlook", "(temporary)" and "/user name".
const about = "(?:\\s?[/&+]\\s?[^\\s:=]{1,30}| ?\\([^()\\n]{1,40}\\)| (?:voor|van|for|of|f\u00fcr|von|pour|de|para|di|per|op|bij|on)(?: [^\\s:=.!?]{1,30}){1,3})?";
// A tag ends it, but only a whole one, because a password can have a < in it. It can have quotes in it too.
const unspaced = "(?:[^\\s<]|<(?![a-z/!][^<>]*>))";
const secretValue = "(?<value>(?:\\\\\"[^\"\\n]{1,100}\"|\"(?:[^\"\\\\\\n]|\\\\.){1,100}\"|\"[^\"\\n]{1,100}\")(?:[^\\s<>,;:&(){}\\[\\]]" + unspaced + "*)?|'[^'\\n]{1,100}'(?:(?=[,;:)}\\]]+(?:['\"\\s]|$))|" + unspaced + "*)|" + unspaced + "+)";
const named = new RegExp("(?:[\"'*_\\\\]{0,3}" + about + "[ \\u00a0]{0,3}(?:[:=\\uff1a]|->|=>)[>*_]{0,2}\\s{0,3}|>(?=\\S))" + secretValue, "iuy");
const changed = "(?:gezet|gewijzigd|veranderd|aangepast|ingesteld|gereset|reset|changed|set|ge\u00e4ndert)";
const loose = new RegExp("\\s{1,3}(?<says>(?:(?:(?:is|was) (?:nu |now )?)?" + changed + "|is|was|wordt|luidt|ist|lautet|est|es|\u00e8)\\s(?:(?:nu|now|op|naar|in|to|auf)\\s)?)?" + secretValue, "iuy");

/**
 * Whether something after "password" without a colon is one. "The password is expired" doesn't have one. A
 * word with only letters needs a capital, and "is" or "changed to" in front of it. Otherwise it's a name, as in
 * "password Outlook", or a place, as in "the password is in KeePass".
 */
function looksSecret({ value: text, says = "" }) {
  const core = text.replace(/^["'(\[]+|["')\].,;:!?]+$/g, "");
  if (core.length < 4 || /^https?:\/\/|^[\w.+-]+@[\w-]+\.\w/i.test(core)) return false;
  // In Dutch a password is changed "in" a new one.
  if (/(?<!gewijzigd|veranderd|aangepast)\s+in\s+$/i.test(says)) return false;
  const place = /^(?:is|was|ist|wordt)\s+(?:nu |now )?(?:op|auf)\s+$/i.test(says);
  if (says && !place && /\p{Lu}/u.test(core)) return true;
  return !/^[\p{L}'\u2019/.-]+$/u.test(core) && !/^\d+([-/:.]\d+)+$/.test(core);
}

/** Finds what follows a word for password. */
function* passwords(text) {
  for (const { index, 0: word } of text.matchAll(passwordWord)) {
    for (const pattern of [named, loose]) {
      pattern.lastIndex = index + word.length;
      const match = pattern.exec(text);
      if (!match || (pattern === loose && !looksSecret(match.groups))) continue;
      const end = pattern.lastIndex;
      yield [end - match.groups.value.length, end];
      break;
    }
  }
}

/** The number of characters from which something without spaces can be a code. */
export const codeLengths = { default: 24, min: 12, max: 100 };
// The longest words that people use in tickets have about 40 letters, and those are German.
const longestWord = 40;
const hasUuid = new RegExp(uuid, "i");

/**
 * Whether a text without spaces is a code instead of a word, path or file name: letters, digits and capitals keep
 * changing. Something with only digits is a number of a person or thing.
 */
function isCode(text, length) {
  const count = text.match(/[a-z\d]/gi)?.length ?? 0;
  if (text.length < length || count < text.length * 2 / 3 || hasUuid.test(text)) return false;
  if (/^[a-z]+$/i.test(text)) return count > longestWord;
  const changes = text.match(/\d(?=[a-z])|[a-z](?=\d)/gi)?.length ?? 0;
  const capitals = text.match(/[a-z](?=[A-Z])/g)?.length ?? 0;
  return changes > 0 && changes + capitals >= Math.max(3, count / 6);
}

// Keys that say what they are, of any length.
const knownKeys = "(?<![\\w-])(?:sk-|[srp]k_(?:live|test)_|gh[opsur]_|github_pat_|glpat-|xox[abeprs]-|A[KS]IA(?=[A-Z\\d]{16})|AIza|GOCSPX-|npm_|hf_|shp(?:at|ss)_|dop_v1_|SG\\.|eyJ(?=[\\w-]+\\.))[\\w.-]{10,}";
// Many others have a prefix with an underscore, such as whsec_.
const prefixed = "(?<![\\w-])[a-zA-Z]{2,10}_(?:[a-zA-Z]{2,10}_){0,2}[a-zA-Z\\d]{16,}(?![\\w-])";
const minPrefixed = 16;
const privateKeys = "-----BEGIN [A-Z ]*PRIVATE KEY-----[^]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)";

/** Finds keys and other long codes. In a link it looks at each part, so that the rest of the link stays. */
const codes = length => {
  const known = finder(knownKeys + "|" + privateKeys);
  const withPrefix = finder(prefixed, "", text => isCode(text.slice(text.lastIndexOf("_") + 1), minPrefixed));
  // The unid in a link to TOPdesk is the ID of a record.
  const part = finder("(?<![\\w~-])(?<!unid=)[\\w~-]{" + length + ",}={0,2}", "", text => isCode(text, length));
  const whole = finder("(?<![\\w~+/.:-])(?<!unid=)[\\w~+/.-]{" + length + ",}={0,2}", "", text => isCode(text, length));
  return function* (text) { for (const find of [known, withPrefix, part, whole]) yield* find(text); };
};

/** The text without accents, and with the same length. */
const withoutAccents = text => /[^\x00-\x7f]/.test(text) ? text.replace(/[^\x00-\x7f]/gu, character => {
  if (character === "\u2019") return "'";
  const base = character.normalize("NFD").replace(/\p{M}/gu, "");
  return base.length === character.length ? base : character;
}) : text;
const escaped = text => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
/** A word as a part of a pattern, where an accent can also be a character of its own. */
const wordPattern = word => withoutAccents(word.normalize("NFC")).trim().split(/\s+/)
  .map(part => escaped(part).replace(/\p{L}/gu, "$&\\p{M}*")).join("\\s+");
const oneOf = patterns => "(?:" + [...new Set(patterns)].sort((a, b) => b.length - a.length).join("|") + ")";
const [wordStart, wordEnd] = ["(?<![\\p{L}\\p{N}])", "(?![\\p{L}\\p{N}\\p{M}])"];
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

const between = "(?:[\\s,._-]+(?:van|von|de|den|der|het|'t|ten|ter|te|la|le|du|di|el|al|bin|\\p{L}\\.))*[\\s,._-]+";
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

/**
 * The kinds of text that can be hidden without writing a pattern. `find` gives where they are in a text. A kind
 * with `lengths` has `finder` instead, which takes the length an admin chose.
 */
export const textKinds = {
  bsn: { label: "BSNs", find: finder("(?<!\\d)(?:\\d{9}|\\d{4}[. \\u00a0-]\\d{2}[. \\u00a0-]\\d{3}|\\d{3}[. \\u00a0-]\\d{3}[. \\u00a0-]\\d{3})(?!\\d)", "i", isBsn) },
  date: { label: "Dates", *find(text) { for (const find of dates) yield* find(text); } },
  email: { label: "E-mail addresses", find: addresses(false) },
  // The domain says which customer an unknown sender belongs to.
  emailName: { label: "E-mail addresses, except the domain", find: addresses(true), insteadOf: "email", option: "Show the domain" },
  phone: {
    label: "Phone numbers",
    find: finder("(?<![\\d+])(?:" + [
      "(?:\\+|00)31[ -]?(?:\\(0\\)[ -]?)?[1-9](?:[ -]?\\d){8}", "(?:\\+|00)[1-9]\\d{0,2}[ -]?(?:\\(0\\)[ -]?)?\\d(?:[ -]?\\d){6,11}",
      "0[1-9]\\d{8}", "06(?<mark>[ .-])\\d{2}(?:\\k<mark>\\d{2}){3}",
      // An area code has two to four digits and the number has the rest of the ten.
      ...[["06", 8], ["0[1-9]\\d", 7], ["0[1-9]\\d{2}", 6]].map(([area, rest]) =>
        "(?:\\(" + area + "\\) ?|" + area + "(?: ?[-/] ?| ))\\d(?: ?\\d){" + (rest - 1) + "}")
    ].join("|") + ")(?!\\d)")
  },
  iban: { label: "IBANs", find: ibans },
  card: {
    label: "Payment card numbers",
    find: cards
  },
  address: { label: "Dutch postcodes and house numbers", find: finder(addressPattern, "u", isAddress) },
  password: { label: "Passwords and PINs", find: passwords },
  code: { label: "Keys and other long codes", finder: codes, lengths: codeLengths }
};

/**
 * The kinds of text an admin can choose, each `{ kind, label }`. One can be an `option` of another, `insteadOf`
 * which it's then used, or have `lengths` to choose from.
 */
export const redactionTexts = Object.entries(textKinds).map(([kind, { label, insteadOf, option, lengths }]) =>
  ({ kind, label, ...(insteadOf && { insteadOf, option }), ...(lengths && { lengths }) }));
