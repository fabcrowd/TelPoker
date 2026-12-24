// The display unit of the chain the tables run on. It is a fact of the deployment, not of a component, so the amount
// helpers read it from here: the layout sets it before anything that formats an amount renders.
import { displayUnitFor, TEL_DECIMALS, type DisplayUnit } from "@telcoinpoker/shared";

const ONE_TEL = 10n ** BigInt(TEL_DECIMALS);
let tableChain: number | null = null;

/** Null is "not known", which reads as TEL. */
export function setDisplayChain(chainId: number | null): void {
  tableChain = chainId;
}

export const displayChainKnown = (): boolean => tableChain !== null;

export const displayUnit = (): DisplayUnit => displayUnitFor(tableChain);

/** True while amounts are shown in something else than TEL, which is what a wallet shows. */
export const showsChips = (): boolean => displayUnit().weiPerUnit !== ONE_TEL;

export const unitName = (): string => displayUnit().namePlural;
