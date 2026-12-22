// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

/// @title AdiriProbe
/// @notice MEASURING TOOL for phase 0 gas benchmarks on the Adiri testnet. It is NOT PlayerVault,
///         TableVault, HandLedger or HandEvaluator, and it must never be reused as one. It holds no
///         TEL: there is no payable function and no receive/fallback. "Chips" are plain numbers.
/// @dev    Probe shortcuts, all deliberate:
///         - Anyone may open a hand and call any function (no access control).
///         - `act` checks only the EIP-712 signature, the deadline, the sequence number and
///           amount <= stack. It does not check betting legality, turn order of folded seats,
///           street changes or bet sizes.
///         - `settle` handles a single pot only (no side pots).
///         - No timeouts, bonds, voids by operator, or compliance gates.
///         Encodings (must match adiri/src/reference): card 0..51 with rank = card % 13 and
///         suit = card / 13; score = category<<20 | r1<<16 | r2<<12 | r3<<8 | r4<<4 | r5.
contract AdiriProbe {
    enum HandState { None, Open, Started, Settled, Voided }

    struct Seat {
        address key; // session key allowed to sign this seat's actions
        bool folded;
        uint128 stack;
        uint128 committed;
    }

    struct Hand {
        HandState state;
        uint8 holeMode; // 0 none, 1 per seat, 2 hashed
        uint8 boardCount; // cards posted so far (0, 3, 4 or 5)
        uint16 rakeBps;
        uint32 nextSeq;
        uint40 boardPacked; // card k in bits 8k..8k+7
        uint128 rakeCap;
        uint128 startStack;
        uint128 rakeTaken;
        bytes32 seedHash;
        bytes32 holeHash;
        Seat[] seats;
        bytes32[] playerSeeds;
        bytes32[] holeCommit;
    }

    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant ACTION_TYPEHASH =
        keccak256("Action(address table,uint64 handId,uint32 seq,uint8 action,uint128 amount,uint64 deadline)");
    uint256 private constant HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    mapping(uint64 => Hand) private hands;
    /// @notice Rake kept from settled hands, across all hands.
    uint256 public rakeAccrued;

    event HandOpened(uint64 indexed handId, uint8 seats);
    event HandStarted(uint64 indexed handId);
    event Acted(uint64 indexed handId, uint32 seq, uint8 seat, uint8 action, uint128 amount);
    event HoleDealtPerSeat(uint64 indexed handId);
    event HoleDealtHashed(uint64 indexed handId, bytes32[] commitments);
    event StreetDealt(uint64 indexed handId, uint8 street, bytes cards);
    event Settled(uint64 indexed handId, uint128 rake, uint16 winnerMask);
    /// @dev reason 1 board mismatch, 2 hole commitment mismatch, 3 every seat folded.
    event Voided(uint64 indexed handId, uint8 reason);
    event HandsRanked(uint32[] scores);

    error BadState();
    error BadInput();
    error BadSigner();
    error Expired();
    error BadSeed();
    error AmountAboveStack();

    // ---------------------------------------------------------------- hand lifecycle

    function openHand(
        uint64 handId,
        bytes32 seedHash,
        address[] calldata sessionKeys,
        uint128 startStack,
        uint16 rakeBps,
        uint128 rakeCap
    ) external {
        Hand storage h = hands[handId];
        if (h.state != HandState.None) revert BadState();
        uint256 n = sessionKeys.length;
        if (n < 2 || n > 9 || rakeBps > 10_000) revert BadInput();
        h.state = HandState.Open;
        h.seedHash = seedHash;
        h.startStack = startStack;
        h.rakeBps = rakeBps;
        h.rakeCap = rakeCap;
        for (uint256 i = 0; i < n; i++) {
            h.seats.push(Seat({key: sessionKeys[i], folded: false, stack: startStack, committed: 0}));
        }
        emit HandOpened(handId, uint8(n));
    }

    function startHand(uint64 handId, bytes32[] calldata playerSeeds) external {
        Hand storage h = hands[handId];
        if (h.state != HandState.Open) revert BadState();
        if (playerSeeds.length != h.seats.length) revert BadInput();
        h.playerSeeds = playerSeeds;
        h.state = HandState.Started;
        emit HandStarted(handId);
    }

    /// @return applied false when `seq` is not the next sequence number (first included wins).
    function act(uint64 handId, uint32 seq, uint8 action, uint128 amount, uint64 deadline, bytes calldata sig)
        external
        returns (bool applied)
    {
        Hand storage h = hands[handId];
        if (h.state != HandState.Started) revert BadState();
        uint256 seatIdx = seq % h.seats.length;
        Seat storage s = h.seats[seatIdx];
        bytes32 structHash =
            keccak256(abi.encode(ACTION_TYPEHASH, address(this), handId, seq, action, amount, deadline));
        address signer = _recover(keccak256(abi.encodePacked(hex"1901", domainSeparator(), structHash)), sig);
        if (signer == address(0) || signer != s.key) revert BadSigner();
        if (block.timestamp > deadline) revert Expired();
        if (seq != h.nextSeq) return false;
        if (action == 0) {
            s.folded = true;
        } else {
            if (amount > s.stack) revert AmountAboveStack();
            s.stack -= amount;
            s.committed += amount;
        }
        h.nextSeq = seq + 1;
        emit Acted(handId, seq, uint8(seatIdx), action, amount);
        return true;
    }

    /// @dev Variant A: one storage slot per seat commitment.
    function dealHolePerSeat(uint64 handId, bytes32[] calldata commitments) external {
        Hand storage h = hands[handId];
        if (h.state != HandState.Started || h.holeMode != 0) revert BadState();
        if (commitments.length != h.seats.length) revert BadInput();
        h.holeCommit = commitments;
        h.holeMode = 1;
        emit HoleDealtPerSeat(handId);
    }

    /// @dev Variant B: one slot holding keccak of all commitments; the commitments go in the event.
    function dealHoleHashed(uint64 handId, bytes32[] calldata commitments) external {
        Hand storage h = hands[handId];
        if (h.state != HandState.Started || h.holeMode != 0) revert BadState();
        if (commitments.length != h.seats.length) revert BadInput();
        h.holeHash = keccak256(abi.encodePacked(commitments));
        h.holeMode = 2;
        emit HoleDealtHashed(handId, commitments);
    }

    /// @param street 1 flop (3 cards), 2 turn (1), 3 river (1).
    function dealStreet(uint64 handId, uint8 street, bytes calldata cards) external {
        Hand storage h = hands[handId];
        if (h.state != HandState.Started) revert BadState();
        uint8 count = h.boardCount;
        if (street < 1 || street > 3 || count != (street == 1 ? 0 : street + 1)) revert BadState();
        if (cards.length != (street == 1 ? 3 : 1)) revert BadInput();
        uint40 packed = h.boardPacked;
        for (uint256 i = 0; i < cards.length; i++) {
            if (uint8(cards[i]) > 51) revert BadInput();
            packed |= uint40(uint8(cards[i])) << uint40(8 * (count + i));
        }
        h.boardPacked = packed;
        h.boardCount = count + uint8(cards.length);
        emit StreetDealt(handId, street, cards);
    }

    /// @notice Reveal the server seed; the contract re-derives the deck and pays the winners.
    ///         Any posted board or hole commitment that differs from the deck voids the hand.
    function settle(uint64 handId, bytes32 serverSeed) external {
        Hand storage h = hands[handId];
        if (h.state != HandState.Started) revert BadState();
        if (keccak256(abi.encodePacked(serverSeed)) != h.seedHash) revert BadSeed();
        uint256 n = h.seats.length;
        uint8[52] memory deck = deriveDeck(serverSeed, h.playerSeeds);

        uint8 reason = _checkPosts(h, handId, serverSeed, deck, n);
        if (reason == 0 && _allFolded(h, n)) reason = 3; // nobody left to pay: refund
        if (reason != 0) {
            for (uint256 i = 0; i < n; i++) {
                Seat storage s = h.seats[i];
                s.stack += s.committed;
                s.committed = 0;
            }
            h.state = HandState.Voided;
            emit Voided(handId, reason);
            return;
        }

        uint128 pot;
        for (uint256 i = 0; i < n; i++) {
            pot += h.seats[i].committed;
            h.seats[i].committed = 0;
        }
        uint128 rake;
        if (h.boardCount >= 3) {
            rake = uint128(uint256(pot) * h.rakeBps / 10_000);
            if (rake > h.rakeCap) rake = h.rakeCap;
        }
        h.rakeTaken = rake;
        rakeAccrued += rake;
        uint16 winners = _pay(h, _scores(deck, n), pot - rake);
        h.state = HandState.Settled;
        emit Settled(handId, rake, winners);
    }

    function _allFolded(Hand storage h, uint256 n) private view returns (bool) {
        for (uint256 i = 0; i < n; i++) {
            if (!h.seats[i].folded) return false;
        }
        return true;
    }

    /// @dev Returns 0 when every post matches the deck, 1 for a board mismatch, 2 for a hole mismatch.
    function _checkPosts(Hand storage h, uint64 handId, bytes32 serverSeed, uint8[52] memory deck, uint256 n)
        private
        view
        returns (uint8)
    {
        for (uint256 k = 0; k < h.boardCount; k++) {
            if (uint8(h.boardPacked >> (8 * k)) != deck[2 * n + k]) return 1;
        }
        if (h.holeMode == 0) return 0;
        bytes32[] memory fresh = new bytes32[](n);
        for (uint256 s = 0; s < n; s++) {
            fresh[s] = holeCommitment(handId, uint8(s), deck[2 * s], deck[2 * s + 1], serverSeed);
        }
        if (h.holeMode == 1) {
            for (uint256 s = 0; s < n; s++) {
                if (h.holeCommit[s] != fresh[s]) return 2;
            }
        } else if (h.holeHash != keccak256(abi.encodePacked(fresh))) {
            return 2;
        }
        return 0;
    }

    /// @dev Splits `net` among unfolded seats with the best score; odd chips go to the lowest seat.
    function _pay(Hand storage h, uint32[] memory scores, uint128 net) private returns (uint16 mask) {
        uint256 n = scores.length;
        uint32 best;
        bool any;
        for (uint256 i = 0; i < n; i++) {
            if (h.seats[i].folded) continue;
            if (!any || scores[i] > best) {
                best = scores[i];
                any = true;
            }
        }
        uint128 count;
        for (uint256 i = 0; i < n; i++) {
            if (!h.seats[i].folded && scores[i] == best) {
                mask |= uint16(1 << i);
                count++;
            }
        }
        uint128 share = net / count;
        uint128 odd = net - share * count;
        for (uint256 i = 0; i < n; i++) {
            if (mask & (1 << i) == 0) continue;
            h.seats[i].stack += share + odd;
            odd = 0;
        }
    }

    // ---------------------------------------------------------------- deck and ranking

    /// @notice seed = keccak(serverSeed, playerSeeds...); Fisher-Yates from i = 51 down to 1 with
    ///         j = keccak(seed, uint8(i)) % (i + 1).
    function deriveDeck(bytes32 serverSeed, bytes32[] memory playerSeeds) public pure returns (uint8[52] memory deck) {
        bytes32 seed = keccak256(abi.encodePacked(serverSeed, playerSeeds));
        for (uint256 i = 0; i < 52; i++) {
            deck[i] = uint8(i);
        }
        for (uint256 i = 51; i >= 1; i--) {
            uint256 j;
            assembly ("memory-safe") {
                mstore(0x00, seed)
                mstore8(0x20, i)
                j := mod(keccak256(0x00, 0x21), add(i, 1))
            }
            (deck[i], deck[j]) = (deck[j], deck[i]);
        }
    }

    function holeCommitment(uint64 handId, uint8 seat, uint8 card1, uint8 card2, bytes32 serverSeed)
        public
        pure
        returns (bytes32)
    {
        bytes32 salt = keccak256(abi.encodePacked(serverSeed, handId, seat));
        return keccak256(abi.encodePacked(handId, seat, card1, card2, salt));
    }

    /// @notice Scores of every seat's hole cards plus the full derived board (folds are ignored).
    function rankHands(bytes32 serverSeed, bytes32[] calldata playerSeeds) external pure returns (uint32[] memory) {
        return _scores(deriveDeck(serverSeed, playerSeeds), playerSeeds.length);
    }

    /// @notice State-changing twin of rankHands, so a receipt shows the gas of deck plus ranking.
    function rankHandsTx(bytes32 serverSeed, bytes32[] calldata playerSeeds) external returns (uint32[] memory scores) {
        scores = _scores(deriveDeck(serverSeed, playerSeeds), playerSeeds.length);
        emit HandsRanked(scores);
    }

    function _scores(uint8[52] memory deck, uint256 n) private pure returns (uint32[] memory scores) {
        scores = new uint32[](n);
        uint8[7] memory c;
        for (uint256 k = 0; k < 5; k++) {
            c[2 + k] = deck[2 * n + k];
        }
        for (uint256 s = 0; s < n; s++) {
            c[0] = deck[2 * s];
            c[1] = deck[2 * s + 1];
            scores[s] = rank7(c);
        }
    }

    /// @notice Counting evaluator: per-suit rank masks (flush, straight flush), a union rank mask
    ///         (straights, kickers) and per-rank counts (quads, trips, pairs). No subset search.
    function rank7(uint8[7] memory cards) public pure returns (uint32) {
        uint256[4] memory suitMask;
        uint256[4] memory suitCount;
        uint256 all;
        uint256[13] memory cnt;
        for (uint256 i = 0; i < 7; i++) {
            uint256 r = cards[i] % 13;
            uint256 su = cards[i] / 13;
            suitMask[su] |= 1 << r;
            suitCount[su]++;
            cnt[r]++;
            all |= 1 << r;
        }
        for (uint256 su = 0; su < 4; su++) {
            if (suitCount[su] < 5) continue;
            uint256 top = _straightTop(suitMask[su]);
            if (top != 0) return uint32((8 << 20) | ((top - 1) << 16));
            // A flush can be beaten only by quads or a full house, which a flush hand cannot also
            // hold with 7 cards (5 suited + 2 others), so it is safe to return the flush now.
            return uint32((5 << 20) | _topList(suitMask[su], 5));
        }
        // Rank groups from the highest rank down.
        uint256 quad = 16;
        uint256 trip1 = 16;
        uint256 trip2 = 16;
        uint256 pair1 = 16;
        uint256 pair2 = 16;
        for (uint256 r = 13; r > 0; r--) {
            uint256 c = cnt[r - 1];
            uint256 rr = r - 1;
            if (c == 4) {
                if (quad == 16) quad = rr;
            } else if (c == 3) {
                if (trip1 == 16) trip1 = rr;
                else if (trip2 == 16) trip2 = rr;
            } else if (c == 2) {
                if (pair1 == 16) pair1 = rr;
                else if (pair2 == 16) pair2 = rr;
            }
        }
        if (quad != 16) {
            return uint32((7 << 20) | (quad << 16) | (_topList(all & ~(1 << quad), 1) >> 4));
        }
        if (trip1 != 16 && (trip2 != 16 || pair1 != 16)) {
            // The pair half is the better of a second trips and the best pair.
            uint256 low = trip2 != 16 && (pair1 == 16 || trip2 > pair1) ? trip2 : pair1;
            return uint32((6 << 20) | (trip1 << 16) | (low << 12));
        }
        uint256 sTop = _straightTop(all);
        if (sTop != 0) return uint32((4 << 20) | ((sTop - 1) << 16));
        if (trip1 != 16) {
            return uint32((3 << 20) | (trip1 << 16) | (_topList(all & ~(1 << trip1), 2) >> 4));
        }
        if (pair2 != 16) {
            uint256 rest = all & ~(1 << pair1) & ~(1 << pair2);
            return uint32((2 << 20) | (pair1 << 16) | (pair2 << 12) | (_topList(rest, 1) >> 8));
        }
        if (pair1 != 16) {
            return uint32((1 << 20) | (pair1 << 16) | (_topList(all & ~(1 << pair1), 3) >> 4));
        }
        return uint32(_topList(all, 5));
    }

    /// @dev Highest straight in a 13-bit rank mask as top rank + 1, or 0. The ace also counts low.
    function _straightTop(uint256 mask) private pure returns (uint256) {
        uint256 m = (mask << 1) | (mask >> 12); // bit 0 = ace low, bit r + 1 = rank r
        for (uint256 t = 13; t >= 4; t--) {
            if ((m >> (t - 4)) & 31 == 31) return t;
        }
        return 0;
    }

    /// @dev The highest `n` ranks in `mask`, packed as nibbles starting at bit 16 (r1 at 16..19).
    function _topList(uint256 mask, uint256 n) private pure returns (uint256 out) {
        uint256 k;
        for (uint256 r = 13; r > 0 && k < n; r--) {
            if ((mask >> (r - 1)) & 1 == 1) {
                out |= (r - 1) << (16 - 4 * k);
                k++;
            }
        }
    }

    // ---------------------------------------------------------------- signatures

    function domainSeparator() public view returns (bytes32) {
        return keccak256(
            abi.encode(DOMAIN_TYPEHASH, keccak256("AdiriProbe"), keccak256("1"), block.chainid, address(this))
        );
    }

    function _recover(bytes32 digest, bytes calldata sig) private pure returns (address) {
        if (sig.length != 65) revert BadSigner();
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly ("memory-safe") {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        if (uint256(s) > HALF_N || (v != 27 && v != 28)) revert BadSigner();
        return ecrecover(digest, v, r, s);
    }

    // ---------------------------------------------------------------- views

    function handState(uint64 handId) external view returns (HandState) {
        return hands[handId].state;
    }

    function stackOf(uint64 handId, uint8 seat) external view returns (uint128) {
        return hands[handId].seats[seat].stack;
    }

    function committedOf(uint64 handId, uint8 seat) external view returns (uint128) {
        return hands[handId].seats[seat].committed;
    }

    function foldedOf(uint64 handId, uint8 seat) external view returns (bool) {
        return hands[handId].seats[seat].folded;
    }

    function nextSeq(uint64 handId) external view returns (uint32) {
        return hands[handId].nextSeq;
    }

    function rakeOf(uint64 handId) external view returns (uint128) {
        return hands[handId].rakeTaken;
    }

    function boardOf(uint64 handId) external view returns (uint8 count, uint40 packed) {
        return (hands[handId].boardCount, hands[handId].boardPacked);
    }
}
