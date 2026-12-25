// The personalities themselves are in @telcoinpoker/shared; choosing one by address needs Node's hash, so it stays here.
import { createHash } from "node:crypto";
import { PERSONAS, type Persona, type PersonaName } from "@telcoinpoker/shared";

export { PERSONAS, type Persona, type PersonaName } from "@telcoinpoker/shared";

const TYPES: readonly PersonaName[] = ["nit", "tag", "lag", "station"];
/** A bot's parameters differ from its type's by at most this share either way. */
const JITTER = 0.05;

/** The type and the small differences of one bot, from a hash of its address: the same address, the same personality. */
export function personaFor(address: string): Persona {
  const hash = createHash("sha256").update(address.toLowerCase()).digest();
  const base = PERSONAS[TYPES[(hash[0] as number) % TYPES.length] as PersonaName];
  let next = 1;
  const vary = (value: number): number => value * (1 + JITTER * ((hash[next++ % hash.length] as number) / 127.5 - 1));
  const { UTG, HJ, CO, BTN, SB } = base.opens;
  return {
    ...base,
    opens: { UTG: vary(UTG), HJ: vary(HJ), CO: vary(CO), BTN: vary(BTN), SB: vary(SB) },
    limp: vary(base.limp), callRaise: vary(base.callRaise), limpCall: vary(base.limpCall), threeBet: vary(base.threeBet),
    bluffThreeBet: vary(base.bluffThreeBet), foldTo3Bet: vary(base.foldTo3Bet), stackOff: vary(base.stackOff), cbet: vary(base.cbet),
    barrel: vary(base.barrel), bluff: vary(base.bluff), semiBluff: vary(base.semiBluff), aggression: vary(base.aggression),
    callDown: vary(base.callDown), slowPlay: vary(base.slowPlay), openBb: vary(base.openBb),
    tempo: Math.min(1.25, Math.max(0.8, vary(base.tempo) + ((hash[31] as number) / 255 - 0.5) * 0.2)),
  };
}
