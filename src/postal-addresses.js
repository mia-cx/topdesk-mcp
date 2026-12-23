import { about, format } from "./countries.js";

/**
 * Finds how people write addresses: a street with its house number, and the postcode. Most postcodes are plain
 * numbers, so those only count behind a street. The town stays, because that says little about a person and agents
 * may need it.
 */

const [start, end] = ["(?<![\\p{L}\\p{N}])", "(?![\\p{L}\\p{N}])"];
const either = words => words.length ? "(?i:" + words.join("|") + ")" : "(?!)";

// Also a word by itself, and the end of these.
const weg = "(?<!onder|unter|over|oor|be|links|rechts)weg";
/**
 * The words for streets per language. `ends` close the word a street is written as, such as Dorpsstraat, and those
 * in `capitalEnds` need a capital in front, because they end other words too. `starts` come before the name and
 * `last` after it, in words of their own. The `loose` ones are ordinary words as well, so those need a postcode.
 */
const streets = {
  nl: {
    ends: ["straat", "laan", "plein", "gracht", "steeg", "singel"], capitalEnds: [weg, "dreef", "kade", "dijk", "hof", "markt", "baan"],
    starts: ["laan", "plein"]
  },
  de: {
    ends: ["stra(?:\u00df|ss)e", "str\\.", "gasse"], capitalEnds: [weg, "(?<!arbeits|park|speicher|steck|stell)platz", "allee", "ufer", "damm", "chaussee", "(?<!vor|sto)ring", "markt", "hof"],
    starts: ["stra(?:\u00df|ss)e"], last: ["stra(?:\u00df|ss)e", "str\\.", "platz", "allee", "damm", "ufer"], 
    // Only with a capital, because in a sentence these are ordinary words.
    loose: ["(?-i:Am|An der|Auf der|Im|In der|Zum|Zur|Unter den|AM|AN DER|AUF DER|IM|IN DER|ZUM|ZUR|UNTER DEN)"]
  },
  lb: { starts: ["rue", "avenue", "boulevard"], ends: ["strooss"] },
  fr: { starts: ["rue", "avenue", "av\\.", "boulevard", "bd\\.?", "chemin", "impasse", "all\u00e9es?", "quai", "faubourg", "chauss\u00e9e", "sentier", "ruelle"], loose: ["route", "place", "cours", "square", "passage", "cit\u00e9", "villa"] },
  it: { starts: ["viale", "piazza", "piazzale", "vicolo", "lungomare", "p\\.za", "v\\.le"], loose: ["via", "corso", "largo", "strada", "contrada", "vico"] },
  es: { starts: ["calle", "c\\/", "avenida", "avda\\.?", "paseo", "carretera", "ctra\\.?", "callej\u00f3n", "calzada", "jir\u00f3n", "jr\\."], loose: ["plaza", "camino", "ronda", "carrera", "cra\\.?", "av\\.", "pasaje"] },
  ca: { starts: ["carrer", "passeig", "avinguda", "pla\u00e7a"] },
  pt: { starts: ["rua", "avenida", "travessa", "alameda", "pra\u00e7a", "estrada", "rodovia", "r\\."], loose: ["largo", "av\\.", "beco", "cal\u00e7ada"] },
  da: { ends: ["gade"], capitalEnds: ["vej", "all\u00e9", "plads", "str\u00e6de", "torv"], last: ["vej", "gade", "all\u00e9", "plads", "boulevard"] },
  nb: { ends: ["gata", "gaten", "veien"], capitalEnds: ["vei", "gate", "plass", "all\u00e9"], last: ["gate", "vei", "plass", "all\u00e9"] },
  sv: { ends: ["gatan", "v\u00e4gen", "gr\u00e4nd"], capitalEnds: ["torget", "stigen", "all\u00e9n", "backen", "plan"], last: ["gata", "v\u00e4g", "torg", "gr\u00e4nd"] },
  fi: { ends: ["katu", "kuja"], capitalEnds: ["tie", "polku", "kaari", "raitti", "aukio", "ranta"], last: ["katu", "tie"] },
  is: { ends: ["str\u00e6ti", "vegur"], capitalEnds: ["gata", "braut", "vogur"] },
  et: { last: ["t\u00e4nav", "tn\\.?", "maantee", "mnt\\.?", "puiestee", "pst\\.?"] },
  lv: { last: ["iela", "bulv\u0101ris", "prospekts", "gatve"] },
  lt: { last: ["gatv\u0117", "g\\.", "prospektas", "pr\\.", "alėja"] },
  pl: { starts: ["ul\\.", "ulica", "al\\.", "aleja", "aleje", "pl\\.", "plac", "os\\.", "osiedle", "rondo"] },
  cs: { starts: ["ul\\.", "ulice", "n\u00e1m\u011bst\u00ed", "n\u00e1m\\.", "t\u0159\u00edda"], last: ["ulice", "n\u00e1m\u011bst\u00ed", "t\u0159\u00edda", "n\u00e1b\u0159e\u017e\u00ed"] },
  sk: { starts: ["ul\\.", "ulica", "n\u00e1mestie", "trieda"], last: ["ulica", "n\u00e1mestie", "trieda", "cesta"] },
  hu: { last: ["utca", "u\\.", "\u00fat", "\u00fatja", "k\u00f6r\u00fat", "t\u00e9r", "k\u00f6z", "s\u00e9t\u00e1ny", "rakpart"] },
  ro: { starts: ["strada", "str\\.", "bulevardul", "bd\\.", "b-dul", "calea", "aleea", "\u0219oseaua", "pia\u021ba", "splaiul"] },
  bg: { starts: ["\u0443\u043b\\.", "\u0443\u043b\u0438\u0446\u0430", "\u0431\u0443\u043b\\.", "\u0431\u0443\u043b\u0435\u0432\u0430\u0440\u0434", "\u043f\u043b\\."] },
  hr: { starts: ["ulica", "ul\\.", "trg", "avenija"], last: ["ulica", "ul\\.", "cesta", "avenija", "trg"] },
  sl: { starts: ["ulica", "trg"], last: ["ulica", "ul\\.", "cesta", "c\\.", "trg", "pot"] },
  sr: { starts: ["\u0443\u043b\u0438\u0446\u0430", "\u0443\u043b\\.", "\u0431\u0443\u043b\u0435\u0432\u0430\u0440", "\u0442\u0440\u0433"], last: ["\u0443\u043b\u0438\u0446\u0430", "\u0431\u0443\u043b\u0435\u0432\u0430\u0440"] },
  mk: { starts: ["\u0443\u043b\\.", "\u0443\u043b\u0438\u0446\u0430", "\u0431\u0443\u043b\\."] },
  sq: { starts: ["rruga", "rr\\.", "bulevardi", "sheshi"] },
  el: { starts: ["\u03bf\u03b4\u03cc\u03c2", "\u03bb\u03b5\u03c9\u03c6(?:\\.|\u03cc\u03c1\u03bf\u03c2)", "\u03c0\u03bb(?:\\.|\u03b1\u03c4\u03b5\u03af\u03b1)"] },
  uk: { starts: ["\u0432\u0443\u043b\\.", "\u0432\u0443\u043b\u0438\u0446\u044f", "\u043f\u0440\u043e\u0441\u043f(?:\\.|\u0435\u043a\u0442)", "\u0431\u0443\u043b\u044c\u0432\u0430\u0440", "\u043f\u043b\u043e\u0449\u0430", "\u043f\u0440\u043e\u0432(?:\\.|\u0443\u043b\u043e\u043a)"] },
  ru: { starts: ["\u0443\u043b\\.", "\u0443\u043b\u0438\u0446\u0430", "\u043f\u0440\u043e\u0441\u043f(?:\\.|\u0435\u043a\u0442)", "\u043f\u0440-?\u0442", "\u043f\u0435\u0440(?:\\.|\u0435\u0443\u043b\u043e\u043a)", "\u0431\u0443\u043b\u044c\u0432\u0430\u0440", "\u043f\u043b\u043e\u0449\u0430\u0434\u044c", "\u0448\u043e\u0441\u0441\u0435"] },
  tr: { last: ["caddesi", "cad\\.", "sokak", "soka\u011f\u0131", "sok\\.", "sk\\.", "bulvar\u0131", "blv\\.", "meydan\u0131"] },
  id: { starts: ["jalan", "jl\\.?", "jln\\.?", "gang"] },
  ms: { starts: ["jalan", "jln\\.?", "lorong", "persiaran", "lebuh"] },
  vi: { starts: ["\u0111\u01b0\u1eddng", "ph\u1ed1", "ng\u00f5"], numberFirst: ["\u0111\u01b0\u1eddng", "ph\u1ed1", "ng\u00f5"] },
  af: { ends: ["straat", "laan", "singel"], capitalEnds: [weg, "rylaan", "plein"], last: ["straat", "laan", "rylaan"] }
};
// English has the number first. The loose ones need a postcode somewhere behind them.
const english = {
  clear: ["street", "st", "road", "rd", "avenue", "ave", "lane", "ln", "boulevard", "blvd", "crescent", "cres", "terrace", "parkway", "pkwy", "highway", "hwy", "mews", "gardens"],
  loose: ["drive", "dr", "court", "ct", "way", "square", "sq", "place", "pl", "close", "row", "hill", "grove", "park", "walk", "green", "loop", "circle", "cir", "trail", "marg", "nagar"]
};
// These scripts have no capitals, and Chinese and Japanese no spaces either.
const otherScripts = {
  zh: ["\\p{Script=Han}{2,12}(?:\u8def|\u8857|\u5927\u9053|\u5df7|\u5f04|\u80e1\u540c|\u6bb5) ?\\d{1,5}(?:[\u53f7\u865f\u5f04]|-\\d{1,4})(?:\\d{1,4}(?:[\u6a13\u697c\u5ba4\u53f7\u865f]))*"],
  ja: ["\\p{Script=Han}[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\u30fc]{1,12}(?:\\d{1,3}\u4e01\u76ee)?\\d{1,3}(?:[-\u2212\uff0d\u756a\u5730\u306e]{1,2}\\d{1,4}){1,2}\u53f7?"],
  ko: ["\\p{Script=Hangul}{1,12}\\d{0,3}(?:\ub85c|\uae38) ?\\d{1,4}(?:-\\d{1,3})?(?!\\d|\uc6d4|\uc77c|\ub144)"],
  he: ["(?:\u05e8\u05d7\u05d5\u05d1|\u05e8\u05d7'|\u05e9\u05d3'|\u05e9\u05d3\u05e8\u05d5\u05ea)(?: [\\p{Script=Hebrew}\"']{1,20}){1,4} \\d{1,4}"],
  ar: ["(?:\\d{1,4} )?(?:\u0634\u0627\u0631\u0639|\u0637\u0631\u064a\u0642)(?: \\p{Script=Arabic}{1,20}){1,4}(?:\u060c? \\d{1,4})?"],
  th: ["\\d{1,4}(?:/\\d{1,4})? ?(?:\u0e16\u0e19\u0e19|\u0e16\\.|\u0e0b\u0e2d\u0e22|\u0e0b\\.)[\\p{Script=Thai}]{1,30}(?: ?\\d{1,3})?"],
  hi: ["\\d{1,4},? (?:\\p{Script=Devanagari}[\\p{L}\\p{M}]{0,20} ){1,3}(?:\u092e\u093e\u0930\u094d\u0917|\u0930\u094b\u0921|\u0928\u0917\u0930)"]
};
otherScripts["zh-Hant"] = otherScripts.zh;
Object.assign(streets, { bs: streets.hr, "sr-Latn": streets.hr });

/** Postcodes that nothing else looks like, per country, so these also count by themselves. */
const clearPostcodes = {
  // Not "W10 8GB", which is a computer.
  GB: ["(?:GIR 0AA|[A-PR-UWYZ][A-HK-Y]?\\d[\\dA-HJKPSTUW]? (?!\\d[GT]B)\\d[ABD-HJLNP-UW-Z]{2})"],
  CA: ["[ABCEGHJ-NPRSTVXY]\\d[ABCEGHJ-NPRSTV-Z] ?\\d[ABCEGHJ-NPRSTV-Z]\\d"],
  IE: ["(?:[AC-FHKNPRTV-Y]\\d{2}|D6W) (?=\\d*[A-Z])[\\dAC-FHKNPRTV-Y]{4}"],
  // After a town, because "OK 12345" can be anything. Idaho is "ID", so that needs the long form.
  US: ["(?<=\\p{L},? )(?:(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ALN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY]) \\d{5}(?:-\\d{4})?|(?:ID|OK) \\d{5}-\\d{4})"],
  AU: ["(?:NSW|VIC|QLD|TAS|ACT) \\d{4}", "(?<=\\p{L},? )(?:SA|WA|NT) \\d{4}"], JP: ["\u3012 ?\\d{3}-?\\d{4}"], DE: ["D-\\d{5}(?= \\p{Lu})"], AT: ["A-\\d{4}(?= \\p{Lu})"], CH: ["CH-\\d{4}(?= \\p{Lu})"],
  BE: ["B-\\d{4}(?= \\p{Lu})"], LU: ["L-\\d{4}(?= \\p{Lu})"], LV: ["LV-\\d{4}"], LT: ["LT-\\d{5}"], MD: ["MD-\\d{4}"], BR: ["CEP:? ?\\d{5}-?\\d{3}"], GH: ["G[A-Z]-\\d{3,4}-\\d{4}"], IN: ["(?i:pin(?: ?code)?)[ :-]{1,3}\\d{3} ?\\d{3}"]
};

// With a colon after it, it's a time, and with a percent sign a share.
const houseNumber = "\\d{1,5}(?:[ -]?[a-zA-Z\u0410-\u042f\u0430-\u044f]" + end + "|[-/]\\d{1,4}[a-zA-Z]?)?" + end + "(?![:.,]\\d| ?%)";
const numbered = ",? (?:(?i:nr|no|n[\u00b0\u00ba]|num|\u0434|\u0431\u0443\u0434|\u2116)[.:]? ?)?" + houseNumber + "(?: (?i:bus|bte|box) ?[a-zA-Z\\d]{1,4}" + end + ")?";
const particle = "(?i:van|von|vom|zum|zur|de|den|der|des|du|da|do|dos|das|di|del|dei|della|delle|dello|het|'t|ten|ter|la|le|les|los|las|el|y|e|en|op|aan|sur|of|the|und|i|a|al)";
const letters = "[\\p{L}\\p{M}'\u2019.]{0,30}";
const name = "(?:\\p{Lu}|[dlDL]['\u2019])" + letters + "(?:-" + letters + "){0,3}";
// Ordinals and years are part of street names: 1e Dorpsstraat, Rue du 11 Novembre.
const names = most => "(?: (?:" + particle + "|" + name + "|\\d{1,2}(?:[\\p{L}\u00ba\u00aa]|\\.)?(?= \\p{L}))){1," + most + "}";
// What comes in front in the same name: Van der Helststraat, Oude Dijkweg. In "a fault in de Dorpsstraat", "de" is
// a part of the sentence, so it can only be in between.
const inside = "(?:van|von|vom|de|den|der|des|het|'t|ten|ter|la|le)";
const before = "(?:(?:" + name + "|van|von|'[ts]|\\d{1,2}(?:e|de|ste|\\.)) (?:(?:" + inside + "|" + name + ") ){0,2})?";
const plainStreet = name + " (?:(?:" + inside + "|" + name + ") ){0,3}";
const between = "(?:,|;)?\\s{1,3}";
const poBox = either([
  "postbus", "p\\.? ?o\\.? ?box", "postfach", "bo\u00eete postale", "apartado(?: de correos)?", "caixa postal", "casella postale", "skrytka pocztowa", "postboks", "postbox", "posta kutusu", "pf\\.", "\u03c4\\.\u03b8\\.", "\u0430/\u044f"
]);

/** The patterns for addresses in these countries, for a regular expression with the `u` flag. */
export function addressPatterns(codes) {
  const countries = about(codes);
  const languages = [...new Set(countries.flatMap(({ languages }) => languages))];
  const all = kind => [...new Set(languages.flatMap(language => streets[language]?.[kind] ?? []))];
  const clear = countries.flatMap(({ code }) => clearPostcodes[code] ?? []).map(code => (code.startsWith("(?<=") ? "" : start) + code + end);
  const numeric = countries.filter(({ postcode }) => postcode).map(({ code, postcode }) => "(?:" + code + "?[- ])?" + format(postcode));
  // A town comes after it, or before it in some countries.
  const postcode = numeric.length ? between + "(?:" + [...new Set(numeric)].join("|") + ")" + end + "(?=,? \\p{Lu}|\\s*$|\\s*[\\n.)])" : "(?!)";
  const thenPostcode = "(?:" + postcode + ")?";
  const townPostcode = !clear.length && !numeric.length ? "(?!)" : "(?=[^\\d]{1,60}?(?:" + [...clear, ...(numeric.length ? [end + "(?:" + numeric.join("|") + ")" + end] : [])].join("|") + "))";
  const oneWord = "(?:[\\p{L}\\p{M}'\u2019-]{0,40}" + either(all("ends")) + "|\\p{Lu}[\\p{L}\\p{M}'\u2019-]{1,40}" + either(all("capitalEnds")) + ")";
  const english = languages.includes("en");
  return [
    start + before + oneWord + numbered + thenPostcode,
    start + either(all("starts")) + names(6) + numbered + thenPostcode,
    start + either(all("loose")) + names(6) + numbered + postcode,
    start + "(?:" + name + " ){1,3}" + either(all("last")) + numbered + thenPostcode,
    // Any street can be a name alone, but then only with a postcode and a town. In 2026 those would be years.
    ...(codes.includes("NL") ? [start + plainStreet + houseNumber + between + "[1-9]\\d{3} ?(?!S[ADS]|[KMGT]B|HZ|KW|PK)[A-Z]{2}" + end] : []),
    start + plainStreet + houseNumber + "(?=" + between + "(?!20[1-4]\\d ))" + postcode + "(?<=,.{4,12})",
    ...(languages.includes("fr") || languages.includes("vi") ? [frenchOrder([...all("numberFirst"), ...(languages.includes("fr") ? [...streets.fr.starts, ...streets.fr.loose] : [])]) + thenPostcode] : []),
    ...(english ? [start + numberFirst(englishWords.clear), start + numberFirst(englishWords.loose) + townPostcode,
      // In some countries a town is in between.
      ...(numeric.length ? ["(?<= " + either(englishWords.clear) + "\\.?, \\p{Lu}[^\\d\\n]{1,40} )(?:" + numeric.join("|") + ")" + end] : [])] : []),
    start + poBox + "[: ]{1,2}\\d{1,6}" + end + thenPostcode,
    ...languages.flatMap(language => otherScripts[language] ?? []),
    ...clear
  ].filter(pattern => !pattern.includes(start + "(?!)") && !pattern.endsWith("(?!)"));
}

const englishWords = english;
const numberFirst = kinds => "\\d{1,5}[a-zA-Z]?,?(?: (?:" + name + "|\\d{1,3}(?:st|nd|rd|th))){1,3} " + either(kinds) + end +
  "\\.?(?: (?:[NS]?[EW]|[NS])" + end + ")?(?:,? (?:(?i:apt|apartment|flat|suite|ste|unit)\\.? ?|#)[a-zA-Z\\d]{1,5}" + end + ")?";
/** French has the number first too, and people often leave out the capitals. */
const frenchOrder = kinds => start + "\\d{1,5}(?: ?(?:bis|ter|[a-zA-Z]))?,? " + either(kinds) +
  "(?:(?: " + particle + "){0,4}(?: |(?<=['\u2019])| [dl]['\u2019])[\\p{L}\\p{M}'\u2019-]{2,30}" + end + "(?:" + names(4) + ")?|" + names(6) + ")" + end;
