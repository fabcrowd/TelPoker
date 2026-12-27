// What a player can bring to a table. Pure, and about money coming in only: nothing here limits a withdrawal.
import { GAS_MARGIN_WEI } from "../onboarding/steps";
import { displayUnit, showsChips } from "../unit";
import { exactLabel, telText } from "./amounts";
import type { WalletBalanceRead } from "./txGuard";

/** What the wallet can deposit once the deposit's own gas is set aside. */
export const spendable = (wallet: bigint): bigint => (wallet > GAS_MARGIN_WEI ? wallet - GAS_MARGIN_WEI : 0n);

/**
 * For a deposit the wallet reports as rejected although the network shows the account can pay it: a wallet may refuse for lack of funds
 * and report that as the player's refusal, so this must read well to a player who did decline.
 */
export function walletRefusedMessage(shown: bigint, read: WalletBalanceRead, networkName: string): string {
  const amount = showsChips() ? `${exactLabel(shown)} (${telText(shown)} TEL)` : exactLabel(shown);
  const wayOut = `open your wallet's home screen, choose ${networkName}, pull down to refresh until it shows the TEL, and try again.`;
  if (read === "enough") {
    return `Nothing was sent. If your wallet said there are not enough funds: the network shows ${amount} in this account, which is enough. O${wayOut.slice(1)}`;
  }
  const fact =
    read === "lower"
      ? `Your wallet app read a different balance than the network, which shows ${amount} in this account, enough for this.`
      : `Your wallet app gave no balance, while the network shows ${amount} in this account, enough for this.`;
  return `Nothing was sent. ${fact} If your wallet said there are not enough funds, ${wayOut}`;
}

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
