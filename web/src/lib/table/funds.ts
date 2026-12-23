// What a player can bring to a table. Pure, and about money coming in only: nothing here limits a withdrawal.
import { GAS_MARGIN_WEI } from "../onboarding/steps";
import { displayUnit, showsChips } from "../unit";

/** What the wallet can deposit once the deposit's own gas is set aside. */
export const spendable = (wallet: bigint): bigint => (wallet > GAS_MARGIN_WEI ? wallet - GAS_MARGIN_WEI : 0n);

/** What the player could buy in with after a deposit. */
export const reach = ({ lobby, wallet }: { lobby: bigint; wallet: bigint }): bigint => lobby + spendable(wallet);

/** The amount the "Add" field starts from: twice the largest buy-in (a buy-in and a rebuy), but never more than the wallet can send. */
export function suggestedDeposit(maxBuyIn: bigint, wallet: bigint | null): bigint {
  const wanted = maxBuyIn * 2n;
  if (wallet === null) return wanted;
  const most = spendable(wallet);
  if (most >= wanted) return wanted;
  return showsChips() ? most - (most % displayUnit().weiPerUnit) : most;
}

/** How much more the player needs before this table's smallest buy-in is within reach; null while a balance is unknown. */
export function missingFor(minBuyIn: bigint, balances: { lobby: bigint | null; wallet: bigint | null }): bigint | null {
  const { lobby, wallet } = balances;
  if (lobby === null || wallet === null) return null;
  const have = reach({ lobby, wallet });
  return have >= minBuyIn ? 0n : minBuyIn - have;
}
