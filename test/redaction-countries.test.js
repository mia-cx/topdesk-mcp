import assert from "node:assert/strict";
import test from "node:test";
import { countryList } from "../src/countries.js";
import { redaction, textProblem } from "../src/redaction.js";

/** Made-up or published examples per kind of text and country. The numbers have a right check digit. */
const examples = {
  bsn: {
    NL: ["111222333", "1112.22.333", "BSN: 123456789", "paspoort NXR01AB23"],
    BE: ["85.07.30-033.28"],
    DE: ["36 574 261 809", "15 070649 C 103", "Personalausweis Nr. T22000129"],
    FR: ["2 95 10 99 126 111 93"],
    GB: ["JG 10 37 59 A", "943 476 5919", "passport no. 123456789"],
    IE: ["6433435F"],
    ES: ["54362315K", "X2482300W"],
    PT: ["501 964 843"],
    IT: ["RCCMNL83S18D969H"],
    DK: ["211062-5629"],
    NO: ["151086 95088"],
    SE: ["880320-0016", "198803200016"],
    FI: ["131052-308T"],
    IS: ["450401-3150"],
    EE: ["36805280109"],
    LT: ["33309240064"],
    PL: ["44051401359"],
    CZ: ["710319/2745"],
    RO: ["1630615123457"],
    BG: ["7523169263"],
    HR: ["33392005961"],
    RS: ["0101006500006"],
    GR: ["01013099997"],
    TR: ["17291716060"],
    UA: ["1759013776"],
    RU: ["123456789047", "112-233-445 95"],
    US: ["536-90-4399", "SSN 536904399"],
    CA: ["123-456-782"],
    MX: ["BOXW310820HNERXN09"],
    BR: ["390.533.447-05"],
    AR: ["20-05536168-2"],
    CL: ["12.531.909-2"],
    AU: ["123 456 782"],
    NZ: ["49-091-850"],
    JP: ["1234 5678 9018"],
    CN: ["360426199101010071"],
    HK: ["AB987654(3)"],
    KR: ["971013-9019902"],
    MY: ["770305-02-1234"],
    TH: ["1-1120-34563-56-2"],
    IN: ["2341 2341 2346", "ABCPE1234F"],
    ZA: ["7503305044089"],
    IL: ["039337423"],
    EG: ["29001011234567"]
  },
  phone: {
    NL: ["06-12345678", "(020) 123 45 67", "06.12.34.56.78"],
    BE: ["0470 12 34 56", "02 123 45 67"],
    DE: ["030 123456", "0171/1234567"],
    FR: ["01 23 45 67 89"],
    GB: ["020 7946 0958", "07700 900123"],
    ES: ["612 345 678"],
    PT: ["912 345 678"],
    IT: ["333 1234567", "06 1234 5678"],
    DK: ["12 34 56 78"],
    NO: ["412 34 567"],
    SE: ["070-123 45 67"],
    PL: ["601 234 567"],
    CZ: ["601 234 567"],
    US: ["(212) 555-0123", "212-555-0123"],
    BR: ["(11) 91234-5678"],
    AU: ["0412 345 678"],
    JP: ["090-1234-5678"],
    CN: ["138 1234 5678"],
    IN: ["98765 43210"],
    HK: ["9123 4567"],
    KR: ["010-1234-5678"],
    TR: ["0532 123 45 67"],
    IL: ["050-123-4567"]
  },
  iban: {
    NL: ["NL91 ABNA 0417 1643 00", "rekeningnummer 123456789"],
    GB: ["12-34-56 12345678", "sort code 12-34-56"],
    PL: ["61 1090 1014 0000 0712 1981 2874"],
    US: ["routing number 021000021", "account number: 12345678"],
    MX: ["032180000118359719"],
    AU: ["062-000 12345678"],
    CZ: ["19-2000145399/0800"],
    IN: ["HDFC0001234"],
    NO: ["8601.11.17947"],
    BE: ["539-0075470-34"]
  },
  card: {
    NL: ["4111 1111 1111 1111", "CVC 123", "geldig tot 12/28", "kaartnummer 1234 5678"],
    RU: ["2200 0000 0000 0004"],
    IN: ["6073 8400 0000 0008"],
    BE: ["67030000000000003"],
    TR: ["9792 0300 0000 0000"]
  },
  address: {
    NL: ["Dorpsstraat 12a, 1234 AB Utrecht", "Laan van Meerdervoort 55", "Postbus 123"],
    BE: ["Meir 50, 2000 Antwerpen", "Rue Neuve 12, 1000 Bruxelles"],
    DE: ["Hauptstraße 5, 10115 Berlin", "Am Markt 5, 10115 Berlin", "Unter den Linden 77, 10117 Berlin", "Goethestr. 12b\nD-60313 Frankfurt"],
    AT: ["Mariahilfer Straße 12, 1060 Wien"],
    CH: ["Bahnhofplatz 1, 8001 Zürich"],
    FR: ["12 rue de la paix, 75002 Paris", "12 bis, rue de l'église, 75002 Paris", "5 place Bellecour, 69002 Lyon"],
    ES: ["Calle Mayor 5, 28013 Madrid", "C/ Mayor, 5"],
    PT: ["Rua Augusta 100, 1100-053 Lisboa"],
    IT: ["Via Roma 12, 00184 Roma", "Piazza San Marco 1"],
    GB: ["221B Baker Street, London NW1 6XE", "4 Privet Drive, Little Whinging, RG12 1AA"],
    IE: ["12 O'Connell Street, Dublin D02 X285"],
    US: ["1600 Pennsylvania Ave NW, Washington, DC 20500", "1 Infinite Loop, Cupertino, CA 95014", "350 5th Avenue, New York, NY 10118", "PO Box 55"],
    CA: ["111 Wellington Street, Ottawa ON K1A 0A9"],
    AU: ["1 Macquarie Street, Sydney NSW 2000"],
    DK: ["Vesterbrogade 3, 1620 København"],
    NO: ["Karl Johans gate 1, 0154 Oslo"],
    SE: ["Drottninggatan 5, 111 51 Stockholm"],
    FI: ["Mannerheimintie 5, 00100 Helsinki"],
    PL: ["ul. Marszałkowska 10/5, 00-590 Warszawa"],
    CZ: ["Vinohradská 12, 120 00 Praha", "Václavské náměstí 1, 110 00 Praha"],
    HU: ["Kossuth utca 5, 1055 Budapest"],
    RO: ["Strada Victoriei 12, 010063 București"],
    HR: ["Ilica 5, 10000 Zagreb"],
    GR: ["Οδός Ερμού 5, 105 63 Αθήνα"],
    TR: ["Atatürk Caddesi No: 5, 34000 Istanbul"],
    RU: ["ул. Ленина, д. 5"],
    UA: ["вул. Хрещатик, 22"],
    CN: ["北京市长安街10号"],
    JP: ["〒100-0001 東京都千代田区千代田1-1"],
    KR: ["세종대로 110"],
    BR: ["Avenida Paulista 1578, 01310-200 São Paulo"],
    ID: ["Jalan Sudirman No. 5, 10220 Jakarta"],
    IN: ["12, MG Road, Bengaluru"],
    IL: ["רחוב הרצל 5"],
    EG: ["شارع التحرير 12"],
    VN: ["12 đường Lê Lợi"],
    TH: ["99 ถนนสุขุมวิท"],
    NZ: ["12 Queen Street, Auckland 1010"],
    ZA: ["5 Long Street, Cape Town 8001"],
    MX: ["Av. Reforma 222, 06600 Ciudad"]
  }
};
const dates = {
  NL: ["3 mei 1980", "22-12-2026"], DE: ["3. M\u00e4rz 1980", "24. Dez."], FR: ["1er ao\u00fbt 1980"], ES: ["3 de mayo de 1980"], PT: ["3 de outubro de 1980"], US: ["12/31/2026"], PL: ["3 maja 1980"],
  HU: ["1980. m\u00e1jus 3."], RU: ["3 \u043c\u0430\u044f 1980"], JP: ["1980\u5e745\u67083\u65e5"], KR: ["1980\ub144 5\uc6d4 3\uc77c"], FI: ["3. toukokuuta 1980"], TR: ["3 A\u011fustos 1980"]
};
const clean = (kind, countries, text) => redaction({ texts: [kind], countries }).cleaned(text);

test("each country's numbers, dates and addresses are hidden", () => {
  for (const [kind, countries] of Object.entries({ ...examples, date: dates })) {
    for (const [country, texts] of Object.entries(countries)) {
      for (const text of texts) {
        const result = clean(kind, [country], text);
        assert.match(result, /\[redacted\]/, kind + " " + country + ": " + text);
        // The word that says what it is stays, and so does the town of an address.
        assert.doesNotMatch(result, /\d/, kind + " " + country + ": " + text + " became " + result);
      }
    }
  }
});

test("the text around it stays", () => {
  for (const [kind, countries, text, expected] of [
    ["address", ["NL"], "Storing op de Dorpsstraat 12", "Storing op de [redacted]"], ["address", ["NL"], "Adres: Van der Helststraat 3, graag", "Adres: [redacted], graag"],
    ["address", ["NL"], "Printer bij Lange Meent 12, 3011 JD Rotterdam", "Printer bij [redacted] Rotterdam"], ["address", ["HK"], "5 Google Drive accounts", "5 Google Drive accounts"],
    ["address", ["DE"], "St\u00f6rung in der Hauptstra\u00dfe 5, 10115 Berlin", "St\u00f6rung in der [redacted] Berlin"],
    ["address", ["NL"], "DIMM 1; 4096 MB, slot 2", "DIMM 1; 4096 MB, slot 2"], ["address", ["NL"], "Kantoor aan 't Goylaan 12", "Kantoor aan [redacted]"], ["address", ["DE"], "AM WALD 5 10115 BERLIN", "[redacted] BERLIN"],
    ["phone", ["NL"], "06-12345678 020-1234567 0612345678 en 0201234567", "[redacted] [redacted] [redacted] en [redacted]"], ["phone", ["NL"], "0612345678 01-02-2026 10:30", "[redacted] 01-02-2026 10:30"]
  ]) assert.equal(clean(kind, countries, text), expected);
});

test("what only looks like one stays", () => {
  const others = [
    "Onderweg 5 minuten", "Via Teams 365 en via Outlook 2016", "I 2612 001 en 2612-001 Printer kapot", "3 Shared Drive mappings",
    "5 Google Drive accounts", "Laptop T14 2024, W10 8GB", "ID 12345, OK 20000", "Storing 12, Melding 5, Installatie 3",
    "Notepad 3, iPad 2", "Printer 4 op kamer 12", "Windows 10 Pro 22H2", "2026 Nieuwe gebruikers",
    "Van Dijk 3 tickets", "Office 365 E3", "Start 10:30, stop 11:45", "Mijn weg 5",
    "12 Active Directory accounts", "Error 500 at Main Road", "Personeelsnummer 00123456", "PN 12345678",
    "Version 10.0.19045.3803", "192.168.1.10", "0x80070005", "order 4500012345",
    "Asset PC-00123, SN 5CG1234XYZ", "Kamer 2.14 op verdieping 2", "10.000 mails in 5 dagen", "ticket 2612 001 van 5 maybe",
    "KB5034441", "telefoon doet het niet, 3 keer geprobeerd", "Mijn pas werkt niet", "kaart 3 is kapot",
    "account 12 users", "Het paspoort is verlopen", "exp. 5 stuks", "tel 3 dozen",
    "IMEI 356938035643809", "MAC 00:1A:2B:3C:4D:5E", "CHG 2026-001"
  ];
  for (const kind of [...Object.keys(examples), "date"]) {
    for (const text of others) assert.equal(clean(kind, ["NL"], text), text, kind);
  }
  // An American number isn't one in the Netherlands. Phone numbers and IBANs with a country code always are.
  assert.equal(clean("bsn", ["NL"], "536-90-4399"), "536-90-4399");
  assert.equal(clean("date", ["NL"], "12/31/2026"), "12/31/2026");
  assert.equal(clean("phone", [], "+44 20 7946 0958"), "[redacted]");
  assert.equal(clean("iban", [], "DE89 3704 0044 0532 0130 00"), "[redacted]");
});

test("only countries from the list can be chosen", () => {
  const rules = { texts: [], patterns: [] };
  assert.equal(textProblem({ ...rules, countries: countryList.map(({ code }) => code) }), null);
  assert.match(textProblem({ ...rules, countries: ["XX"] }), /Choose countries/);
  assert.match(textProblem({ ...rules, countries: ["constructor"] }), /Choose countries/);
});
