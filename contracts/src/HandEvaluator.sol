// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

/// @title HandEvaluator
/// @notice TESTNET SLICE v0 (PLAN 3.12). Not audited, not for mainnet.
/// @dev Seven-card ranking, taken unchanged from the vector-tested bench probe. Encodings: card 0..51 with
///      rank = card % 13 and suit = card / 13; score = category<<20 | r1<<16 | r2<<12 | r3<<8 | r4<<4 | r5.
library HandEvaluator {
    /// @notice Score of the best five of seven cards. A higher score wins.
    function rank7(uint8[7] memory cards) internal pure returns (uint32) {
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
        uint256 m = (mask << 1) | (mask >> 12);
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
}

/// @title DeckLib
/// @notice TESTNET SLICE v0 (PLAN 3.12). Not audited, not for mainnet.
library DeckLib {
    /// @notice seed = keccak(serverSeed, playerSeeds...); Fisher-Yates from i = 51 down to 1 with
    ///         j = keccak(seed, uint8(i)) % (i + 1).
    function deriveDeck(bytes32 serverSeed, bytes32[] memory playerSeeds) internal pure returns (uint8[52] memory deck) {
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

    /// @notice keccak(handId, seat, card1, card2, salt) with salt = keccak(serverSeed, handId, seat).
    /// @dev `seat` is the table seat number, not the snapshot position.
    function holeCommitment(uint64 handId, uint8 seat, uint8 card1, uint8 card2, bytes32 serverSeed)
        internal
        pure
        returns (bytes32)
    {
        bytes32 salt = keccak256(abi.encodePacked(serverSeed, handId, seat));
        return keccak256(abi.encodePacked(handId, seat, card1, card2, salt));
    }
}

/// @title PotMath
/// @notice TESTNET SLICE v0 (PLAN 3.12). Not audited, not for mainnet.
/// @dev Pot rules of PLAN 3.12: uncalled bet, layers by commitment level, rake from the main pot upward,
///      equal split with the remainder to the lowest position.
library PotMath {
    error BadPotInput();
    error NoContender();

    uint256 private constant BPS = 10_000;

    /// @notice Splits the committed chips of a finished hand.
    /// @param committed Whole-hand commitment per snapshot position.
    /// @param foldedMask Bit i set when position i folded.
    /// @param scores Hand score per position (only unfolded positions are read; higher wins).
    /// @param rakeBps Rake in basis points of the contested total.
    /// @param rakeCap Maximum rake.
    /// @param flopDealt Rake is taken only when true.
    /// @return payouts Chips paid to each position, including its own uncalled part.
    /// @return rake Rake taken.
    /// @return uncalled The part of the highest commitment above the second highest (returned to its seat).
    function compute(
        uint128[] memory committed,
        uint16 foldedMask,
        uint32[] memory scores,
        uint16 rakeBps,
        uint128 rakeCap,
        bool flopDealt
    ) internal pure returns (uint128[] memory payouts, uint128 rake, uint128 uncalled) {
        uint256 n = committed.length;
        if (n < 2 || n > 9 || scores.length != n) revert BadPotInput();
        payouts = new uint128[](n);
        uint128[] memory c = new uint128[](n);
        uint128 contested;
        {
            uint128 top;
            uint128 second;
            uint256 topIdx;
            for (uint256 i = 0; i < n; i++) {
                uint128 v = committed[i];
                c[i] = v;
                if (v > top) {
                    second = top;
                    top = v;
                    topIdx = i;
                } else if (v > second) {
                    second = v;
                }
            }
            uncalled = top - second;
            if (uncalled > 0) {
                c[topIdx] -= uncalled;
                payouts[topIdx] = uncalled;
            }
        }
        for (uint256 i = 0; i < n; i++) {
            contested += c[i];
        }
        if (flopDealt) {
            rake = uint128(uint256(contested) * rakeBps / BPS);
            if (rake > rakeCap) rake = rakeCap;
            if (rake > contested) rake = contested;
        }

        uint128[9] memory amounts;
        uint16[9] memory masks;
        uint256 layers = _layers(c, foldedMask, amounts, masks);
        _mergeEmpty(amounts, masks, layers);

        uint128 owed = rake;
        for (uint256 j = 0; j < layers && owed > 0; j++) {
            uint128 take = owed < amounts[j] ? owed : amounts[j];
            amounts[j] -= take;
            owed -= take;
        }
        for (uint256 j = 0; j < layers; j++) {
            if (amounts[j] > 0) _split(payouts, scores, masks[j], amounts[j], n);
        }
    }

    /// @dev Builds layers bottom-up: amount (level difference times the seats at or above the level) and the mask
    ///      of unfolded seats that paid into the whole layer.
    function _layers(uint128[] memory c, uint16 foldedMask, uint128[9] memory amounts, uint16[9] memory masks)
        private
        pure
        returns (uint256 layers)
    {
        uint128 prev;
        while (true) {
            uint128 next = type(uint128).max;
            for (uint256 i = 0; i < c.length; i++) {
                if (c[i] > prev && c[i] < next) next = c[i];
            }
            if (next == type(uint128).max) break;
            uint128 cnt;
            uint16 mask;
            for (uint256 i = 0; i < c.length; i++) {
                if (c[i] >= next) {
                    cnt++;
                    if ((foldedMask >> i) & 1 == 0) mask |= uint16(uint256(1) << i);
                }
            }
            amounts[layers] = (next - prev) * cnt;
            masks[layers] = mask;
            layers++;
            prev = next;
        }
    }

    /// @dev A layer with no eligible seat merges into the layer below; a lowest layer with none merges upward.
    function _mergeEmpty(uint128[9] memory amounts, uint16[9] memory masks, uint256 layers) private pure {
        for (uint256 j = layers; j > 1; j--) {
            if (masks[j - 1] == 0) {
                amounts[j - 2] += amounts[j - 1];
                amounts[j - 1] = 0;
            }
        }
        if (layers > 0 && masks[0] == 0) {
            for (uint256 k = 1; k < layers; k++) {
                if (masks[k] != 0) {
                    amounts[k] += amounts[0];
                    amounts[0] = 0;
                    return;
                }
            }
            revert NoContender();
        }
    }

    /// @dev Equal split among the best-scoring eligible seats; the remainder goes to the lowest position.
    function _split(uint128[] memory payouts, uint32[] memory scores, uint16 mask, uint128 amount, uint256 n)
        private
        pure
    {
        uint32 best;
        bool any;
        for (uint256 i = 0; i < n; i++) {
            if ((mask >> i) & 1 == 1 && (!any || scores[i] > best)) {
                best = scores[i];
                any = true;
            }
        }
        uint128 count;
        for (uint256 i = 0; i < n; i++) {
            if ((mask >> i) & 1 == 1 && scores[i] == best) count++;
        }
        uint128 share = amount / count;
        uint128 rem = amount - share * count;
        for (uint256 i = 0; i < n; i++) {
            if ((mask >> i) & 1 == 1 && scores[i] == best) {
                payouts[i] += share + rem;
                rem = 0;
            }
        }
    }
}
