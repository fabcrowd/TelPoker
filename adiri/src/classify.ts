// Narrow classification of feature outcomes. Anything that is not clearly a feature answer is "unclassified" and the
// test fails, so a network error, a rate limit, insufficient funds or a timeout can never be pinned as a feature.

export type Classified = "enforced" | "accepted" | "unclassified";

export type Eip170Observation =
  | { kind: "mined"; status: "success" | "reverted"; deployedBytes: number }
  | { kind: "error"; message: string };

const CODE_SIZE_ERROR = /\b(max(imum)? )?code ?size\b|max_code_size|contract size limit/i;

/** EIP-170 counts as enforced only for a reverted receipt of that deployment, or an RPC error naming the code size. */
export function classifyEip170(observation: Eip170Observation, oversizedBytes: number): Classified {
  if (observation.kind === "error") return CODE_SIZE_ERROR.test(observation.message) ? "enforced" : "unclassified";
  if (observation.status === "reverted") return "enforced";
  return observation.deployedBytes >= oversizedBytes ? "accepted" : "unclassified";
}

export type GapClassification = "rejected" | "unclassified";

const NONCE_GAP = /nonce[^.]*(too high|gap|not next|higher than)|(too high|gap|not next)[^.]*nonce/i;
const NONCE_LOW = /nonce[^.]*too low|already known|replacement/i;

/** A gapped nonce counts as rejected only for an error message that names the nonce as too high, a gap or not the next one. */
export function classifyGapError(message: string): GapClassification {
  return NONCE_GAP.test(message) && !NONCE_LOW.test(message) ? "rejected" : "unclassified";
}

export type DelegationClassification = "unsupported" | "unclassified";

const TX_TYPE_UNSUPPORTED =
  /((unsupported|invalid|unknown|not supported)[^.]*(transaction|tx) type)|((transaction|tx) type[^.]*(not supported|unsupported|invalid|unknown))|(authorization ?list[^.]*(not supported|unsupported|disabled))|((not supported|unsupported)[^.]*authorization ?list)/i;

/** EIP-7702 counts as unsupported only for an error that names the transaction type or the authorization list. */
export function classifyDelegationError(message: string): DelegationClassification {
  return TX_TYPE_UNSUPPORTED.test(message) ? "unsupported" : "unclassified";
}
