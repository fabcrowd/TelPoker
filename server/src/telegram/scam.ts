// What scam texts in crypto groups sound like. A match is only reported to the admins (scamguard.ts), so the patterns are
// kept simple: a report on a harmless text costs little. A clause that warns or quotes is let through.
import { fold } from "./fold";

const SECRET = "(?:(?:(?:seed|recovery|secret) ?)?phrases?|seed words|recovery words|mnemonic|private ?keys?|(?:12|24) words?)";
const YOUR = `(?:your|ur) (?:\\w+ ){0,2}${SECRET}`;

/** Asking for a key or phrase, offering to take one, work on "your wallet", and promises of profit. */
const CLAIMS = [
  `\\b(?:send|share|give|dm|message|provide|submit|post|drop) (?:(?:me|us|it|the|our) ){0,2}${YOUR}`,
  `\\b(?:send|share|give|dm|message|tell) (?:me|us) (?:(?:the|a) )?${SECRET}`,
  `\\b(?:whats|what is|i need|we need|i require|we require|i can take|we can take|i will take|we will take|i will collect|we will collect) ${YOUR}`,
  "\\b(?:verify|validate|connect|import|enter|type|paste) (?:\\w+ ){0,3}(?:wallet|phrase|key)s?(?: \\w+){0,4}? (?:here|below|to (?:claim|unlock|restore|receive|verify|validate|sync|rectify|fix))\\b",
  "\\b(?:validate|synchroni[sz]e|rectify) (?:your|ur) (?:\\w+ ){0,2}wallets?\\b",
  "\\bwallet (?:rectification|validation|synchroni[sz]ation)\\b",
  "\\bguaranteed (?:\\w+ ){0,2}(?:profits?|returns?|income|earnings)\\b",
  "\\b(?:profits?|returns?) (?:(?:is|are) )?(?:100 )?guaranteed\\b",
  "\\b(?:double|triple|2x|3x|10x) (?:your|ur|any) (?:\\w+ )?(?:crypto|bitcoin|btc|eth|usdt|tel|investment|deposit)\\b",
].map((pattern) => new RegExp(pattern));

/** "Send 1 ETH, get 2 back": judged over a whole sentence, since a comma often stands in the middle. */
const DEAL = /\bsend (?:\d+ )+\w+ (?:and )?(?:get|receive) (?:\d+ )+(?:\w+ )?back\b/;

/** Telling people to write to support or an admin. Judged only beside the name of somebody who is neither. */
const REDIRECT = /\b(?:dm|pm|inbox|message|text|contact|write(?: to)?) (?:(?:the|our|an|a|official) ){0,2}(?:\w*support\w*|\w*admins?|administrator|help ?desk)\b/;

/** Before the match, in the same clause: it speaks against it, or repeats somebody else. */
const WARNS = /\b(?:never|no|not|dont|wont|cant|shouldnt|wouldnt|nobody|beware|avoid|scam\w*|says?|said|saying|(?:anyone|someone|anybody|somebody|whoever)(?: (?:who|that))? (?:asks?|asking|tells?|telling|wants?))\b/;

function claims(part: string, pattern: RegExp): boolean {
  // Underscores stay: "@wallet_support" is one word.
  const words = part.replace(/[^a-z0-9_]+/g, " ").trim();
  const found = pattern.exec(words);
  return found !== null && !WARNS.test(words.slice(0, found.index));
}

const namesStranger = (text: string, staff: ReadonlySet<string>): boolean =>
  [...text.normalize("NFKC").matchAll(/(?<![\w.])@(\w{4,32})/g)].some((m) => !staff.has((m[1] as string).toLowerCase()));

/** `staff`: the usernames of the group's admins and of this bot, in lower case. */
export function isScam(text: string, staff: ReadonlySet<string> = new Set()): boolean {
  const folded = fold(text).replace(/['’]/g, "");
  const patterns = namesStranger(text, staff) ? [...CLAIMS, REDIRECT] : CLAIMS;
  return (
    // A point, comma or colon before a digit belongs to a number.
    folded.split(/[!?;\n]|[.,:](?!\d)/).some((clause) => patterns.some((pattern) => claims(clause, pattern))) ||
    folded.split(/[!?;\n]|\.(?!\d)/).some((sentence) => claims(sentence, DEAL))
  );
}
