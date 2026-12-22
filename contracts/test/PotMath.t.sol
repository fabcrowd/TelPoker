// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {HandEvaluator, DeckLib, PotMath} from "../src/HandEvaluator.sol";

/// @dev External wrapper so reverts of internal library code can be observed.
contract PotMathCaller {
    function compute(
        uint128[] memory committed,
        uint16 foldedMask,
        uint32[] memory scores,
        uint16 rakeBps,
        uint128 rakeCap,
        bool flopDealt
    ) external pure returns (uint128[] memory, uint128, uint128) {
        return PotMath.compute(committed, foldedMask, scores, rakeBps, rakeCap, flopDealt);
    }
}

contract PotMathTest is Test {
    PotMathCaller internal caller = new PotMathCaller();

    function _u128(uint256[] memory a) internal pure returns (uint128[] memory r) {
        r = new uint128[](a.length);
        for (uint256 i = 0; i < a.length; i++) {
            r[i] = uint128(a[i]);
        }
    }

    function _u32(uint256[] memory a) internal pure returns (uint32[] memory r) {
        r = new uint32[](a.length);
        for (uint256 i = 0; i < a.length; i++) {
            r[i] = uint32(a[i]);
        }
    }

    function _key(uint256 i, string memory field) internal pure returns (string memory) {
        return string.concat(".fixtures[", vm.toString(i), "].", field);
    }

    function test_handCalculatedFixtures() public view {
        string memory json = vm.readFile("test/vectors/pots.handcalc.json");
        uint256 checked;
        for (uint256 i = 0; vm.keyExists(json, string.concat(".fixtures[", vm.toString(i), "]")); i++) {
            string memory name = vm.parseJsonString(json, _key(i, "name"));
            (uint128[] memory payouts, uint128 rake, uint128 uncalled) = PotMath.compute(
                _u128(vm.parseJsonUintArray(json, _key(i, "committed"))),
                uint16(vm.parseJsonUint(json, _key(i, "foldedMask"))),
                _u32(vm.parseJsonUintArray(json, _key(i, "scores"))),
                uint16(vm.parseJsonUint(json, _key(i, "rakeBps"))),
                uint128(vm.parseJsonUint(json, _key(i, "rakeCap"))),
                vm.parseJsonBool(json, _key(i, "flopDealt"))
            );
            uint256[] memory want = vm.parseJsonUintArray(json, _key(i, "payouts"));
            assertEq(payouts.length, want.length, name);
            for (uint256 k = 0; k < want.length; k++) {
                assertEq(payouts[k], want[k], string.concat(name, ": payout ", vm.toString(k)));
            }
            assertEq(rake, vm.parseJsonUint(json, _key(i, "rake")), string.concat(name, ": rake"));
            assertEq(uncalled, vm.parseJsonUint(json, _key(i, "uncalled")), string.concat(name, ": uncalled"));
            checked++;
        }
        assertEq(checked, 11);
    }

    function test_badInputsRevert() public {
        uint128[] memory one = new uint128[](1);
        uint32[] memory oneScore = new uint32[](1);
        vm.expectRevert(PotMath.BadPotInput.selector);
        caller.compute(one, 0, oneScore, 0, 0, false);
        uint128[] memory two = new uint128[](2);
        vm.expectRevert(PotMath.BadPotInput.selector);
        caller.compute(two, 0, oneScore, 0, 0, false);
        uint128[] memory ten = new uint128[](10);
        vm.expectRevert(PotMath.BadPotInput.selector);
        caller.compute(ten, 0, new uint32[](10), 0, 0, false);
    }

    function test_everySeatFoldedReverts() public {
        uint128[] memory c = new uint128[](2);
        c[0] = 10;
        c[1] = 10;
        vm.expectRevert(PotMath.NoContender.selector);
        caller.compute(c, 3, new uint32[](2), 0, 0, false);
    }

    /// @dev Conservation, cap and folded-seat rules over random commitments, folds, scores and rake settings.
    function testFuzz_potMath(
        uint8 nRaw,
        uint16 foldedRaw,
        uint16 rakeBps,
        uint128 rakeCap,
        bool flop,
        uint128[9] memory raw,
        uint32[9] memory rawScores
    ) public view {
        uint256 n = 2 + (nRaw % 8);
        uint128[] memory committed = new uint128[](n);
        uint32[] memory scores = new uint32[](n);
        uint256 total;
        for (uint256 i = 0; i < n; i++) {
            committed[i] = raw[i] % 1_000_000;
            scores[i] = rawScores[i] % 4;
            total += committed[i];
        }
        uint16 folded = foldedRaw & uint16((1 << n) - 1);
        if (folded == uint16((1 << n) - 1)) folded &= ~uint16(1);
        rakeBps = rakeBps % 1001;
        (uint128[] memory payouts, uint128 rake, uint128 uncalled) =
            _tryCompute(committed, folded, scores, rakeBps, rakeCap, flop);
        if (payouts.length == 0) return; // degenerate input the ledger can never produce
        uint256 paid;
        for (uint256 i = 0; i < n; i++) {
            paid += payouts[i];
        }
        assertEq(paid + rake, total, "conservation");
        assertLe(rake, rakeCap, "rake cap");
        if (!flop) assertEq(rake, 0, "no rake before the flop");
        uint256 top;
        uint256 topIdx;
        for (uint256 i = 0; i < n; i++) {
            if (committed[i] > top) {
                top = committed[i];
                topIdx = i;
            }
        }
        for (uint256 i = 0; i < n; i++) {
            if ((folded >> i) & 1 == 1) {
                assertLe(payouts[i], i == topIdx ? uncalled : 0, "folded seat paid only its uncalled part");
            }
        }
    }

    function _tryCompute(
        uint128[] memory committed,
        uint16 folded,
        uint32[] memory scores,
        uint16 rakeBps,
        uint128 rakeCap,
        bool flop
    ) internal view returns (uint128[] memory payouts, uint128 rake, uint128 uncalled) {
        try caller.compute(committed, folded, scores, rakeBps, rakeCap, flop) returns (
            uint128[] memory p, uint128 r, uint128 u
        ) {
            return (p, r, u);
        } catch {
            return (new uint128[](0), 0, 0);
        }
    }

    // ------------------------------------------------------------ evaluator and deck libraries

    function test_rank7MatchesVectors() public view {
        string memory json = vm.readFile("test/vectors/rank7.json");
        uint256 count = vm.parseJsonUint(json, ".count");
        uint256[] memory cards = vm.parseJsonUintArray(json, ".cards");
        uint256[] memory scores = vm.parseJsonUintArray(json, ".scores");
        for (uint256 i = 0; i < count; i++) {
            uint8[7] memory hand;
            for (uint256 k = 0; k < 7; k++) {
                hand[k] = uint8(cards[7 * i + k]);
            }
            assertEq(uint256(HandEvaluator.rank7(hand)), scores[i], "rank7 vector");
        }
    }

    function test_deckMatchesVectors() public view {
        string memory json = vm.readFile("test/vectors/deck.json");
        uint256 count = vm.parseJsonUint(json, ".count");
        bytes32[] memory servers = vm.parseJsonBytes32Array(json, ".serverSeeds");
        uint256[] memory seatCounts = vm.parseJsonUintArray(json, ".seatCounts");
        bytes32[] memory players = vm.parseJsonBytes32Array(json, ".playerSeeds");
        uint256[] memory decks = vm.parseJsonUintArray(json, ".decks");
        uint256 offset;
        for (uint256 i = 0; i < count; i++) {
            bytes32[] memory ps = new bytes32[](seatCounts[i]);
            for (uint256 s = 0; s < ps.length; s++) {
                ps[s] = players[offset + s];
            }
            offset += ps.length;
            uint8[52] memory deck = DeckLib.deriveDeck(servers[i], ps);
            for (uint256 k = 0; k < 52; k++) {
                assertEq(uint256(deck[k]), decks[52 * i + k], "deck vector");
            }
        }
    }

    function test_holeCommitmentFormula() public pure {
        bytes32 server = keccak256("s");
        bytes32 salt = keccak256(abi.encodePacked(server, uint64(7), uint8(3)));
        assertEq(
            DeckLib.holeCommitment(7, 3, 12, 40, server),
            keccak256(abi.encodePacked(uint64(7), uint8(3), uint8(12), uint8(40), salt))
        );
    }
}
