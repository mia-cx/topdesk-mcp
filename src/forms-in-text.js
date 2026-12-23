import { oneOf, wordPattern } from "./words-in-text.js";

/**
 * Finds personal details by what's around them: the question of a form, a title, or the closing of an e-mail.
 * TOPdesk puts the answers to a self-service form in the text of a ticket, each under its question or behind it.
 * All of these look at lines, so they need a text in which those are where people see them.
 */

/** HTML that has lines of its own, so where those are is only clear in how it reads. */
export const hasLines = /<\/?(?:br|p|div|li|td|tr|table|h[1-6])\b[^<>]*>/i;

const nameWord = "(?:\\p{Lu}|[dDlLO]['\u2019]\\p{Lu})[\\p{L}\\p{M}'\u2019]+(?:-\\p{Lu}?[\\p{L}\\p{M}'\u2019]+){0,2}";
const particle = "(?i:van|von|de|den|der|het|'t|ten|ter|te|la|le|du|di|da|dos|el|al|bin|ben)";
const initials = "(?:\\p{Lu}[\\p{Ll}]?\\.[ -]?)";
const surname = "(?:" + particle + " ){0,3}" + nameWord;
const fullName = "(?:" + initials + "{1,5} ?)?(?:" + nameWord + " ){0,3}" + surname;

/** Questions for a name, and those of which one word is already a name. */
const nameQuestions = [
  "voor-? ?(?:en|&|/) ?(?:achter|familie)naam", "(?:volledige|officiele) naam", "naam(?: en voorletters)?", "naam (?:van )?(?:de |het |je |uw |jouw )?(?:nieuwe )?(?:medewerkers?|collega|aanvrager|melder|aanmelder|gebruiker|leidinggevende|manager|contactpersoon|client|patient|bewoner|leerling|student|ouder|partner|persoon|kind|bezoeker)",
  "(?:medewerkers?|collega|leidinggevende|manager|contactpersoon|client|patient|bewoner|aanvrager|bezoeker)(?:naam| naam)?", "full name", "name", "your name", "(?:first|given) (?:and|&) (?:last|family) name", "(?:employee|user|manager|contact|client|patient|visitor|requester)(?:'s)? name", "name of (?:the )?(?:new )?(?:employee|user|manager|colleague|client|patient|visitor)",
  "vor-? ?und (?:nach|zu)name", "name,? vorname", "nom (?:et|&) prenom", "prenom (?:et|&) nom", "nombre (?:y|completo)(?: apellidos?)?", "nome (?:e cognome|completo)", "imie i nazwisko"
];
const partQuestions = [
  "(?:officiele )?voornamen", "(?:officiele )?voornaam", "roepnaam", "achternaam", "geboortenaam", "meisjesnaam", "familienaam", "first name", "given names?", "middle name", "last name", "family name", "surname", "maiden name",
  "vorname", "nachname", "familienname", "geburtsname", "prenom", "nom de famille", "apellidos?", "cognome", "sobrenome", "apelido", "nazwisko"
];
const initialQuestions = ["voorletters?", "voorletter\\(s\\)", "initialen", "initials?", "initialen und name"];
const birthQuestions = [
  "geb(?:oorte)?\\.? ?-?dat(?:um|\\.)?", "geboren(?: op)?", "geboorteplaats", "geboorteland", "date of birth", "birth ?dates?", "dob", "place of birth", "geburtsdatum", "geburtsort", "date de naissance", "lieu de naissance",
  "fecha de nacimiento", "lugar de nacimiento", "data di nascita", "luogo di nascita", "data de nascimento", "data urodzenia", "fodselsdato", "fodselsdag", "fodelsedatum"
];
const employeeWords = [
  "pers(?:oneels|\\.)? ?-?(?:nummer|nr|no)", "medewerkers?[ -]?(?:nummer|nr|id|code)", "werknemers?[ -]?(?:nummer|nr)", "stamnummer", "employee[ -]?(?:number|no|nr|id)", "staff[ -]?(?:number|no|nr|id)", "personnel[ -]?(?:number|no|nr)",
  "personal[ -]?(?:nummer|nr)", "mitarbeiter[ -]?(?:nummer|nr)", "numero d[' ]employe", "matricule", "numero de empleado", "matricola", "numer pracownika"
];

const known = [...nameQuestions, ...partQuestions, ...initialQuestions, ...birthQuestions, ...employeeWords];
const maxAnswer = 120;
const flat = text => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/\u2019/g, "'");
/** The text without accents, where each character still has its place. */
const folded = text => /[^\x00-\x7f]/.test(text) ? text.replace(/[^\x00-\x7f]/gu, character => {
  const plain = flat(character);
  return plain.length === character.length ? plain : character;
}) : text;

/**
 * Finds the answers to these questions, each `[start, end, answer]`: behind the question on the same line, or on
 * the next line that has something. HTML can have several empty lines in between. An empty answer has the next
 * question there, so that's no answer.
 */
function answers(questions, accepts = () => true, most = maxAnswer) {
  const question = "^[ \\t>*\u2022\u00b7\\d.)\"'-]{0,8}(?:" + questions.join("|") + ")(?: ?\\([^()\\n]{0,60}\\))?[ *?\"']{0,4}";
  const pattern = new RegExp(question + "(?:[:=\\t][ \\t]*(?<same>[^\\s][^\\n]*)|[: ]{0,3}\\r?\\n(?:[ \\t]*\\r?\\n){0,8}[ \\t]*(?<next>[^\\s][^\\n]*))", "gimu");
  const another = new RegExp("^(?:" + [...known, ...questions].join("|") + ")(?: ?\\([^()]*\\))?[ *]*[:?]?$", "iu");
  return function* (text) {
    const plain = folded(text);
    pattern.lastIndex = 0;
    for (let match; (match = pattern.exec(plain));) {
      const { index, 0: { length }, groups: { same, next } } = match;
      const after = pattern.lastIndex;
      const answer = (same ?? next).trimEnd();
      const start = index + length - (same ?? next).length;
      const original = text.slice(start, start + answer.length);
      // The next question has an answer of its own.
      const isQuestion = next && another.test(answer);
      if (answer.length <= most && !isQuestion && accepts(original)) yield [start, start + answer.length, original];
      // Others can use the pattern before this goes on.
      pattern.lastIndex = next ? plain.lastIndexOf("\n", start) + 1 : after;
    }
  };
}

// A few words without digits. People often leave out the capitals in a form.
const likeName = text => /^[\p{L}\p{M}'\u2019., -]{2,60}$/u.test(text) && text.split(" ").length <= 7;
const nameAnswers = answers(nameQuestions, likeName);
const partAnswers = answers(partQuestions, likeName);
const initialAnswers = answers(initialQuestions, text => /^(?:\p{L}{1,2}[. ]*){1,8}$/u.test(text));

// Two initials can also be the form of a company, or a country.
const notInitials = /^(?:B\.V|N\.V|C\.V|V\.O\.F|U\.S|U\.K|V\.S|E\.U|P\.O|N\.B|P\.S|T\.A\.V|I\.V\.M|A\.U\.B|Z\.O\.Z|D\.D|A\.D|B\.C|S\.A|S\.R\.L|L\.P)\b/;
const titles = "(?:dhr|mevr|mw|de heer|mevrouw|meneer|mr|mrs|ms|miss|dr|drs|ir|ing|prof|herrn?|frau|madame|monsieur|mme|mlle|sra?|se\u00f1ora?|sig(?:ra)?|dott(?:oressa)?|pan[ie]?)";
const introductions = "(?:mijn naam is|ik heet|my name is|mein name ist|je m['\u2019]appelle|me llamo|mi chiamo|namens|t\\.a\\.v\\.|attn\\.?)";
const [start, end] = ["(?<![\\p{L}\\p{N}.])", "(?![\\p{L}\\p{N}])"];
const written = [
  // M.M. Mann. With one initial it needs something in front of it, because "A. Laptop" at the start of a line is a list.
  start + "(?<name>" + initials + "{2,6}(?: ?\\([\\p{Lu}][\\p{L}]+\\) )?" + surname + ")" + end, "(?<=[\\p{L},;:(] ?|^.{0,3}\\p{L} )(?<![\\p{L}\\p{N}.])(?<name>" + initials + surname + ")" + end,
  start + "(?<name>" + initials + "(?:" + particle + " ){1,3}" + nameWord + ")" + end,
  start + "(?<name>\\p{Lu}[\\p{L}'\u2019-]{1,40}, ?" + initials + "{1,6}(?: ?" + particle + "){0,3})(?![\\p{L}\\p{N}])",
  start + "(?i:" + titles + ")\\.? {1,2}(?:(?i:" + titles + ")\\.? ){0,3}(?<name>" + fullName + ")" + end, start + "(?i:" + introductions + ") {1,2}:? ?(?<name>" + fullName + ")" + end,
  // TOPdesk puts this above each message: 22-12-2026 10:30 Mann, M.M.:
  "(?<!\\d)\\d{1,2}-\\d{1,2}-\\d{4},? \\d{1,2}:\\d{2}(?::\\d{2})? (?<name>\\p{L}[^:\\n<>\\d]{1,80})(?=:)"
].map(pattern => new RegExp(pattern, "gmu"));

/** Finds names in forms, behind a title or initials, and above the messages in a ticket. */
export function* names(text) {
  for (const find of [nameAnswers, partAnswers, initialAnswers]) yield* find(text);
  for (const pattern of written) {
    for (const { index, 0: match, groups: { name } } of text.matchAll(pattern)) {
      if (!notInitials.test(name)) yield [index + match.lastIndexOf(name), index + match.lastIndexOf(name) + name.length];
    }
  }
}

/** The names in the forms of a text, to find them elsewhere. One word can be the next question, unless only a part of a name was asked. */
export function* namesInForms(text) {
  for (const [, , name] of nameAnswers(text)) if (/\S[ ,]+\S/.test(name)) yield name;
  for (const [, , name] of partAnswers(text)) yield name;
}

const inLine = (words, value) => new RegExp("(?<![\\p{L}\\p{N}])(?:" + words.join("|") + ")(?![\\p{L}\\p{N}])\\.?[ \\t\"']{0,3}(?:[:=#]|is|was|op|on|am)?[ \\t\"']{0,3}(?<value>" + value + ")", "giu");
function* after(pattern, text) {
  for (const { index, 0: { length }, groups: { value } } of folded(text).matchAll(pattern)) yield [index + length - value.length, index + length];
}

const birthAnswers = answers(birthQuestions, text => /\d|^\p{L}/u.test(text), 60);
const birthDate = inLine([...birthQuestions, "geb\\.?", "born", "nee?", "geboren te [\\p{L} -]{2,30}?"], "\\d{1,4}(?:[-/. ]{1,2}|(?:e|st|nd|rd|th)? )(?:\\d{1,2}|[\\p{L}]{3,12}\\.?)[-/., ]{1,2}\\d{1,4}(?!\\d)|\\p{L}{3,12} \\d{1,2}(?:st|nd|rd|th)?,? \\d{4}(?!\\d)");
/** Finds dates and places of birth, but no other dates. */
export const births = () => function* (text) {
  yield* birthAnswers(text);
  yield* after(birthDate, text);
};

const employeeAnswers = answers(employeeWords, text => /\d{2}/.test(text), 30);
const employeeNumber = inLine(employeeWords, "[A-Z]{0,4}[-. ]?\\d[\\d.-]{1,12}\\d(?![\\p{L}\\d])");
// Short for a personnel number, in capitals.
const shortEmployeeNumber = /(?<![\p{L}\p{N}])PN[ .:#]{1,3}(?<value>\d{3,12})(?![\p{L}\d])/gu;
/** Finds the numbers that an organisation gives its people. */
export function* employeeNumbers(text) {
  yield* employeeAnswers(text);
  yield* after(employeeNumber, text);
  yield* after(shortEmployeeNumber, text);
}

const closings = [
  "(?:met |m\\.? ?)?(?:vriendelijke?|vr\\.?|hartelijke?|warme|collegiale|sportieve|zonnige) (?:groet(?:en|jes)?|gr\\.?)", "m\\.?v\\.?g\\.?(?:r\\.?)?", "h(?:oog)?achtend", "groet(?:en|jes)?", "gr(?:tz?|oet)?\\.?", "de groeten",
  "(?:kind|best|warm|warmest|kindest)(?: ?(?:regards|wishes))", "regards", "rgds", "sincerely(?: yours)?", "yours (?:sincerely|faithfully|truly)", "cheers", "mit (?:freundlichen|besten|herzlichen|lieben) gru(?:ss|\u00df)(?:en)?", "(?:freundliche|beste|viele|liebe|herzliche) gru(?:ss|\u00df)e?", "mfg", "lg", "vg",
  "(?:bien )?(?:cordialement|a vous)", "(?:salutations|sinceres salutations)(?: distinguees)?", "cdt", "(?:un )?(?:cordial )?saludos?(?: cordiales)?", "atentamente", "cordiali saluti", "distinti saluti", "(?:com os melhores |melhores )?cumprimentos", "atenciosamente", "med venlig hilsen", "mvh", "med vanliga halsningar", "med vennlig hilsen", "ystavallisin terveisin", "pozdrawiam", "z powazaniem"
];
// These also just say thanks, so then only a name right below them counts.
const thanks = ["(?:alvast |hartelijk |heel erg |bij voorbaat )?(?:be)?dank(?:t| je(?: wel)?| u(?: wel)?)?(?: alvast| bij voorbaat)?", "thanks?(?: you)?(?: (?:so|very) much| in advance)?", "danke(?: im voraus)?", "vielen dank(?: im voraus)?", "merci(?: d'avance)?", "gracias", "grazie", "obrigad[oa]"];
const closing = new RegExp("^[ \\t]*(?:(?:" + closings.join("|") + ")(?![\\p{L}\\p{N}])|--(?= ?$))[ \\t]*[,.!:\\p{Pd}]*[ \\t]*", "iu");
const thanked = new RegExp("^[ \\t]*(?:" + thanks.join("|") + ")[ \\t]*[,.!]*[ \\t]*$", "iu");
// Where another message or something else begins.
const boundary = new RegExp("^[ \\t]*(?:>|[-_=]{5,}|(?:van|from|von|de|verzonden|sent|gesendet|envoye|aan|to|an|onderwerp|subject|betreff|objet|datum|date) ?:|(?:op|on|am|le) .{4,80}(?:schreef|wrote|schrieb|a ecrit)|\\d{1,2}-\\d{1,2}-\\d{4},? \\d{1,2}:\\d{2}|p\\.?s\\.?[ :]|(?:" + known.join("|") + ")(?: ?\\([^()]*\\))?[ *]*[:?]?$)", "iu");
const maxSignatureLines = 25;
const maxSignatureLine = 200;
// What can come behind a closing on the same line: a name, or after a comma anything short. "Cheers for helping" is a sentence.
// One or two words, which people often write without capitals here.
const shortName = "(?!(?:aan|van|voor|uit|for|from|to|at|and|en|die|der|an|aus|pour|de|a|the)\\b)[\\p{L}.'\u2019-]+(?: (?:" + particle + " ){0,3}[\\p{L}.'\u2019-]+)?(?: ?[|,/(].{0,50})?";
const closingName = new RegExp("^(?:" + fullName + "\\b.{0,40}|" + shortName + ")$", "u");
const onlyShortName = new RegExp("^" + shortName + "$", "u");
const onlyInitials = new RegExp("^" + initials + "{1,6}$", "u");
const onlyName = new RegExp("^[ \\t]*" + fullName + "[ \\t]*$", "u");
// These are also a brand, or the start of a sentence, so then only a name counts. A brand can have one behind it too.
const ambiguous = /^\s*(?:lg|vg|cheers)\b/i;
const brand = /^\s*[lv]g\b/i;
const maxClosingRest = 60;

/** Finds signatures: everything below a closing such as "Kind regards", up to the next message. The closing stays. */
export function* signatures(text) {
  const plain = folded(text);
  const lines = [];
  for (let at = 0; at <= plain.length;) {
    const next = plain.indexOf("\n", at);
    const stop = next === -1 ? plain.length : next;
    lines.push([at, stop]);
    at = stop + 1;
  }
  const line = index => plain.slice(...lines[index]).replace(/\r$/, "");
  for (let index = 0; index < lines.length; index++) {
    if (lines[index][1] - lines[index][0] > maxSignatureLine) continue;
    const own = line(index);
    const said = closing.exec(own)?.[0];
    if (said === undefined && !thanked.test(own)) continue;
    const from = lines[index][0] + (said ?? own).length;
    const rest = said === undefined ? "" : text.slice(from, lines[index][1]).trim();
    const comma = /[,.!]\s*$/.test(said ?? "");
    const unclear = said === undefined || ambiguous.test(said);
    if (rest.length > maxClosingRest || (rest && (unclear ? !onlyName.test(rest) || (!comma && (brand.test(said) || /[:\p{Pd}]\s*$/u.test(said))) : !comma && !closingName.test(rest)))) continue;
    let last = index;
    let count = 0;
    // HTML can have several empty lines between two others, so those don't count.
    for (let below = index + 1; below < lines.length && count < maxSignatureLines; below++) {
      const content = line(below);
      if (content.length > maxSignatureLine || boundary.test(content)) break;
      if (!content.trim()) {
        // Below a thank you, an empty line ends the name.
        if (said === undefined && last > index) break;
        continue;
      }
      // Below a comma a name can be without capitals. "Thanks!" can have the next sentence below it.
      const written = text.slice(...lines[below]).trim();
      const isName = onlyName.test(written) || onlyInitials.test(written) || (/,\s*$/.test(own) && !written.endsWith(".") && onlyShortName.test(written));
      if (unclear && !rest && last === index && !isName) break;
      last = below;
      count++;
    }
    const [, stop] = lines[last];
    const begin = from + (/^\s*/.exec(plain.slice(from, stop))[0].length);
    const finish = begin + plain.slice(begin, stop).trimEnd().length;
    if (finish > begin) yield [begin, finish];
    index = last;
  }
}

const lineFinders = new WeakSet();
/** Marks a finder as one that looks at lines, see `needsLines`. */
export function byLine(find) {
  lineFinders.add(find);
  return find;
}
export const needsLines = find => lineFinders.has(find);

/** Finds the answers to an admin's own questions, whatever their capitals and accents. */
export const answerFinder = questions => byLine(answers([oneOf(questions.map(question => wordPattern(question.replace(/[\s:?*]+$/, ""))))], () => true, Infinity));
