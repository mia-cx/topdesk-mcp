import { about, format, isLuhn, mod97 } from "./countries.js";
import { datePatterns } from "./dates-in-text.js";
import { addressPatterns } from "./postal-addresses.js";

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

function isIban(text) {
  const plain = text.replaceAll(" ", "");
  return mod97([...plain.slice(4) + plain.slice(0, 4)].map(character => parseInt(character, 36)).join("")) === 1;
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

const [wordStart, wordEnd] = ["(?<![\\p{L}\\p{N}])", "(?![\\p{L}\\p{N}\\p{M}])"];

/** Finds what a country's formats find, each `[format, check]`, see `about`. */
function formats(list) {
  const byFormat = new Map();
  for (const [text, check = () => true] of list) byFormat.set(text, [...byFormat.get(text) ?? [], check]);
  return Array.from(byFormat, ([text, checks]) => finder("(?<![\\p{L}\\d]|\\d[.,/-])" + format(text) + "(?![\\p{L}\\d]|[.,/-]\\d)", "u", found => checks.some(check => check(found))));
}
const inTurn = finders => function* (text) {
  // Everything that has several finders is about numbers, also in Arabic script.
  if (/\p{Nd}/u.test(text)) for (const find of finders) yield* find(text);
};

/**
 * Finds what follows one of these words, such as the number in "passport no. X1234567", as long as `accepts` does.
 * A number like that needs no check digit or format of its own.
 */
function named(words, value, accepts = () => true) {
  const pattern = new RegExp(wordStart + "(?i:" + words.join("|") + ")(?:[ -]?(?i:nummer|number|num(?:mer)?|nr|no|n[\u00b0\u00ba]))?(?![\\p{L}\\p{N}])\\.?(?: ?\\([^()\\n]{1,30}\\))?[\"'*]{0,2}\\s{0,3}(?:[:=#]|(?i:is|was|ist|est|es))?[\"'*]{0,2}\\s{0,3}(?<value>" + value + ")", "gu");
  return function* (text) {
    for (const { index, 0: { length }, groups: { value } } of text.matchAll(pattern)) {
      if (accepts(value)) yield [index + length - value.length, index + length];
    }
  };
}
const countDigits = text => text.replace(/\D/g, "").length;
// One piece, or groups that belong together.
const numberValue = "(?:[A-Z]{0,4}\\d{6,}[A-Z\\d]{0,6}|[A-Z\\d]{1,12}(?:[ .\u00a0/-]{1,3}[A-Z\\d]{1,12}(?![\\p{Ll}:])){0,7})(?![\\p{L}\\d])";

const personNumberWords = [
  "bsn", "burgerservice", "sofi", "sociaal[ -]?fiscaal", "rijksregister", "onderwijs", "social security", "ssn", "sin", "tfn", "nino", "national insurance", "nhs", "pps", "national id(?:entity)?", "id[ -]?(?:card|kaart)",
  "identiteitskaart", "identiteitsbewijs", "paspoort", "passport", "rijbewijs", "driver'?s? licen[cs]e", "driving licen[cs]e", "steuer-?id", "steueridentifikations", "sozialversicherungs", "svnr", "ahv", "avs", "reisepass", "personalausweis", "ausweis",
  "f\u00fchrerschein", "num\u00e9ro de s\u00e9curit\u00e9 sociale", "s\u00e9curit\u00e9 sociale", "nir", "niss", "insz", "passeport", "carte d['\u2019]identit\u00e9", "permis de conduire", "codice fiscale", "carta d['\u2019]identit\u00e0", "passaporto", "patente", "dni", "nie", "nif",
  "seguridad social", "pasaporte", "c\u00e9dula", "curp", "cpf", "rg", "passaporte", "cart\u00e3o de cidad\u00e3o", "pesel", "dow\u00f3d osobisty", "paszport", "cnp", "oib", "jmbg", "\u0435\u0433\u043d", "\u0441\u043d\u0438\u043b\u0441", "\u043f\u0430\u0441\u043f\u043e\u0440\u0442", "personnummer",
  "f\u00f8dselsnummer", "cpr", "henkil\u00f6tunnus", "hetu", "kennitala", "isikukood", "asmens kodas", "personas kods", "rodn\u00e9 \u010d\u00edslo", "taj", "szem\u00e9lyi igazolv\u00e1ny", "\u00fatlev\u00e9l", "t\\.?c\\.? kimlik", "kimlik", "aadhaar", "pan card", "cnic", "nric", "nik", "ktp", "my number", "\u8eab\u4efd\u8bc1", "\u8eab\u5206\u8b49", "\u30de\u30a4\u30ca\u30f3\u30d0\u30fc", "\uc8fc\ubbfc\ub4f1\ub85d\ubc88\ud638", "\u05ea\u05e2\u05d5\u05d3\u05ea \u05d6\u05d4\u05d5\u05ea", "emirates id", "iqama"
];
const accountWords = [
  "(?:bank)?rekening", "bankrekening", "bank account", "account (?=n)", "acct\\.?", "sort code", "routing", "aba", "bsb", "ifsc", "transit", "iban", "bic", "swift", "konto(?=n)", "bankverbindung", "blz", "bankleitzahl", "compte bancaire", "rib", "cuenta(?: bancaria)?", "clabe", "cbu", "ccc", "conta(?: corrente| banc\u00e1ria)?", "ag\u00eancia",
  "conto corrente", "numer konta", "rachunek", "bankgiro", "plusgiro", "tilinumero", "bankov\u00ed \u00fa\u010det", "sz\u00e1mlasz\u00e1m", "\u0440\u0430\u0441\u0447[\u0435\u0451]\u0442\u043d\u044b\u0439 \u0441\u0447[\u0435\u0451]\u0442", "\u94f6\u884c\u8d26\u53f7", "\u53e3\u5ea7\u756a\u53f7", "\uacc4\uc88c\ubc88\ud638"
];
const cardWords = [
  "kaart", "(?:bank|credit|debit)[ -]?(?:kaart|card)", "card", "pas(?=n)", "kreditkarten", "karten", "num\u00e9ro de (?:la )?carte", "carte (?:bancaire|bleue|de cr\u00e9dit)", "n\u00famero de (?:la )?tarjeta", "tarjeta", "carta di credito", "cart\u00e3o", "numer karty", "\u043d\u043e\u043c\u0435\u0440 \u043a\u0430\u0440\u0442\u044b", "\u5361\u53f7", "\u30ab\u30fc\u30c9\u756a\u53f7", "\uce74\ub4dc\ubc88\ud638"
];
const securityCodeWords = ["cvc2?", "cvv2?", "cid", "csc", "security code", "card code", "pr\u00fcfziffer", "kartenpr\u00fcfnummer", "beveiligingscode", "cryptogramme(?: visuel)?", "c\u00f3digo de seguridad", "c\u00f3digo de seguran\u00e7a", "codice di sicurezza"];
const expiryWords = ["exp(?:iry|ires|\\.)?(?: date)?", "expiration(?: date)?", "valid (?:thru|until|to)", "geldig (?:tot|t/m)", "vervaldatum", "verloopt", "g\u00fcltig bis", "ablaufdatum", "expire (?:le|fin)", "date d['\u2019]expiration", "vencimiento", "caducidad", "validade", "scadenza", "wa\u017cna do"];
const phoneWords = ["tel(?:\\.|efoon|ephone|efon|efono|\u00e9fono|\u00e9phone|efone)?", "phone", "mob(?:\\.|iel|ile|il)?", "gsm", "handy", "cell(?: phone)?", "06", "whatsapp", "fax", "portable", "m\u00f3vil", "celular", "cellulare", "puhelin", "telefonn[\u00ed\u00fd] \u010d\u00edslo", "\u0442\u0435\u043b(?:\\.|\u0435\u0444\u043e\u043d)?", "\u7535\u8bdd", "\u96fb\u8a71", "\uc804\ud654"];

/** Finds the numbers of people: those with the format and check digit of a country, and those that are called that. */
const personNumbers = ({ countries }) => inTurn([
  ...formats(about(countries).flatMap(({ ids }) => ids)), named(personNumberWords, numberValue, value => countDigits(value) >= 4)
]);

/** Finds bank accounts: IBANs of any country, and the numbers that banks in these countries use themselves. */
const bankAccounts = ({ countries }) => inTurn([
  ibans, ...formats(about(countries).flatMap(({ accounts }) => accounts)), named(accountWords, numberValue, value => countDigits(value) >= 4 || /^[A-Z]{4}[A-Z\d]{4,7}$/.test(value))
]);

const international = "(?:\\+|00)31[ -]?(?:\\(0\\)[ -]?)?[1-9](?:[ -]?\\d){8}|(?:\\+|00)[1-9]\\d{0,2}[ -]?(?:\\(0\\)[ -]?)?\\d(?:[ .-]?\\d){6,11}|\\+[1-9]\\d{0,2}[ -]?\\(\\d{1,4}\\)(?:[ .-]?\\d){5,9}";
const startsWithDate = /^\d{1,2}(?:([-/])\d{1,2}\1\d{2,4}|\.\d{1,2}\.\d{4})(?!\d|[-/.]\d)/;
/** Finds phone numbers: with a country code of any country, and as people in these countries dial them. */
function phones({ countries }) {
  const dialled = about(countries).flatMap(({ phone }) => phone ?? []);
  const byStart = new Map();
  for (const { start, least, most } of dialled) {
    const other = byStart.get(start) ?? { least, most };
    if (start) byStart.set(start, { least: Math.min(least, other.least), most: Math.max(most, other.most) });
  }
  const groups = Array.from(byStart, ([start, { least, most }]) => ({
    pattern: new RegExp(uuid + "|(?<![\\p{L}\\d+]|\\d[.,/-])(?<found>\\(?" + start + "\\d{0,12}\\)?(?:[ .\u00a0/-]{1,3}\\d{2,8}){0,5})(?![\\p{L}\\d])", "giu"), least, most
  }));
  return inTurn([
    finder("(?<![\\d+])(?:" + international + ")(?!\\d)"), ...formats(dialled.flatMap(({ formats = [] }) => formats.map(text => [text]))),
    ...groups.map(({ pattern: source, least, most }) => function* (text) {
      const pattern = new RegExp(source);
      for (let from = 0, match; pattern.lastIndex = from, match = pattern.exec(text);) {
        const { index, 0: { length }, groups: { found } } = match;
        // Another number can follow it, also of a phone, so this goes on right behind what it used.
        from = index + (found ? /^\D*\d+/.exec(found)[0].length : length);
        // A date can start with a 0 too.
        for (let number = found; number && !startsWithDate.test(number); number = /^(.*\d)[^\d]+\d+$/.exec(number)?.[1]) {
          const count = countDigits(number);
          if (count < least) break;
          if (count > most) continue;
          from = index + number.length;
          yield [index, from];
          break;
        }
      }
    }),
    named(phoneWords, "\\+?\\(?\\d[\\d \u00a0().-]{4,20}\\d(?!\\d)", value => countDigits(value) >= 6 && !startsWithDate.test(value))
  ]);
}

// Cards that only some countries have, by how their numbers start. The large networks are everywhere.
const localCards = { BE: "6703\\d{13}", BR: "(?:4011|4312|4389|4514|4576|5041|5067|5090|6277|6362|6363|6500|6504|6505|6507|6509|6516|6550|6062|3841)\\d{12}", IN: "(?:60|65|81|82)\\d{14}|508\\d{13}", RU: "220[0-4]\\d{12,15}", TR: "9792\\d{12}", NG: "(?:506[01]|6500)\\d{12,15}", CN: "62\\d{14,17}", KR: "9\\d{15}", DK: "5019\\d{12}" };
const largeNetworks = /^(?:4(?:\d{12}|\d{15}|\d{18})|(?:5[0-8]|6\d|2[2-7]|35)\d{14}|3[47]\d{13}|3[068]\d{12}|62\d{14,17})$/;
// TOPdesk also writes IDs without dashes.
const cardPattern = new RegExp(uuid + "|(?<![\\da-f])[\\da-f]{32}(?![\\da-f])|(?<card>" +
  /(?<!\d)(?:\d{4}(?<four>[ -]?)\d{4}\k<four>\d{4}\k<four>\d{4}(?:\k<four>\d{1,3})?|\d{4}(?<six>[ -]?)\d{6}\k<six>\d{4,5}|\d{13,19})(?!\d)/.source + ")", "gi");

/**
 * Finds card numbers by their check digit and how they start, because other long numbers have a check digit too, and
 * what's said to be a card's number, security code or expiry date. It doesn't look in IDs.
 */
function cards({ countries }) {
  const local = Object.entries(localCards).filter(([code]) => countries.includes(code)).map(([, start]) => start);
  const starts = [largeNetworks, ...(local.length ? [new RegExp("^(?:" + local.join("|") + ")$")] : [])];
  const isCard = text => {
    const digits = text.replace(/\D/g, "");
    return isLuhn(digits) && starts.some(start => start.test(digits));
  };
  function* numbers(text) {
    const pattern = new RegExp(cardPattern);
    for (let from = 0, found; pattern.lastIndex = from, found = pattern.exec(text);) {
      const { index, 0: { length }, groups: { card } } = found;
      // Another number in front of the card can look like its first digits, so the next one can start inside this one.
      from = index + (card ? 1 : length);
      // Three digits after a number can be a part of it, or its security code.
      const number = card && [card, card.replace(/[ -]\d{1,3}$/, "")].find(isCard);
      if (number) yield [index, index + number.length];
    }
  }
  return inTurn([
    numbers, named(cardWords, "\\d[\\d -]{2,22}\\d(?!\\d)", value => countDigits(value) >= 3), named(securityCodeWords, "\\d{3,4}(?!\\d)"),
    named(expiryWords, "(?:0[1-9]|1[0-2]) ?[/-] ?(?:20)?\\d{2}(?![\\d/-])")
  ]);
}

const houseNumber = "\\d{1,5}(?:[ -]?[a-zA-Z](?![\\p{L}\\p{N}])|-\\d{1,4})?(?![\\p{L}\\p{N}]|[:.]\\d)";
// 1024 MB looks like a Dutch postcode, so that needs a house number. In lower case every postcode does, and 1024mb never is one.
const postcode = "[1-9]\\d{3} ?(?!S[ADS])[A-Z]{2}(?![\\p{L}\\p{N}])";
const lowerPostcode = "[1-9]\\d{3}(?!s[ads]|[kmgt]b|hz|kw|pk)[a-z]{2}";
const dutchAddress = "(?<![\\p{L}\\p{N}])(?:(?:" + houseNumber + ",?\\s{1,3})?" + postcode + "(?: " + houseNumber + ")?|" + lowerPostcode + " " + houseNumber + "|" + houseNumber + ",?\\s{1,3}" + lowerPostcode + "(?![\\p{L}\\p{N}]))";
const isDutchAddress = text => !/^\d{4} ?(?:[KMGT]B|HZ|KW|PK)$/.test(text);
/** Finds postal addresses as people write them in these countries. */
const postalAddresses = ({ countries }) => inTurn([
  ...(countries.includes("NL") ? [finder(dutchAddress, "u", isDutchAddress)] : []), ...addressPatterns(countries).map(pattern => finder(pattern, "u"))
]);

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
const purpose = "(?:\\s?[/&+]\\s?[^\\s:=]{1,30}| ?\\([^()\\n]{1,40}\\)| (?:voor|van|for|of|f\u00fcr|von|pour|de|para|di|per|op|bij|on)(?: [^\\s:=.!?]{1,30}){1,3})?";
// A tag ends it, but only a whole one, because a password can have a < in it. It can have quotes in it too.
const unspaced = "(?:[^\\s<]|<(?![a-z/!][^<>]*>))";
const secretValue = "(?<value>(?:\\\\\"[^\"\\n]{1,100}\"|\"(?:[^\"\\\\\\n]|\\\\.){1,100}\"|\"[^\"\\n]{1,100}\")(?:[^\\s<>,;:&(){}\\[\\]]" + unspaced + "*)?|'[^'\\n]{1,100}'(?:(?=[,;:)}\\]]+(?:['\"\\s]|$))|" + unspaced + "*)|" + unspaced + "+)";
const afterColon = new RegExp("(?:[\"'*_\\\\]{0,3}" + purpose + "[ \\u00a0]{0,3}(?:[:=\\uff1a]|->|=>)[>*_]{0,2}\\s{0,3}|>(?=\\S))" + secretValue, "iuy");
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
    for (const pattern of [afterColon, loose]) {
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
const codes = ({ codeLength: length }) => {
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
 * The kinds of text that can be hidden without writing a pattern. `find` gives where they are in a text. Others have
 * a `finder` that makes it for the `countries` and the `codeLength` an admin chose.
 */
export const textKinds = {
  bsn: { label: "Social security and ID numbers", finder: personNumbers, byCountry: true },
  date: { label: "Dates", finder: ({ countries }) => inTurn(datePatterns(countries).map(pattern => finder(pattern, "iu"))), byCountry: true },
  email: { label: "E-mail addresses", find: addresses(false) },
  // The domain says which customer an unknown sender belongs to.
  emailName: { label: "E-mail addresses, except the domain", find: addresses(true), insteadOf: "email", option: "Show the domain" },
  phone: { label: "Phone numbers", finder: phones, byCountry: true },
  iban: { label: "Bank details", finder: bankAccounts, byCountry: true },
  card: { label: "Payment cards", finder: cards, byCountry: true },
  address: { label: "Postal addresses", finder: postalAddresses, byCountry: true },
  password: { label: "Passwords and PINs", find: passwords },
  code: { label: "Keys and other long codes", finder: codes, lengths: codeLengths }
};

const maxFinders = 200;
const finders = new Map();
/** What finds a kind of text. Making it takes a while with many countries, so it's kept for the next request. */
export function finderOf(kind, { countries, codeLength }) {
  const { find, finder } = textKinds[kind];
  if (find) return find;
  const key = [kind, codeLength, ...countries].join(" ");
  if (!finders.has(key)) {
    if (finders.size >= maxFinders) finders.clear();
    finders.set(key, finder({ countries, codeLength }));
  }
  return finders.get(key);
}

/**
 * The kinds of text an admin can choose, each `{ kind, label }`. One can be an `option` of another, `insteadOf`
 * which it's then used, have `lengths` to choose from, or be different `byCountry`.
 */
export const redactionTexts = Object.entries(textKinds).map(([kind, { label, insteadOf, option, lengths, byCountry }]) =>
  ({ kind, label, ...(insteadOf && { insteadOf, option }), ...(lengths && { lengths }), ...(byCountry && { byCountry }) }));
