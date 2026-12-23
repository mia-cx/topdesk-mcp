import assert from "node:assert/strict";
import test from "node:test";
import { redaction, textProblem } from "../src/redaction.js";

const json = { "content-type": "application/json" };
const clean = (rules, text) => redaction(rules).cleaned(text);

test("names, births, employee numbers and signatures are hidden where forms and e-mails have them", () => {
  const cases = {
    name: [
      ["Voor- en achternaam\nJan de Vries\nAfdeling\nFinance", "Voor- en achternaam\n[redacted]\nAfdeling\nFinance"],
      ["<strong>Voor- en achternaam</strong><br>jan de vries<br><br><strong>Afdeling</strong><br>Finance", "<strong>Voor- en achternaam</strong><br>[redacted]<br><br><strong>Afdeling</strong><br>Finance"],
      ["Name of the new employee: Jane Doe", "Name of the new employee: [redacted]"], ["Voorletters\nM.M.\nAchternaam: Mann", "Voorletters\n[redacted]\nAchternaam: [redacted]"],
      ["Gebeld door M.M. Mann en J. de Vries", "Gebeld door [redacted] en [redacted]"], ["mevr. Mann-de Boer en dhr. dr. K. Jansen", "mevr. [redacted] en dhr. dr. [redacted]"],
      ["22-12-2026 10:30 Mann, M.M.: Printer kapot", "22-12-2026 10:30 [redacted]: Printer kapot"], ["Mijn naam is niet Jan. mijn naam is Piet Jansen", "Mijn naam is niet Jan. mijn naam is [redacted]"],
      ["Voornaam\nAchternaam\nMann", "Voornaam\nAchternaam\n[redacted]"], ["Full name:\tJane Doe", "Full name:\t[redacted]"],
      // An empty answer, a list, companies, and questions about something else.
      ["Voor- en achternaam\n\nPersoneelsnummer\n12345", null], ["A. Laptop\nB. Muis", null], ["Acme B.V. Amsterdam, Naam printer: HP-01", null], ["Naam: Printer 3\nDe heer is boos", null]
    ],
    birth: [
      ["Geboortedatum (dd-mm-jjjj)*\n01-01-2000\nStartdatum\n01-02-2027", "Geboortedatum (dd-mm-jjjj)*\n[redacted]\nStartdatum\n01-02-2027"],
      ["Geboren op 01 january 2000, geb. 3 mei 1980, DOB: 3/5/80", "Geboren op [redacted], geb. [redacted], DOB: [redacted]"], ["Gemeld op 22-12-2026", null]
    ],
    employee: [
      ["Personeelsnummer\n00123456\nemployee ID A-1234", "Personeelsnummer\n[redacted]\nemployee ID [redacted]"], ["PN 12345 en PN: 00123", "PN [redacted] en PN: [redacted]"], ["Serienummer 12345, P/N 9981", null]
    ],
    bsn: [["Arts, BIG 19012345601, AGB-code 01012345", "Arts, BIG [redacted], AGB-code [redacted]"], ["Big 2026 plans", null]],
    signature: [
      ["Kapot.\n\nMet vriendelijke groet,\n\nM.M. Mann\nArts\n\nAcme Zorg\n\n-----Oorspronkelijk bericht-----\nVan: Jan", "Kapot.\n\nMet vriendelijke groet,\n\n[redacted]\n\n-----Oorspronkelijk bericht-----\nVan: Jan"],
      ["<p>Kapot.</p><p>Met vriendelijke groet,</p><p>Jan de Vries<br>Arts</p><p>Van: Piet</p><p>Meer</p>", "<p>Kapot.</p><p>Met vriendelijke groet,</p><p>[redacted]<br></p><p>Van: Piet</p><p>Meer</p>"],
      ["Groet, Jan\n22-12-2026 10:30 Mann: Nieuw", "Groet, [redacted]\n22-12-2026 10:30 Mann: Nieuw"], ["Mvg - jan van dale\nArts", "Mvg - [redacted]"], ["Groeten: Jan\nArts", "Groeten: [redacted]"], ["Hallo\n-- \nJan\nAcme", "Hallo\n-- \n[redacted]"], ["Alvast bedankt!\nJan de Vries", "Alvast bedankt!\n[redacted]"],
      ["Contact: jan <jan@example.com>\nKind regards\nJane Doe\nCTO", "Contact: jan <jan@example.com>\nKind regards\n[redacted]"],
      ["Bedankt!\nDe printer op kamer 3 doet het weer.", null], ["Cheers for getting back to me.\nPlease reopen this.", null], ["Regards\nJane\n\nFrom: Jo\nMore  text", "Regards\n[redacted]\n\nFrom: Jo\nMore  text"], ["Doe hem de groeten van Jan", null],
      // LG is a brand too, and short for "Liebe Gr\u00fc\u00dfe".
      ["LG: monitor keeps flickering\nPlease send a technician", null], ["LG Monitor 27\nkapot", null], ["Cheers \u2014 the printer still jams.\nJo", null], ["LG,\nAnna Mann\nBerlin", "LG,\n[redacted]"], ["Cheers, Jo", "Cheers, [redacted]"], ["Cheers Jo\nIT", "Cheers [redacted]"], ["Cheers,\njane doe\nIT", "Cheers,\n[redacted]"],
      ["Kind regards: jane doe | IT Support", "Kind regards: [redacted]"], ["LG\nmonitor kapot", null],
      ["Thanks!\nStill broken.\nPlease send someone", null], ["Thanks!\nstill broken\nPlease send someone", null], ["Thanks,\njane doe", "Thanks,\n[redacted]"], ["Thanks!\nM.M.\nIT", "Thanks!\n[redacted]"],
      ["Groeten: de printer op kamer 3 is stuk", null]
    ]
  };
  for (const [kind, examples] of Object.entries(cases)) {
    for (const [text, expected] of examples) assert.equal(clean({ texts: [kind] }, text), expected ?? text, kind);
  }
  // An admin's own questions, whatever their capitals, accents and punctuation.
  const questions = { questions: ["Kleur telefoonhoes?", "Cliëntnummer"] };
  assert.equal(clean(questions, "kleur telefoonhoes\nBlauw met stip\nCLIENTNUMMER: 12 a\nKleur\nRood"), "kleur telefoonhoes\n[redacted]\nCLIENTNUMMER: [redacted]\nKleur\nRood");
  assert.equal(clean(questions, "Cliëntnummer\nWelk nummer bedoel je?"), "Cliëntnummer\n[redacted]");
  assert.equal(clean(questions, "<div><p>Cliëntnummer</p></div><div><p></p><p>12 a</p></div>"), "<div><p>Cliëntnummer</p></div><div><p></p><p>[redacted]</p></div>");
  const long = Array.from({ length: 20 }, (_, index) => "<div><p>Regel " + index + "</p></div>").join("");
  assert.doesNotMatch(clean({ texts: ["signature"] }, "<p>Mvg</p>" + long), /Regel/);
  assert.equal(clean({ questions: ["Device code"] }, "Device code: A23\n\nPrinter still fails"), "Device code: [redacted]\n\nPrinter still fails");
  assert.match(textProblem({ texts: [], patterns: [], questions: ["?!"] }), /Enter questions of 2 to 100 characters/);
});

test("a name from a form is hidden everywhere in the ticket, also when the form isn't in the answer", async () => {
  const ticket = { briefDescription: "Laptop voor Jan de Vries", request: "<b>Voor- en achternaam</b><br>jan de vries", action: "J. DE VRIES gebeld" };
  const asked = [];
  const read = async (operation, args = {}) => {
    asked.length = 0;
    const call = redaction({ texts: ["name"] }).apply(async args => {
      asked.push([args.operation, args.query?.fields]);
      const data = args.operation.endsWith("/actions") ? [{ memoText: "Jan belt terug" }] : args.query?.fields ? [Object.fromEntries(args.query.fields.split(",").map(name => [name, ticket[name]]))] : ticket;
      return { status: 200, ok: true, headers: json, data };
    });
    return (await call({ operation, ...args })).data;
  };
  const incident = "GET /tas/api/incidents/id/{id}";
  assert.deepEqual(await read(incident, { path: { id: "1" } }), { briefDescription: "Laptop voor [redacted]", request: "<b>Voor- en achternaam</b><br>[redacted]", action: "[redacted] gebeld" });
  assert.equal(asked.length, 1);
  assert.deepEqual(await read("GET /tas/api/incidents", { query: { fields: "briefDescription" } }), [{ briefDescription: "Laptop voor [redacted]" }]);
  assert.deepEqual(asked, [["GET /tas/api/incidents", "briefDescription,request"]]);
  assert.deepEqual(await read(incident + "/actions", { path: { id: "1" } }), [{ memoText: "[redacted] belt terug" }]);
  // A name from one ticket says nothing about the next.
  const tickets = [{ id: "1", briefDescription: "Jane May", request: "Full name\tJane may" }, { id: "2", briefDescription: "May maintenance, Doe", request: "Full name\nJohn doe" }];
  const both = await redaction({ texts: ["name"] }).apply(async () => ({ status: 200, ok: true, headers: json, data: tickets }))({ operation: "GET /tas/api/incidents" });
  assert.deepEqual(both.data.map(({ briefDescription }) => briefDescription), ["[redacted]", "May maintenance, [redacted]"]);
  // Other records have no form to look in.
  await read("GET /tas/api/branches", { query: { $fields: "name" } });
  assert.equal(asked.length, 1);
});
