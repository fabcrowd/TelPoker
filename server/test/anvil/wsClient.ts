// A scripted WebSocket player: proves its session key, signs seeds and relayed calls, plays random legal actions.
import { randomBytes } from "node:crypto";
import {
  actionTypedData,
  encodeBuyInArgs,
  encodeLeaveArgs,
  handLedgerAbi,
  pokerDomain,
  relayedCallTypedData,
  seedTypedData,
  type ClientMessage,
  type LegalView,
  type PublicTableState,
  type ServerMessage,
} from "@telcoinpoker/shared";
import { bytesToHex, getAbiItem, toFunctionSelector, type Address, type Hex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import WebSocket from "ws";

const TABLE = 1;
const DEADLINE_SECONDS = 3600;
const buyInSelector = toFunctionSelector(getAbiItem({ abi: handLedgerAbi, name: "buyIn" }));
const leaveSelector = toFunctionSelector(getAbiItem({ abi: handLedgerAbi, name: "requestLeave" }));

export class WsClient {
  readonly inbox: ServerMessage[] = [];
  state: PublicTableState | null = null;
  authed = false;
  seat = -1;
  holes = 0;
  errors: string[] = [];
  /** Set: every seed is sent with its signature rewritten first, then with the signature as signed. */
  rewriteSeedSignature: ((signature: Hex) => Hex) | null = null;
  readonly #answered = new Set<string>();
  #socket: WebSocket | null = null;
  /** The table this player watches and plays at. */
  table = TABLE;
  /** How this player picks a move. */
  move: (legal: LegalView) => { action: 0 | 1 | 2 | 3; amount: bigint } = randomMove;

  constructor(
    readonly name: string,
    readonly owner: PrivateKeyAccount,
    readonly session: PrivateKeyAccount,
    private readonly url: string,
    private readonly origin: string,
    private readonly chainId: number,
    private readonly ledger: Address,
  ) {}

  open(): void {
    const socket = new WebSocket(this.url, { origin: this.origin });
    this.#socket = socket;
    socket.on("message", (data) => {
      const msg = JSON.parse(data.toString()) as ServerMessage;
      this.inbox.push(msg);
      void this.#handle(msg).catch((error: unknown) => this.errors.push(`client: ${String(error)}`));
    });
  }

  close(): void {
    this.#socket?.close();
  }

  send(msg: ClientMessage): void {
    this.#send(msg);
  }

  #send(msg: ClientMessage | Record<string, unknown>): void {
    this.#socket?.send(JSON.stringify(msg));
  }

  async #handle(msg: ServerMessage): Promise<void> {
    const domain = pokerDomain(this.chainId, this.ledger);
    switch (msg.type) {
      case "hello":
        this.#send({ type: "auth", owner: this.owner.address, signature: await this.session.signMessage({ message: msg.authMessage }) });
        return;
      case "authed":
        this.authed = true;
        this.#send({ type: "watch", table: this.table });
        return;
      case "hole":
        this.holes += 1;
        return;
      case "error":
        this.errors.push(`${msg.code}: ${msg.message}`);
        return;
      case "seedRequest": {
        const playerSeed = bytesToHex(randomBytes(32));
        const signature = await this.session.signTypedData(seedTypedData(domain, { table: this.table, handId: BigInt(msg.handId), seat: msg.seat, playerSeed }));
        const seed = { type: "seed", table: this.table, handId: msg.handId, seat: msg.seat, playerSeed };
        if (this.rewriteSeedSignature !== null) this.#send({ ...seed, signature: this.rewriteSeedSignature(signature) });
        this.#send({ ...seed, signature });
        return;
      }
      case "state":
        this.state = msg.state;
        await this.#maybeAct(msg.state);
        return;
      default:
    }
  }

  async #maybeAct(state: PublicTableState): Promise<void> {
    const turn = state.hand?.turn;
    if (!turn || turn.seat !== this.seat || this.seat < 0) return;
    const id = `${state.hand?.handId}:${turn.seq}`;
    if (this.#answered.has(id)) return;
    this.#answered.add(id);
    const { action, amount } = this.move(turn.legal);
    const deadline = Math.floor(Date.now() / 1000) + DEADLINE_SECONDS;
    const handId = state.hand?.handId ?? "0";
    const signature = await this.session.signTypedData(
      actionTypedData(pokerDomain(this.chainId, this.ledger), { table: this.table, handId: BigInt(handId), seq: turn.seq, action, amount, deadline: BigInt(deadline) }),
    );
    this.#send({ type: "action", table: this.table, handId, seq: turn.seq, action, amount: amount.toString(), deadline, signature });
  }

  async buyIn(seat: number, amount: bigint): Promise<void> {
    this.seat = seat;
    const nonce = BigInt(bytesToHex(randomBytes(16)));
    const deadline = Math.floor(Date.now() / 1000) + DEADLINE_SECONDS;
    const signature = await this.session.signTypedData(
      relayedCallTypedData(pokerDomain(this.chainId, this.ledger), {
        player: this.owner.address,
        call: buyInSelector as Hex,
        args: encodeBuyInArgs(this.table, seat, amount),
        nonce,
        deadline: BigInt(deadline),
      }),
    );
    this.#send({ type: "buyIn", table: this.table, seat, amount: amount.toString(), nonce: nonce.toString(), deadline, signature });
  }

  async leave(): Promise<void> {
    const nonce = BigInt(bytesToHex(randomBytes(16)));
    const deadline = Math.floor(Date.now() / 1000) + DEADLINE_SECONDS;
    const signature = await this.session.signTypedData(
      relayedCallTypedData(pokerDomain(this.chainId, this.ledger), {
        player: this.owner.address,
        call: leaveSelector as Hex,
        args: encodeLeaveArgs(this.table),
        nonce,
        deadline: BigInt(deadline),
      }),
    );
    this.#send({ type: "leave", table: this.table, nonce: nonce.toString(), deadline, signature });
  }
}

/**
 * The highest total a scripted player raises to in one betting round: ten big blinds of the test table (0.02), a tenth of its buy-in (2).
 * Without it three raises in a row reach all-in, because each may triple the one before; a player then goes broke within two hands
 * about every second run, and a table left with one seat never plays the hands the test waits for.
 */
const RAISE_CEILING = 200_000_000_000_000_000n;

/** Mostly passive, and no raise above `RAISE_CEILING`, so nobody busts inside a handful of hands; raises stay within three minimum raises. */
function randomMove(legal: LegalView): { action: 0 | 1 | 2 | 3; amount: bigint } {
  const r = Math.random();
  const passive = legal.check ? { action: 1 as const, amount: 0n } : legal.call !== null ? { action: 2 as const, amount: 0n } : { action: 0 as const, amount: 0n };
  if (legal.call !== null && r < 0.12) return { action: 0, amount: 0n };
  if (r < 0.8 || legal.raiseMin === null || legal.raiseMax === null) return passive;
  const min = BigInt(legal.raiseMin);
  if (min > RAISE_CEILING) return passive;
  const max = BigInt(legal.raiseMax) < RAISE_CEILING ? BigInt(legal.raiseMax) : RAISE_CEILING;
  const cap = min * 3n < max ? min * 3n : max;
  const span = cap - min;
  const pick = span === 0n ? min : min + BigInt(Math.floor(Math.random() * Number(span / 1_000_000_000n + 1n))) * 1_000_000_000n;
  return { action: 3, amount: pick > cap ? cap : pick };
}
