// The clear scam patterns, and only those: a poker room talks of hands, doubling up and DMs all day, and members warn each
// other about seed phrases. A sentence that warns is let through.
import { fold } from "./fold";

const SECRET = "(?:seed ?phrases?|seed words|recovery ?phrases?|recovery words|secret ?phrases?|mnemonic(?: phrase)?|private ?keys?|(?:12|24) words?(?: phrase)?)";
const YOUR = `(?:your|ur) (?:\\w+ ){0,2}${SECRET}`;

/** Asking for a key or phrase, offering to take one, "validate your wallet", and promises of profit. */
const CLAIMS = [
  `\\b(?:send|share|give|dm|message|provide|submit|post|drop) (?:(?:me|us|it|the|our) ){0,2}${YOUR}`,
  `\\b(?:send|share|give|dm|message|tell) (?:me|us) (?:(?:the|a) )?${SECRET}`,
  `\\b(?:enter|type|paste|verify|validate) ${YOUR} (?:here|below|to (?:claim|verify|validate|sync|rectify|receive|fix))\\b`,
  `\\b(?:whats|what is|i need|we need|i require|we require|i can take|we can take|i will take|we will take|i will collect|we will collect) ${YOUR}`,
  "\\b(?:validate|synchroni[sz]e|rectify) (?:your|ur) (?:\\w+ ){0,2}wallets?\\b",
  "\\bguaranteed (?:\\w+ ){0,2}(?:profits?|returns?|income|earnings)\\b",
  "\\b(?:profits?|returns?) (?:(?:is|are) )?guaranteed\\b",
  "\\b(?:double|triple|2x|3x|10x) (?:your|ur|any) (?:\\w+ )?(?:crypto|bitcoin|btc|eth|usdt|tel|investment|deposit)\\b",
].map((pattern) => new RegExp(pattern));

/** Telling people to write to support or an admin. Only as an instruction: "I will message the admin" is not one. */
const REDIRECT = new RegExp(
  "(?:^|\\b(?:please|pls|plz|kindly|just|you should|you need to|you have to|you must|for help|for assistance|for support) )" +
    "(?:dm|pm|inbox|message|text|contact|write(?: to)?|send (?:a )?(?:dm|pm|message) to) (?:(?:the|our|an|a|official) ){0,2}" +
    "(?:\\w*support\\w*|\\w*admins?|administrator|help ?desk|customer (?:care|service))\\b",
);

/** Before the match: the sentence speaks against it. "Don't worry" and the like do not. */
const WARNS = /\b(?:never|dont(?! (?:worry|hesitate|miss|forget|wait))|do not(?! (?:worry|hesitate|miss|forget|wait))|must not|should not|shouldnt|no one|nobody|not to|beware|avoid|scam\w*|(?:anyone|someone|anybody|somebody|whoever)(?: (?:who|that))? (?:asks?|asking|tells?|telling|wants?))\b/;
/** Right before it: "no guaranteed profit". */
const DENIED = /\b(?:no|not|without|no such thing as(?: a)?) $/;

function claims(part: string, pattern: RegExp): boolean {
  const found = pattern.exec(part);
  if (found === null) return false;
  const before = part.slice(0, found.index);
  return !WARNS.test(before) && !DENIED.test(before) && !/\bwith (?:nobody|no one)\b/.test(part.slice(found.index));
}

const words = (text: string): string => text.replace(/[^a-z0-9]+/g, " ").trim();

export function isScam(text: string): boolean {
  const sentences = fold(text).replace(/['’]/g, "").split(/[.!?;\n]+/);
  return sentences.some(
    (sentence) =>
      CLAIMS.some((pattern) => claims(words(sentence), pattern)) ||
      // An instruction may start after a comma. The words before it still count as a warning.
      sentence.split(",").some((_, i, parts) => {
        const before = words(parts.slice(0, i).join(" "));
        return !WARNS.test(before) && claims(words(parts[i] as string), REDIRECT);
      }),
  );
}
