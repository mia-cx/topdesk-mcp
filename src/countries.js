import * as ar from "stdnum/ar";
import * as at from "stdnum/at";
import * as au from "stdnum/au";
import * as ba from "stdnum/ba";
import * as be from "stdnum/be";
import * as bg from "stdnum/bg";
import * as br from "stdnum/br";
import * as ca from "stdnum/ca";
import * as ch from "stdnum/ch";
import * as cl from "stdnum/cl";
import * as cn from "stdnum/cn";
import * as co from "stdnum/co";
import * as cz from "stdnum/cz";
import * as de from "stdnum/de";
import * as dk from "stdnum/dk";
import * as dominican from "stdnum/do";
import * as ec from "stdnum/ec";
import * as ee from "stdnum/ee";
import * as es from "stdnum/es";
import * as fi from "stdnum/fi";
import * as fr from "stdnum/fr";
import * as gb from "stdnum/gb";
import * as gr from "stdnum/gr";
import * as gt from "stdnum/gt";
import * as hk from "stdnum/hk";
import * as hr from "stdnum/hr";
import * as id from "stdnum/id";
import * as ie from "stdnum/ie";
import * as il from "stdnum/il";
import * as india from "stdnum/in";
import * as is from "stdnum/is";
import * as it from "stdnum/it";
import * as kr from "stdnum/kr";
import * as lt from "stdnum/lt";
import * as lv from "stdnum/lv";
import * as mu from "stdnum/mu";
import * as mx from "stdnum/mx";
import * as my from "stdnum/my";
import * as nl from "stdnum/nl";
import * as no from "stdnum/no";
import * as nz from "stdnum/nz";
import * as pe from "stdnum/pe";
import * as pl from "stdnum/pl";
import * as pt from "stdnum/pt";
import * as ro from "stdnum/ro";
import * as ru from "stdnum/ru";
import * as se from "stdnum/se";
import * as sk from "stdnum/sk";
import * as th from "stdnum/th";
import * as tr from "stdnum/tr";
import * as tw from "stdnum/tw";
import * as ua from "stdnum/ua";
import * as uy from "stdnum/uy";
import * as za from "stdnum/za";

const separator = "[ .\\u00a0/-]";
/**
 * A format as a pattern: `#` is a digit, `A` a capital, `X` either, a space a separator and `_` one that can be
 * left out. Anything between `<` and `>` is a pattern already.
 */
export const format = text => text.replace(/<([^>]*)>|./g, (character, pattern) => pattern ??
  { "#": "\\d", A: "[A-Z]", X: "[A-Z\\d]", " ": separator, _: separator + "?" }[character] ?? character.replace(/[.()+*?/\\]/g, "\\$&"));

const digitsOf = text => text.replace(/\D/g, "");
/** Sums each digit times its weight. */
const weighted = (digits, weights) => weights.reduce((sum, weight, index) => sum + weight * digits[index], 0);
/** A Luhn check digit. */
export const isLuhn = text => [...digitsOf(text)].reverse()
  .reduce((sum, digit, index) => sum + (index % 2 ? [0, 2, 4, 6, 8, 1, 3, 5, 7, 9][digit] : Number(digit)), 0) % 10 === 0;
/** What's left of a long number after dividing by 97, as IBANs and others use. */
export const mod97 = digits => [...digits].reduce((rest, digit) => (rest * 10 + Number(digit)) % 97, 0);

const checks = (...validators) => text => validators.some(({ validate }) => validate(text).isValid);
const yugoslav = ["#############", checks(ba.jmbg)];
const czech = [["######_####", checks(cz.rc, sk.rc)], ["<\\d{6}/\\d{3}>", checks(cz.rc, sk.rc)]];
const date = "(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01])";

const nhs = text => {
  const digits = digitsOf(text);
  return (11 - weighted(digits, [10, 9, 8, 7, 6, 5, 4, 3, 2]) % 11) % 11 === Number(digits[9]);
};
const taj = text => weighted(digitsOf(text), [3, 7, 3, 7, 3, 7, 3, 7]) % 10 === Number(digitsOf(text)[8]);
const myNumber = text => {
  const digits = digitsOf(text);
  const rest = weighted(digits, [6, 5, 4, 3, 2, 7, 6, 5, 4, 3, 2]) % 11;
  return (rest <= 1 ? 0 : 11 - rest) === Number(digits[11]);
};
const clabe = text => (10 - [...digitsOf(text)].slice(0, 17).reduce((sum, digit, index) => sum + digit * [3, 7, 1][index % 3] % 10, 0) % 10) % 10 === Number(digitsOf(text)[17]);

/** National numbers that start with a 0, with this many digits. */
const from0 = (least, most = least) => ({ start: "0[1-9]", least, most });
const northAmerican = { formats: ["<\\(?[2-9]\\d{2}\\)?[ .-]{1,2}[2-9]\\d{2}[ .-]\\d{4}>"] };
const four = "####";
const five = "#####";
const six = "######";

/**
 * What numbers and addresses look like per country, by ISO code. `languages` are for the names of months and
 * streets. `ids` are numbers of people and `accounts` numbers of bank accounts, each a `format` with optionally a
 * check. Without a good check digit the separators are needed, or a word for it in front. `phone` has the digits
 * of a national number, or its formats when it doesn't start with a 0. `postcode` only counts behind a street.
 */
const data = {
  NL: { languages: ["nl"], ids: [["#########", checks(nl.bsn, nl.onderwijsnummer)], ["#### ## ###", checks(nl.bsn, nl.onderwijsnummer)], ["### ### ###", checks(nl.bsn, nl.onderwijsnummer)], ["<[0-9]9\\d{9}>"]], phone: from0(10), accounts: [["##.##.##.###", text => weighted(digitsOf(text), [9, 8, 7, 6, 5, 4, 3, 2, 1]) % 11 === 0]] },
  BE: { languages: ["nl", "fr", "de"], ids: [["##_##_##_###_##", checks(be.nn, be.bis, be.insz)]], phone: from0(9, 10), accounts: [["###-#######-##", text => (Number(digitsOf(text).slice(0, 10)) % 97 || 97) === Number(digitsOf(text).slice(10))]], postcode: four },
  LU: { languages: ["fr", "de", "lb"], ids: [["<(?:19|20)\\d{2}" + date + "\\d{5}>"]], postcode: four },
  DE: { languages: ["de"], ids: [["##_###_###_###", checks(de.idnr)], ["##_######_A_###", checks(de.svnr)]], phone: from0(7, 12), postcode: five },
  AT: { languages: ["de"], ids: [["####_######", checks(at.vnr)]], phone: from0(7, 13), postcode: four },
  CH: { languages: ["de", "fr", "it"], ids: [["756_####_####_##", checks(ch.ssn)]], phone: from0(10), accounts: [["##-<\\d{2,6}>-#"]], postcode: four },
  FR: { languages: ["fr"], ids: [["#_##_##_#X_###_###_##", checks(fr.nir)], ["#############", checks(fr.nif)]], phone: from0(10), accounts: [["##### ##### XXXXXXXXXXX ##"]], postcode: five },
  GB: { languages: ["en"], ids: [["AA_##_##_##_<[A-D]>", checks(gb.nino)], ["### ### ####", nhs]], phone: from0(10, 11), accounts: [["##-##-##<[ ,/]{1,3}>########"]] },
  IE: { languages: ["en"], ids: [["#######<[A-W][A-IW]?>", checks(ie.pps)]], phone: from0(8, 10) },
  ES: { languages: ["es", "ca"], ids: [["########_A", checks(es.dni)], ["<[XYZ]>_#######_A", checks(es.nie)]], phone: { formats: ["<[6789]\\d{2}> ### ###", "<[6789]\\d{2}> ## ## ##", "<[6789]\\d> ### ## ##"] }, accounts: [["#### #### ## ##########"]], postcode: five },
  PT: { languages: ["pt"], ids: [["###_###_###", checks(pt.nif)]], phone: { formats: ["<[29]\\d{2}> ### ###", "<[29]\\d> ### ## ##"] }, postcode: "####-###" },
  IT: { languages: ["it"], ids: [["<[A-Z]{6}[\\dLMNP-V]{2}[A-EHLMPRST][\\dLMNP-V]{2}[A-Z][\\dLMNP-V]{3}[A-Z]>", checks(it.codicefiscale)]], phone: { ...from0(8, 11), formats: ["<3\\d{2}>_### <\\d{3,4}>", "<3\\d{2}> ##_##_###"] }, postcode: five },
  DK: { languages: ["da"], ids: [["######_####", checks(dk.cpr)]], phone: { formats: ["## ## ## ##"] }, accounts: [["#### ##########"]], postcode: four },
  NO: { languages: ["nb"], ids: [["######_#####", checks(no.fodselsnummer)]], phone: { formats: ["## ## ## ##", "### ## ###"] }, accounts: [["####_##_#####", checks(no.kontonr)]], postcode: four },
  SE: { languages: ["sv"], ids: [["<(?:19|20)?\\d{6}[-+]?\\d{4}>", checks(se.personnummer)]], phone: from0(8, 10), postcode: "###_##" },
  FI: { languages: ["fi", "sv"], ids: [["<\\d{6}[-+A-FU-Y]\\d{3}[\\dA-Z]>", checks(fi.hetu)]], phone: from0(8, 11), postcode: five },
  IS: { languages: ["is"], ids: [["######_####", checks(is.kennitala)]], phone: { formats: ["### ####"] }, accounts: [["####-##-######"]], postcode: "###" },
  EE: { languages: ["et"], ids: [["###########", checks(ee.ik)]], phone: { formats: ["<5\\d{2,3}> ####", "<[3-9]\\d{2}> ####"] }, postcode: five },
  LV: { languages: ["lv"], ids: [["######-#####", checks(lv.pvn)]], phone: { formats: ["## ### ###"] }, postcode: "LV-####" },
  LT: { languages: ["lt"], ids: [["###########", checks(lt.asmens)]], phone: { start: "[08]", least: 9, most: 9 }, postcode: "<(?:LT-)?>#####" },
  PL: { languages: ["pl"], ids: [["###########", checks(pl.pesel)]], phone: { formats: ["### ### ###", "## ### ## ##"] }, accounts: [["##_####_####_####_####_####_####", text => mod97(digitsOf(text).slice(2) + "2521" + digitsOf(text).slice(0, 2)) === 1]], postcode: "##-###" },
  CZ: { languages: ["cs"], ids: czech, phone: { formats: ["<[2-7]\\d{2}> ### ###"] }, accounts: [["<(?:\\d{1,6}-)?\\d{6,10}/\\d{4}>"]], postcode: "###_##" },
  SK: { languages: ["sk"], ids: czech, phone: from0(10), accounts: [["<(?:\\d{1,6}-)?\\d{6,10}/\\d{4}>"]], postcode: "###_##" },
  HU: { languages: ["hu"], ids: [["### ### ###", taj]], phone: { start: "06", least: 10, most: 11 }, accounts: [["########-########<(?:-\\d{8})?>"]], postcode: four },
  RO: { languages: ["ro"], ids: [["#############", checks(ro.cnp)]], phone: from0(10), postcode: six },
  BG: { languages: ["bg"], ids: [["##########", checks(bg.egn, bg.pnf)]], phone: from0(8, 10), postcode: four },
  MD: { languages: ["ro", "ru"], phone: from0(9), postcode: "MD-####" },
  HR: { languages: ["hr"], ids: [["###########", checks(hr.oib)]], phone: from0(9, 10), postcode: five },
  SI: { languages: ["sl"], ids: [yugoslav], phone: from0(9), postcode: four },
  RS: { languages: ["sr-Latn", "sr"], ids: [yugoslav], phone: from0(9, 10), accounts: [["###-#############-##"]], postcode: five },
  BA: { languages: ["bs", "hr", "sr"], ids: [yugoslav], phone: from0(9), postcode: five },
  ME: { languages: ["sr-Latn", "sr"], ids: [yugoslav], phone: from0(9), postcode: five },
  MK: { languages: ["mk"], ids: [yugoslav], phone: from0(9), postcode: four },
  AL: { languages: ["sq"], ids: [["<[A-T]\\d[0156]\\d[0-3]\\d{4}[A-W]>"]], phone: from0(9, 10), postcode: four },
  GR: { languages: ["el"], ids: [["###########", checks(gr.amka)]], phone: { formats: ["<2\\d{2}> ### ####", "<69\\d> ### ####", "<2\\d{3}> ######"] }, postcode: "###_##" },
  CY: { languages: ["el", "tr", "en"], phone: { formats: ["<[29]\\d> ######"] }, postcode: four },
  MT: { languages: ["mt", "en"], ids: [["#######<[MGAPLHBZ]>"]], phone: { formats: ["<[2379]\\d{3}> ####"] }, postcode: "AAA_####" },
  TR: { languages: ["tr"], ids: [["###########", checks(tr.tckimlik)]], phone: from0(11), postcode: five },
  UA: { languages: ["uk", "ru"], ids: [["##########", checks(ua.rntrc)]], phone: from0(10), postcode: five },
  RU: { languages: ["ru"], ids: [["############", checks(ru.inn)], ["###-###-### ##"]], phone: { start: "8", least: 11, most: 11 }, postcode: six },
  KZ: { languages: ["kk", "ru"], ids: [["<\\d{2}" + date + "[0-6]\\d{5}>"]], phone: { start: "8", least: 11, most: 11 }, postcode: six },
  US: { languages: ["en", "es"], ids: [["###-##-####"]], phone: northAmerican, postcode: "#####<(?:-\\d{4})?>" },
  CA: { languages: ["en", "fr"], ids: [["###_###_###", checks(ca.sin)]], phone: northAmerican, accounts: [["#####-###-<\\d{7,12}>"]] },
  MX: { languages: ["es"], ids: [["<[A-Z]{4}\\d{6}[HM][A-Z]{5}[A-Z\\d]\\d>", checks(mx.curp)], ["AAAA_######_XXX", checks(mx.rfc)]], phone: { formats: ["## #### ####", "### ### ####"] }, accounts: [["##################", clabe]], postcode: five },
  BR: { languages: ["pt"], ids: [["###_###_###_##", checks(br.cpf)]], phone: { formats: ["<\\(?\\d{2}\\)? ?9?\\d{4}[- ]\\d{4}>"] }, accounts: [["####-X<[ /]{1,3}>#####-X"]], postcode: "#####-###" },
  AR: { languages: ["es"], ids: [["##_########_#", checks(ar.cuit)], ["##.###.###"]], phone: { ...from0(10, 11), formats: ["## #### ####"] }, accounts: [["######################", checks(ar.cbu)]], postcode: "<A?\\d{4}(?:[A-Z]{3})?>" },
  CL: { languages: ["es"], ids: [["<\\d{1,2}>_###_###-<[\\dkK]>", checks(cl.run)]], phone: { formats: ["<[29]> #### ####", "<9\\d{4}> ####"] }, postcode: "#######" },
  CO: { languages: ["es"], ids: [["<\\d{1,3}>.###.###-#", checks(co.nit)], ["<\\d{1,2}(?:\\.\\d{3}){2,3}>"]], phone: { formats: ["<3\\d{2}> ### ####"] }, postcode: six },
  PE: { languages: ["es"], ids: [["########-X", checks(pe.cui)]], phone: { formats: ["<9\\d{2}> ### ###"] }, postcode: five },
  EC: { languages: ["es"], ids: [["#########_#", checks(ec.ci)]], phone: from0(9, 10), postcode: six },
  UY: { languages: ["es"], ids: [["#.###.###-#", checks(uy.cedula)]], phone: { ...from0(9), formats: ["#### ####"] }, postcode: five },
  VE: { languages: ["es"], ids: [["<[VE]>-<\\d{1,2}\\.?\\d{3}\\.?\\d{3}>"]], phone: from0(11), postcode: four },
  GT: { languages: ["es"], ids: [["####_#####_####", checks(gt.cui)]], phone: { formats: ["#### ####"] }, postcode: five },
  DO: { languages: ["es"], ids: [["###-#######-#", checks(dominican.cedula)]], phone: northAmerican, postcode: five },
  AU: { languages: ["en"], ids: [["###_###_###", checks(au.tfn)]], phone: from0(10), accounts: [["###-###<[ ,/]{1,3}\\d{6,10}>"]] },
  NZ: { languages: ["en"], ids: [["<\\d{2,3}>-###-###", checks(nz.ird)]], phone: from0(9, 11), accounts: [["##-####-#######-<\\d{2,3}>"]], postcode: four },
  JP: { languages: ["ja"], ids: [["####_####_####", myNumber]], phone: from0(10, 11), postcode: "###-####" },
  CN: { languages: ["zh"], ids: [["<\\d{17}[\\dXx]>", checks(cn.ric)]], phone: { formats: ["<1[3-9]\\d>_####_####"] }, postcode: six },
  HK: { languages: ["zh-Hant", "en"], ids: [["<[A-Z]{1,2}\\d{6} ?\\(?[\\dA]\\)?>", checks(hk.hkid)]], phone: { formats: ["<[235-9]\\d{3}> ####"] } },
  TW: { languages: ["zh-Hant"], ids: [["<[A-Z][1289A-D]\\d{8}>", checks(tw.natid, tw.ui)]], phone: from0(9, 10), postcode: "<\\d{3}(?:\\d{2,3})?>" },
  KR: { languages: ["ko"], ids: [["<\\d{2}" + date + "-[1-8]\\d{6}>"], ["######_#######", checks(kr.rrn)]], phone: from0(9, 11), postcode: five },
  SG: { languages: ["en", "zh", "ms"], ids: [["<[STFGM]\\d{7}[A-Z]>"]], phone: { formats: ["<[3689]\\d{3}> ####"] }, postcode: six },
  MY: { languages: ["ms", "en"], ids: [["######_##_####", checks(my.nric)]], phone: from0(9, 11), postcode: five },
  ID: { languages: ["id"], ids: [["################", checks(id.nik)]], phone: from0(9, 13), postcode: five },
  TH: { languages: ["th"], ids: [["#_####_#####_##_#", checks(th.idnr)]], phone: from0(9, 10), postcode: five },
  VN: { languages: ["vi"], phone: from0(10, 11), postcode: "<\\d{5,6}>" },
  PH: { languages: ["fil", "en"], ids: [["####-#######-#"]], phone: from0(10, 11), postcode: four },
  IN: { languages: ["en", "hi"], ids: [["####_####_####", checks(india.aadhaar)], ["<[A-Z]{3}[ABCFGHJLPT][A-Z]\\d{4}[A-Z]>"]], phone: { ...from0(11), formats: ["<[6-9]\\d{4}>_#####"] }, accounts: [["<[A-Z]{4}0[A-Z\\d]{6}>"]], postcode: "###_###" },
  PK: { languages: ["en", "ur"], ids: [["#####-#######-#"]], phone: from0(10, 11), postcode: five },
  LK: { languages: ["en", "si"], ids: [["#########<[VX]>"]], phone: from0(10), postcode: five },
  IL: { languages: ["he"], ids: [["#########", checks(il.idnr)]], phone: from0(9, 10), postcode: "<\\d{5}(?:\\d{2})?>" },
  AE: { languages: ["ar", "en"], ids: [["784_####_#######_#"]], phone: from0(9, 10) },
  SA: { languages: ["ar"], ids: [["<[12]\\d{9}>", isLuhn]], phone: from0(9, 10), postcode: five },
  EG: { languages: ["ar"], ids: [["<[23]\\d{2}" + date + "\\d{7}>"]], phone: from0(10, 11), postcode: five },
  MA: { languages: ["ar", "fr"], phone: from0(10), postcode: five },
  ZA: { languages: ["en", "af"], ids: [["######_####_###", checks(za.idnr)]], phone: from0(10), postcode: four },
  NG: { languages: ["en"], phone: from0(10, 11), postcode: six },
  KE: { languages: ["en", "sw"], phone: from0(10), postcode: five },
  GH: { languages: ["en"], ids: [["GHA-#########-#"]], phone: from0(10), postcode: "AA-<\\d{3,4}>-####" },
  MU: { languages: ["en", "fr"], ids: [["A############X", checks(mu.nid)]], phone: { formats: ["<5\\d{3}> ####", "<[2-8]\\d{2}> ####"] }, postcode: five }
};

const names = new Intl.DisplayNames(["en-GB"], { type: "region" });
/** The countries to choose from, each `{ code, label }`. */
export const countryList = Object.keys(data).map(code => ({ code, label: names.of(code) })).sort((a, b) => a.label.localeCompare(b.label));
export const defaultCountries = ["NL"];
export const isCountry = code => Object.hasOwn(data, code);
/** What's known about these countries, see `data`, with their `code`. */
export const about = codes => codes.map(code => ({ code, ids: [], accounts: [], ...data[code] }));
