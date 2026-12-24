// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {TableVault} from "./TableVault.sol";
import {SigLib} from "./SigLib.sol";
import {HandEvaluator, DeckLib, PotMath} from "./HandEvaluator.sol";

/// @title HandLedger
/// @notice TESTNET SLICE v0 (PLAN 3.12). Not audited, not for mainnet.
/// @dev Runs the hands of every table. The contract, not the operator, decides winners: `settle` takes only the
///      revealed server seed, re-derives the deck and ranks the hands. It is also the EIP-712 verifying contract
///      for every signed message of the slice.
contract HandLedger is TableVault {
    uint8 internal constant NONE = 0;
    uint8 internal constant OPENED = 1;
    uint8 internal constant BLINDS = 2;
    uint8 internal constant AWAIT_DEAL = 3;
    uint8 internal constant BETTING = 4;
    uint8 internal constant AWAIT_SETTLE = 5;
    uint8 internal constant SETTLED = 6;
    uint8 internal constant VOIDED = 7;
    uint8 internal constant NO_ACTOR = 255;

    /// @dev Reasons carried by HandVoided.
    uint8 internal constant VOID_STALL = 1;
    uint8 internal constant VOID_BOARD = 2;
    uint8 internal constant VOID_HOLE = 3;
    uint8 internal constant VOID_FORCE_EXIT = 4;

    bytes32 private constant ACTION_TYPEHASH =
        keccak256("Action(uint32 table,uint64 handId,uint32 seq,uint8 action,uint128 amount,uint64 deadline)");
    bytes32 private constant SEED_TYPEHASH =
        keccak256("Seed(uint32 table,uint64 handId,uint8 seat,bytes32 playerSeed)");

    /// @dev One snapshot position. `committed` is the whole-hand commitment, `street` the current street's.
    struct Pos {
        address key;
        uint8 seat;
        uint128 committed;
        uint128 street;
    }

    struct Hand {
        uint8 phase;
        uint8 n;
        uint8 button;
        uint8 toAct;
        uint8 nextStreet;
        uint8 blinds;
        uint8 boardCount;
        uint16 foldedMask;
        uint16 actedMask;
        uint32 table;
        uint32 nextSeq;
        uint64 lastProgress;
        uint128 betToMatch;
        uint128 lastRaise;
        uint40 board;
        uint128 fee;
        bytes32 seedHash;
        bytes32 commitHash;
        Pos[] pos;
        bytes32[] seeds;
    }

    struct Snapshot {
        uint8[] seats;
        address[] owners;
        address[] keys;
        uint128[] stacks;
        uint16 mask;
    }

    mapping(uint64 => Hand) internal hands;
    mapping(bytes32 => bool) internal seedHashUsed;

    /// @notice A hand was opened with its snapshot (seats ascending, with owners, session keys and stacks).
    event HandOpened(
        uint32 indexed table,
        uint64 indexed handId,
        bytes32 seedHash,
        uint8 buttonSeat,
        uint8[] seats,
        address[] owners,
        address[] keys,
        uint128[] stacks
    );
    /// @notice The hand fee was debited from the stack of each of `seats` dealt-in seats and is held for the hand.
    event HandFeeCharged(uint64 indexed handId, uint256 feePerSeat, uint8 seats);
    /// @notice A voided hand returned the held fee to each of `seats` dealt-in seats (with their other chips).
    event HandFeeRefunded(uint64 indexed handId, uint256 feePerSeat, uint8 seats);
    /// @notice The player seeds were accepted (snapshot order).
    event HandStarted(uint64 indexed handId, bytes32[] playerSeeds);
    /// @notice A blind was posted; kind 0 small, 1 big; `amount` is what was actually posted.
    event BlindPosted(uint64 indexed handId, uint8 seat, uint8 kind, uint128 amount);
    /// @notice A street was dealt: street 0 carries abi.encode(bytes32[] commitments), others the card bytes.
    event StreetDealt(uint64 indexed handId, uint8 street, bytes data);
    /// @notice An action was applied. `amount` is the signed field, `moved` the chips that left the stack.
    event Acted(
        uint64 indexed handId, uint32 seq, uint8 seat, uint8 action, uint128 amount, uint128 moved, bool timedOut
    );
    /// @notice A hand was settled; payouts are per snapshot position and include any uncalled part.
    event HandSettled(uint64 indexed handId, bytes32 serverSeed, uint128 rake, uint128 uncalled, uint128[] payouts);
    /// @notice A hand was voided; refunds are per snapshot position. Reason 1 stall, 2 board, 3 hole, 4 forceExit.
    event HandVoided(uint64 indexed handId, uint8 reason, uint128[] refunds);

    error NotInHand();
    error UnknownHand();
    error HandExists();
    error SeedHashUsed();
    error HandAlreadyOpen();
    error PausedError();
    error NotEnoughPlayers();
    error BadPhase();
    error BadSeedCount();
    error BadSeedSignature(uint256 position);
    error WrongBlindSeat();
    error BadStreet();
    error BadCards();
    error BadHoleCommitments();
    error NotYourSeat();
    error IllegalAction();
    error TooEarly();
    error BadSeed();
    error NotVoidable();
    error NotLeaving();

    /// @param operator_ The operator address.
    /// @param vault_ The player vault.
    /// @param treasury_ The rake treasury.
    constructor(address operator_, address vault_, address treasury_) TableVault(operator_, vault_, treasury_) {}

    // ------------------------------------------------------------------ hand lifecycle (relayer)

    /// @notice Commits `seedHash` and snapshots the seated, non-leaving seats that hold chips and a valid session key.
    /// @dev Refused while the vault is paused, while another hand is open at the table, for a used handId or seedHash.
    function openHand(uint32 table, uint64 handId, bytes32 seedHash) external onlyRelayer(table) {
        Table storage t = tables[table];
        if (vault.paused()) revert PausedError();
        if (handId == 0 || hands[handId].phase != NONE) revert HandExists();
        if (seedHash == bytes32(0) || seedHashUsed[seedHash]) revert SeedHashUsed();
        if (t.openHand != 0) revert HandAlreadyOpen();
        Snapshot memory snap = _snapshot(t);
        uint256 n = snap.seats.length;
        if (n < 2) revert NotEnoughPlayers();
        seedHashUsed[seedHash] = true;

        uint8 prev = t.lastButtonPlus1;
        uint8 button;
        for (uint256 i = 0; i < n; i++) {
            if (snap.seats[i] + 1 > prev) {
                button = uint8(i);
                break;
            }
        }
        Hand storage h = hands[handId];
        h.phase = OPENED;
        h.n = uint8(n);
        h.button = button;
        h.toAct = NO_ACTOR;
        h.table = table;
        h.lastProgress = uint64(block.timestamp);
        h.seedHash = seedHash;
        for (uint256 i = 0; i < n; i++) {
            h.pos.push(Pos(snap.keys[i], snap.seats[i], 0, 0));
        }
        t.openHand = handId;
        t.snapMask = snap.mask;
        t.lastButtonPlus1 = snap.seats[button] + 1;
        emit HandOpened(table, handId, seedHash, snap.seats[button], snap.seats, snap.owners, snap.keys, snap.stacks);
    }

    /// @notice Accepts one signed seed per snapshot seat, in snapshot order. Moves the hand to Blinds.
    /// @param seedSigs Each seed signed `Seed(table, handId, seat, playerSeed)` by that seat's snapshot key.
    function startHand(uint64 handId, bytes32[] calldata playerSeeds, bytes[] calldata seedSigs) external {
        Hand storage h = _hand(handId);
        _onlyRelayer(h);
        if (h.phase != OPENED) revert BadPhase();
        uint256 n = h.n;
        if (playerSeeds.length != n || seedSigs.length != n) revert BadSeedCount();
        for (uint256 i = 0; i < n; i++) {
            Pos storage p = h.pos[i];
            bytes32 sh = keccak256(abi.encode(SEED_TYPEHASH, h.table, handId, p.seat, playerSeeds[i]));
            if (SigLib.recover(_digest(sh), seedSigs[i]) != p.key) revert BadSeedSignature(i);
        }
        h.seeds = playerSeeds;
        h.phase = BLINDS;
        h.lastProgress = uint64(block.timestamp);
        emit HandStarted(handId, playerSeeds);
        Table storage t = tables[h.table];
        uint256 fee = t.cfg.handFee;
        if (fee > 0) {
            // openHand only snapshots seats whose stack is above the fee, so this cannot underflow.
            for (uint256 i = 0; i < n; i++) {
                t.seats[h.pos[i].seat].stack -= uint128(fee);
            }
            h.fee = uint128(fee);
            emit HandFeeCharged(handId, fee, uint8(n));
        }
    }

    /// @notice Posts the next blind: first the small, then the big. `seat` must be the table seat that owes it.
    function postBlind(uint64 handId, uint8 seat) external {
        Hand storage h = _hand(handId);
        _onlyRelayer(h);
        if (h.phase != BLINDS) revert BadPhase();
        uint8 n = h.n;
        bool small = h.blinds == 0;
        uint8 sb = n == 2 ? h.button : (h.button + 1) % n;
        uint8 idx = small ? sb : (sb + 1) % n;
        Pos storage p = h.pos[idx];
        if (p.seat != seat) revert WrongBlindSeat();
        Table storage t = tables[h.table];
        TableConfig storage c = t.cfg;
        uint128 blind = small ? c.smallBlind : c.bigBlind;
        Seat storage s = t.seats[seat];
        uint128 amount = blind < s.stack ? blind : s.stack;
        s.stack -= amount;
        p.committed += amount;
        p.street += amount;
        h.blinds++;
        h.lastProgress = uint64(block.timestamp);
        if (!small) {
            h.phase = AWAIT_DEAL;
            h.betToMatch = c.bigBlind;
            h.lastRaise = c.bigBlind;
        }
        emit BlindPosted(handId, seat, small ? 0 : 1, amount);
    }

    /// @notice Posts a street: 0 hole commitments (abi.encode(bytes32[])), 1 the flop (3 card bytes), 2 and 3 one card.
    function dealStreet(uint64 handId, uint8 street, bytes calldata data) external {
        Hand storage h = _hand(handId);
        _onlyRelayer(h);
        if (h.phase != AWAIT_DEAL) revert BadPhase();
        if (street != h.nextStreet) revert BadStreet();
        if (street == 0) {
            bytes32[] memory commitments = abi.decode(data, (bytes32[]));
            if (commitments.length != h.n) revert BadHoleCommitments();
            h.commitHash = keccak256(abi.encodePacked(commitments));
        } else {
            if (data.length != (street == 1 ? 3 : 1)) revert BadCards();
            uint40 packed = h.board;
            uint8 count = h.boardCount;
            for (uint256 i = 0; i < data.length; i++) {
                packed |= uint40(uint8(data[i])) << uint40(8 * (count + i));
            }
            h.board = packed;
            h.boardCount = count + uint8(data.length);
        }
        h.nextStreet = street + 1;
        h.lastProgress = uint64(block.timestamp);
        emit StreetDealt(handId, street, data);
        _advance(h, street == 0 ? _bigBlindPos(h) : h.button);
    }

    /// @notice Applies the seat to act's signed action. Relayer only.
    /// @return applied False (and nothing else) when `seq` is not the next one.
    function act(uint64 handId, uint32 seq, uint8 action, uint128 amount, uint64 deadline, bytes calldata sig)
        external
        returns (bool applied)
    {
        Hand storage h = _hand(handId);
        _onlyRelayer(h);
        return _act(h, handId, seq, action, amount, deadline, sig, false);
    }

    /// @notice The acting seat's owner submits its own signed action (censorship fallback).
    /// @return applied False (and nothing else) when `seq` is not the next one.
    function actDirect(uint64 handId, uint32 seq, uint8 action, uint128 amount, uint64 deadline, bytes calldata sig)
        external
        returns (bool applied)
    {
        return _act(_hand(handId), handId, seq, action, amount, deadline, sig, true);
    }

    /// @notice Reveals the server seed. The contract derives the deck, checks every post, ranks and pays.
    /// @dev A board or hole commitment that differs from the deck voids the hand and refunds everything.
    function settle(uint64 handId, bytes32 serverSeed) external {
        Hand storage h = _hand(handId);
        _onlyRelayer(h);
        if (h.phase != AWAIT_SETTLE) revert BadPhase();
        if (keccak256(abi.encodePacked(serverSeed)) != h.seedHash) revert BadSeed();
        uint256 n = h.n;
        uint8[52] memory deck = DeckLib.deriveDeck(serverSeed, h.seeds);
        for (uint256 k = 0; k < h.boardCount; k++) {
            if (uint8(h.board >> (8 * k)) != deck[2 * n + k]) {
                _void(handId, h, VOID_BOARD);
                return;
            }
        }
        bytes32[] memory fresh = new bytes32[](n);
        for (uint256 i = 0; i < n; i++) {
            fresh[i] = DeckLib.holeCommitment(handId, h.pos[i].seat, deck[2 * i], deck[2 * i + 1], serverSeed);
        }
        if (keccak256(abi.encodePacked(fresh)) != h.commitHash) {
            _void(handId, h, VOID_HOLE);
            return;
        }

        uint128[] memory committed = new uint128[](n);
        for (uint256 i = 0; i < n; i++) {
            committed[i] = h.pos[i].committed;
        }
        TableConfig storage c = tables[h.table].cfg;
        (uint128[] memory payouts, uint128 rake, uint128 uncalled) = PotMath.compute(
            committed, h.foldedMask, _scores(h, deck), c.rakeBps, c.rakeCap, h.boardCount >= 3
        );
        Table storage t = tables[h.table];
        for (uint256 i = 0; i < n; i++) {
            t.seats[h.pos[i].seat].stack += payouts[i];
        }
        t.unswept += rake;
        t.unclaimedFees += uint256(h.fee) * n;
        emit HandSettled(handId, serverSeed, rake, uncalled, payouts);
        _finish(h, SETTLED);
    }

    // ------------------------------------------------------------------ open to others

    /// @notice Moves a stalled Betting hand on: checks when a check is legal, folds otherwise, for the seat to act.
    /// @dev Allowed once `block.timestamp >= lastProgress + actTimeout` (seconds, boundary inclusive: one second
    ///      earlier reverts), or at once when that seat asked to leave. Never counts blocks.
    function timeout(uint64 handId) external {
        Hand storage h = _hand(handId);
        if (h.phase != BETTING) revert BadPhase();
        Table storage t = tables[h.table];
        Pos storage p = h.pos[h.toAct];
        if (!t.seats[p.seat].leaving && block.timestamp < uint256(h.lastProgress) + t.cfg.actTimeout) revert TooEarly();
        _execute(h, handId, p.street >= h.betToMatch ? 1 : 0, 0, true);
    }

    /// @notice Voids a stalled hand and refunds every committed chip. Open to anyone.
    /// @dev Allowed in Opened once `block.timestamp >= lastProgress + seedTimeout`, and in Blinds, AwaitDeal or
    ///      AwaitSettle once `block.timestamp >= lastProgress + settleTimeout` (seconds, boundary inclusive).
    ///      Refused in Betting. Every chip, including the hand fee, goes back to its seat.
    function voidHand(uint64 handId) external {
        Hand storage h = _hand(handId);
        if (!_voidable(h)) revert NotVoidable();
        _void(handId, h, VOID_STALL);
    }

    /// @notice A seat owner with a pending leave request voids the stalled open hand and is paid.
    /// @dev Needs the same elapsed wait as `voidHand`, so a losing seat cannot escape a hand the operator is settling.
    function forceExit(uint32 table) external {
        Table storage t = tables[table];
        uint8 sp = t.seatPlusOne[msg.sender];
        if (sp == 0) revert NotSeated();
        if (!t.seats[sp - 1].leaving) revert NotLeaving();
        uint64 handId = t.openHand;
        if (handId == 0) revert NotInHand();
        Hand storage h = hands[handId];
        if (!_voidable(h)) revert NotVoidable();
        _void(handId, h, VOID_FORCE_EXIT);
    }

    // ------------------------------------------------------------------ views

    /// @notice Live state of a hand. `toAct` is a snapshot position (255 when none); arrays are per position.
    function handView(uint64 handId)
        external
        view
        returns (
            uint8 phase,
            uint32 table,
            uint8 toAct,
            uint128 betToMatch,
            uint32 nextSeq,
            uint128[] memory stacks,
            uint128[] memory committed,
            uint16 foldedMask,
            uint8 boardCount
        )
    {
        Hand storage h = hands[handId];
        uint256 n = h.pos.length;
        stacks = new uint128[](n);
        committed = new uint128[](n);
        Table storage t = tables[h.table];
        for (uint256 i = 0; i < n; i++) {
            stacks[i] = t.seats[h.pos[i].seat].stack;
            committed[i] = h.pos[i].committed;
        }
        return (h.phase, h.table, h.toAct, h.betToMatch, h.nextSeq, stacks, committed, h.foldedMask, h.boardCount);
    }

    /// @notice The hand fee charged per dealt-in seat in this hand (0 before `startHand` and when the table has none).
    function handFeeOf(uint64 handId) external view returns (uint128) {
        return hands[handId].fee;
    }

    /// @notice Extra hand data for clients: snapshot seats and keys, last progress time (unix seconds), next street to deal,
    ///         bet-to-match bookkeeping and the posted board.
    function handMeta(uint64 handId)
        external
        view
        returns (
            bytes32 seedHash,
            uint64 lastProgress,
            uint8 button,
            uint8 nextStreet,
            uint16 actedMask,
            uint128 lastRaise,
            uint40 board,
            uint8[] memory seats,
            address[] memory keys,
            uint128[] memory streetCommitted
        )
    {
        Hand storage h = hands[handId];
        uint256 n = h.pos.length;
        seats = new uint8[](n);
        keys = new address[](n);
        streetCommitted = new uint128[](n);
        for (uint256 i = 0; i < n; i++) {
            seats[i] = h.pos[i].seat;
            keys[i] = h.pos[i].key;
            streetCommitted[i] = h.pos[i].street;
        }
        return (h.seedHash, h.lastProgress, h.button, h.nextStreet, h.actedMask, h.lastRaise, h.board, seats, keys, streetCommitted);
    }

    // ------------------------------------------------------------------ internal: access and lookup

    function _hand(uint64 handId) private view returns (Hand storage h) {
        h = hands[handId];
        if (h.phase == NONE) revert UnknownHand();
    }

    function _onlyRelayer(Hand storage h) private view {
        _checkRelayer(h.table);
    }

    function _bigBlindPos(Hand storage h) private view returns (uint8) {
        uint8 n = h.n;
        return n == 2 ? (h.button + 1) % 2 : (h.button + 2) % n;
    }

    function _snapshot(Table storage t) private view returns (Snapshot memory snap) {
        uint8 max = t.cfg.maxSeats;
        snap.seats = new uint8[](max);
        snap.owners = new address[](max);
        snap.keys = new address[](max);
        snap.stacks = new uint128[](max);
        uint256 n;
        for (uint8 s = 0; s < max; s++) {
            Seat storage seat = t.seats[s];
            // A seat that cannot pay the hand fee and still hold a chip cannot play: it sits the hand out.
            if (seat.owner == address(0) || seat.leaving || seat.stack <= t.cfg.handFee) continue;
            (address key, uint64 expiry) = vault.sessionKeyOf(seat.owner);
            if (key == address(0) || block.timestamp >= expiry) continue;
            snap.seats[n] = s;
            snap.owners[n] = seat.owner;
            snap.keys[n] = key;
            snap.stacks[n] = seat.stack;
            snap.mask |= (uint16(1) << s);
            n++;
        }
        uint8[] memory seats = snap.seats;
        address[] memory owners = snap.owners;
        address[] memory keys = snap.keys;
        uint128[] memory stacks = snap.stacks;
        assembly ("memory-safe") {
            mstore(seats, n)
            mstore(owners, n)
            mstore(keys, n)
            mstore(stacks, n)
        }
    }

    function _voidable(Hand storage h) private view returns (bool) {
        uint8 ph = h.phase;
        TableConfig storage c = tables[h.table].cfg;
        if (ph == OPENED) return block.timestamp >= uint256(h.lastProgress) + c.seedTimeout;
        if (ph == BLINDS || ph == AWAIT_DEAL || ph == AWAIT_SETTLE) {
            return block.timestamp >= uint256(h.lastProgress) + c.settleTimeout;
        }
        return false;
    }

    // ------------------------------------------------------------------ internal: betting

    function _act(
        Hand storage h,
        uint64 handId,
        uint32 seq,
        uint8 action,
        uint128 amount,
        uint64 deadline,
        bytes calldata sig,
        bool direct
    ) private returns (bool) {
        if (seq != h.nextSeq) return false;
        if (h.phase != BETTING) revert BadPhase();
        Pos storage p = h.pos[h.toAct];
        if (direct && tables[h.table].seats[p.seat].owner != msg.sender) revert NotYourSeat();
        if (block.timestamp > deadline) revert Expired();
        bytes32 sh = keccak256(abi.encode(ACTION_TYPEHASH, h.table, handId, seq, action, amount, deadline));
        if (SigLib.recover(_digest(sh), sig) != p.key) revert BadSigner();
        _execute(h, handId, action, amount, false);
        return true;
    }

    /// @dev Checks legality, moves chips, updates bookkeeping, emits and advances the hand.
    function _execute(Hand storage h, uint64 handId, uint8 action, uint128 amount, bool timedOut) private {
        uint8 idx = h.toAct;
        Pos storage p = h.pos[idx];
        Seat storage s = tables[h.table].seats[p.seat];
        uint128 bet = h.betToMatch;
        uint128 moved;
        if (action > 3 || (action != 3 && amount != 0)) revert IllegalAction();
        if (action == 0) {
            h.foldedMask |= (uint16(1) << idx);
        } else if (action == 1) {
            if (p.street != bet) revert IllegalAction();
        } else if (action == 2) {
            if (p.street >= bet) revert IllegalAction();
            moved = bet - p.street;
            if (moved > s.stack) moved = s.stack;
        } else {
            uint128 maxTo = p.street + s.stack;
            if (amount <= bet || amount > maxTo || (h.actedMask >> idx) & 1 == 1) revert IllegalAction();
            bool full = amount - bet >= h.lastRaise;
            if (!full && amount != maxTo) revert IllegalAction();
            moved = amount - p.street;
            h.betToMatch = amount;
            if (full) {
                h.lastRaise = amount - bet;
                h.actedMask = 0;
            }
        }
        h.actedMask |= (uint16(1) << idx);
        if (moved > 0) {
            s.stack -= moved;
            p.committed += moved;
            p.street += moved;
        }
        uint32 seq = h.nextSeq++;
        h.lastProgress = uint64(block.timestamp);
        emit Acted(handId, seq, p.seat, action, amount, moved, timedOut);
        _advance(h, idx);
    }

    /// @dev PLAN 3.12 order after the blinds, a deal and every action: one unfolded seat ends betting; else a street
    ///      is over when no seat can bet, or one can bet and covers every other unfolded seat on this street (a short big
    ///      blind leaves the bet to match above them all), or all who can bet have acted and matched.
    function _advance(Hand storage h, uint8 from) private {
        Table storage t = tables[h.table];
        uint8 n = h.n;
        uint16 bettors;
        uint8 unfolded;
        uint128 lone; // street commitment of the last seat that can bet
        uint128 top; // largest street commitment of the all-in seats
        bool allDone = true;
        for (uint256 i = 0; i < n; i++) {
            if ((h.foldedMask >> i) & 1 == 1) continue;
            unfolded++;
            Pos storage p = h.pos[i];
            uint128 put = p.street;
            if (t.seats[p.seat].stack == 0) {
                if (put > top) top = put;
                continue;
            }
            bettors |= (uint16(1) << i);
            lone = put;
            if ((h.actedMask >> i) & 1 == 0 || put < h.betToMatch) allDone = false;
        }
        h.toAct = NO_ACTOR;
        if (unfolded == 1) {
            h.phase = AWAIT_SETTLE;
            return;
        }
        bool over = bettors == 0 || (bettors & (bettors - 1) == 0 ? lone >= top : allDone);
        if (!over) {
            uint8 nxt = from;
            while (true) {
                nxt = (nxt + 1) % n;
                if ((bettors >> nxt) & 1 == 1) break;
            }
            h.toAct = nxt;
            h.phase = BETTING;
            return;
        }
        if (h.nextStreet == 4) {
            h.phase = AWAIT_SETTLE;
            return;
        }
        h.phase = AWAIT_DEAL;
        h.betToMatch = 0;
        h.lastRaise = t.cfg.bigBlind;
        h.actedMask = 0;
        for (uint256 i = 0; i < n; i++) {
            h.pos[i].street = 0;
        }
    }

    // ------------------------------------------------------------------ internal: end of hand

    function _scores(Hand storage h, uint8[52] memory deck) private view returns (uint32[] memory scores) {
        uint256 n = h.n;
        scores = new uint32[](n);
        uint8[7] memory c;
        for (uint256 k = 0; k < 5; k++) {
            c[2 + k] = deck[2 * n + k];
        }
        for (uint256 i = 0; i < n; i++) {
            if ((h.foldedMask >> i) & 1 == 1) continue;
            c[0] = deck[2 * i];
            c[1] = deck[2 * i + 1];
            scores[i] = HandEvaluator.rank7(c);
        }
    }

    /// @dev Refunds every committed chip to its seat, then finishes the hand as Voided.
    function _void(uint64 handId, Hand storage h, uint8 reason) private {
        uint256 n = h.n;
        Table storage t = tables[h.table];
        uint128[] memory refunds = new uint128[](n);
        for (uint256 i = 0; i < n; i++) {
            refunds[i] = h.pos[i].committed;
            t.seats[h.pos[i].seat].stack += refunds[i] + h.fee;
        }
        emit HandVoided(handId, reason, refunds);
        if (h.fee > 0) emit HandFeeRefunded(handId, h.fee, uint8(n));
        _finish(h, VOIDED);
    }

    /// @dev Clears commitments, closes the table's open hand, pays leaving seats and frees empty ones.
    function _finish(Hand storage h, uint8 phase) private {
        uint256 n = h.n;
        uint32 table = h.table;
        h.phase = phase;
        h.toAct = NO_ACTOR;
        Table storage t = tables[table];
        t.openHand = 0;
        t.snapMask = 0;
        for (uint256 i = 0; i < n; i++) {
            h.pos[i].committed = 0;
            h.pos[i].street = 0;
        }
        for (uint256 i = 0; i < n; i++) {
            _releaseIfDue(table, h.pos[i].seat);
        }
    }
}
