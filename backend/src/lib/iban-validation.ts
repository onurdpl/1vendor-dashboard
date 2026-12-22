/** ISO 13616 / ISO 7064 MOD97-10. Country patterns: Swift IBAN Registry
 * release 103 (Sep 2026), https://www.swift.com/sites/default/files/files/iban-registry_4.pdf
 * Structural validation only; never bank-account existence or ownership proof.
 * Registry changes require a reviewed data update, not runtime provider calls. */
const formats: Record<string, string> = {"AD":"AD2!n4!n4!n12!c","AE":"AE2!n3!n16!n","AL":"AL2!n8!n16!c","AT":"AT2!n5!n11!n","AZ":"AZ2!n4!a20!c","BA":"BA2!n3!n3!n8!n2!n","BE":"BE2!n3!n7!n2!n","BG":"BG2!n4!a4!n2!n8!c","BH":"BH2!n4!a14!c","BI":"BI2!n5!n5!n11!n2!n","BR":"BR2!n8!c5!n10!n1!c1!c","BY":"BY2!n4!c4!n16!c","CH":"CH2!n5!n12!c","CR":"CR2!n4!n14!n","CY":"CY2!n3!n5!n16!c","CZ":"CZ2!n4!n6!n10!n","DE":"DE2!n8!n10!n","DJ":"DJ2!n5!n5!n11!n2!n","DK":"DK2!n4!n9!n1!n","DO":"DO2!n4!c20!n","EE":"EE2!n2!n14!n","EG":"EG2!n4!n4!n17!n","ES":"ES2!n4!n4!n1!n1!n10!n","FI":"FI2!n3!n11!n","FK":"FK2!n2!a12!n","FO":"FO2!n4!n9!n1!n","FR":"FR2!n5!n5!n11!c2!n","GB":"GB2!n4!a6!n8!n","GE":"GE2!n2!a16!n","GI":"GI2!n4!a15!c","GL":"GL2!n4!n9!n1!n","GR":"GR2!n3!n4!n16!c","GT":"GT2!n4!c20!c","HN":"HN2!n4!a20!n","HR":"HR2!n7!n10!n","HU":"HU2!n3!n4!n1!n15!n1!n","IE":"IE2!n4!a6!n8!n","IL":"IL2!n3!n3!n13!n","IQ":"IQ2!n4!a3!n12!n","IS":"IS2!n4!n2!n6!n10!n","IT":"IT2!n1!a5!n5!n12!c","JO":"JO2!n4!a4!n18!c","KW":"KW2!n4!a22!c","KZ":"KZ2!n3!n13!c","LB":"LB2!n4!n20!c","LC":"LC2!n4!a24!c","LI":"LI2!n5!n12!c","LT":"LT2!n5!n11!n","LU":"LU2!n3!n13!c","LV":"LV2!n4!a13!c","LY":"LY2!n3!n3!n15!n","MC":"MC2!n5!n5!n11!c2!n","MD":"MD2!n2!c18!c","ME":"ME2!n3!n13!n2!n","MK":"MK2!n3!n10!c2!n","MN":"MN2!n4!n12!n","MR":"MR2!n5!n5!n11!n2!n","MT":"MT2!n4!a5!n18!c","MU":"MU2!n4!a2!n2!n12!n3!n3!a","NI":"NI2!n4!a20!n","NL":"NL2!n4!a10!n","NO":"NO2!n4!n6!n1!n","OM":"OM2!n3!n16!c","PK":"PK2!n4!a16!c","PL":"PL2!n8!n16!n","PS":"PS2!n4!a21!c","PT":"PT2!n4!n4!n11!n2!n","QA":"QA2!n4!a21!c","RO":"RO2!n4!a16!c","RS":"RS2!n3!n13!n2!n","RU":"RU2!n9!n5!n15!c","SA":"SA2!n2!n18!c","SC":"SC2!n4!a2!n2!n16!n3!a","SD":"SD2!n2!n12!n","SE":"SE2!n3!n16!n1!n","SI":"SI2!n5!n8!n2!n","SK":"SK2!n4!n6!n10!n","SM":"SM2!n1!a5!n5!n12!c","SO":"SO2!n4!n3!n12!n","ST":"ST2!n4!n4!n11!n2!n","SV":"SV2!n4!a20!n","TL":"TL2!n3!n14!n2!n","TN":"TN2!n2!n3!n13!n2!n","TR":"TR2!n5!n1!n16!c","UA":"UA2!n6!n19!c","VA":"VA2!n3!n15!n","VG":"VG2!n4!a16!n","XK":"XK2!n4!n10!n2!n","YE":"YE2!n4!a4!n18!c"};

export function normalizeIban(value: string): string {
  return value.replace(/\s/g, '').toUpperCase();
}

export function requireValidIban(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('BANK_IBAN_REQUIRED');
  if (!/^[A-Za-z0-9\s]+$/.test(value)) throw new Error('BANK_IBAN_INVALID');
  const iban = normalizeIban(value);
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]+$/.test(iban)) throw new Error('BANK_IBAN_INVALID');
  if (Number(iban.slice(2, 4)) < 2 || Number(iban.slice(2, 4)) > 98) throw new Error('BANK_IBAN_INVALID');
  const format = formats[iban.slice(0, 2)];
  if (!format) throw new Error('BANK_IBAN_INVALID');
  const pattern = format.slice(2).replace(/(\d+)!([nac])/g, (_m, n: string, c: string) =>
    `${c === 'n' ? '[0-9]' : c === 'a' ? '[A-Z]' : '[A-Z0-9]'}{${n}}`);
  if (!new RegExp(`^${iban.slice(0, 2)}${pattern}$`).test(iban)) throw new Error('BANK_IBAN_INVALID');
  let remainder = 0;
  for (const char of iban.slice(4) + iban.slice(0, 4)) {
    const digits = char >= 'A' && char <= 'Z' ? String(char.charCodeAt(0) - 55) : char;
    for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  if (remainder !== 1) throw new Error('BANK_IBAN_INVALID');
  return iban;
}
