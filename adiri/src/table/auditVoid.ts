import type { Address } from "viem";
import type { AuditInput, AuditSummary } from "./auditTypes.js";

/** HandLedger's VOID_FORCE_EXIT. */
export const VOID_FORCE_EXIT = 4;

/**
 * The HandVoided reasons of HandLedger (VOID_*) that can be accepted at all, because they can be a liveness outcome:
 *  1 VOID_STALL: a stalled hand (for example the seed never arrived) voided after its timeout; every chip is refunded.
 *  4 VOID_FORCE_EXIT: a player's exit from a stalled hand; the contract returns every chip.
 * Refused: 2 VOID_BOARD and 3 VOID_HOLE (the revealed seed does not match the dealt board or hole commitments: a dealer fault).
 * Any unknown code is refused too.
 */
const ALLOWED_VOID_REASONS: readonly number[] = [1, VOID_FORCE_EXIT];

export function isAllowedVoidReason(reason: number): boolean {
  return ALLOWED_VOID_REASONS.includes(reason);
}

/**
 * Voids that an open table on the real chain accepts, in this session and in the earlier ones: an outside wallet can stall a hand
 * (a tab closed in the seed round), and the void that follows is the contract working as designed. All three must hold, from the chain's events:
 * the hand has no HandStarted (after it a void is possible only while the contract waits on the relayer, never on a player),
 * the reason is an allowed one (stall or force exit, never a dealer fault), and at least one owner in
 * HandOpened is none of the run's own addresses. Accepting it is safe: the replay, the fee rules, the stack links and the
 * deadline rule still check that every chip and the fee went back and that the void was not early.
 * The one exception: a stall or force-exit void of an earlier session that fails this rule, but that a failed results file of
 * the run already reported as a problem (`expected.judgedVoids`), is listed with that file instead of failing every later session.
 */
export function toleratedVoids(input: AuditInput): AuditSummary["toleratedVoids"] {
  const rule = input.expected.outsiderVoids;
  const a = input.addresses;
  const own = new Set([...(rule?.ownAddresses ?? []), ...a.players, a.relayer, a.operator, a.treasury].map((x) => x.toLowerCase()));
  return input.logs.flatMap((log) => {
    const reason = Number(log.args.reason);
    if (log.name !== "HandVoided" || !isAllowedVoidReason(reason)) return [];
    const handId = String(log.args.handId);
    const started = input.logs.some((l) => l.name === "HandStarted" && l.args.handId === log.args.handId);
    const opened = input.logs.find((l) => l.name === "HandOpened" && l.args.handId === log.args.handId);
    const outsideOwners = ((opened?.args.owners as readonly Address[] | undefined) ?? []).filter((o) => !own.has(o.toLowerCase()));
    if (rule !== undefined && !started && outsideOwners.length > 0) return [{ handId, reason, outsideOwners }];
    const judged = log.blockNumber < (input.session?.startBlock ?? 0n) ? input.expected.judgedVoids?.[handId] : undefined;
    return judged?.reason === reason ? [{ handId, reason, outsideOwners, judgedIn: judged.file }] : [];
  });
}

/**
 * An expected voided hand must be voided for the reason the caller expects, not just be voided. A hand voided by a force
 * exit must also be followed, in the same transaction, by a SeatPaid event: the force-exiting seat is paid its stack and refund.
 */
export function voidReasonProblems(input: AuditInput): string[] {
  const problems: string[] = [];
  const expected = input.expected.voidReasons ?? {};
  for (const [id, reason] of Object.entries(expected)) {
    const voided = input.logs.find((l) => l.name === "HandVoided" && String(l.args.handId) === id);
    if (voided === undefined) {
      problems.push(`hand ${id}: expected to be voided for reason ${reason}, but no HandVoided event exists`);
      continue;
    }
    if (Number(voided.args.reason) !== reason) {
      problems.push(`hand ${id}: voided for reason ${String(voided.args.reason)}, expected ${reason}`);
      continue;
    }
    if (reason !== VOID_FORCE_EXIT) continue;
    const paid = input.logs.some((l) => l.name === "SeatPaid" && l.txHash === voided.txHash && l.logIndex > voided.logIndex);
    if (!paid) problems.push(`hand ${id}: voided by a force exit, but no SeatPaid event follows it in the same transaction`);
  }
  return problems;
}
