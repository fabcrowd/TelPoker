// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {Test, console2} from "forge-std/Test.sol";
import {AdiriProbe} from "../../src/bench/AdiriProbe.sol";

contract AdiriProbeTest is Test {
    AdiriProbe internal probe;

    uint128 internal constant START = 1000;
    bytes32 internal constant SERVER = keccak256("server seed");
    uint256 internal constant KEY_BASE = 0x1000;
    bytes32 internal constant ACTION_TYPEHASH =
        keccak256("Action(address table,uint64 handId,uint32 seq,uint8 action,uint128 amount,uint64 deadline)");
    bytes32 internal constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    function setUp() public {
        probe = new AdiriProbe();
    }

    // ------------------------------------------------------------ helpers

    function _keys(uint256 n) internal pure returns (address[] memory keys) {
        keys = new address[](n);
        for (uint256 i = 0; i < n; i++) {
            keys[i] = vm.addr(KEY_BASE + i);
        }
    }

    function _seeds(uint256 n, bytes32 salt) internal pure returns (bytes32[] memory seeds) {
        seeds = new bytes32[](n);
        for (uint256 i = 0; i < n; i++) {
            seeds[i] = keccak256(abi.encode(salt, i));
        }
    }

    function _start(uint64 handId, uint256 n, bytes32 server, bytes32 salt, uint16 bps, uint128 cap) internal {
        probe.openHand(handId, keccak256(abi.encodePacked(server)), _keys(n), START, bps, cap);
        probe.startHand(handId, _seeds(n, salt));
    }

    function _digest(uint64 handId, uint32 seq, uint8 action, uint128 amount, uint64 deadline)
        internal
        view
        returns (bytes32)
    {
        bytes32 domain = keccak256(
            abi.encode(DOMAIN_TYPEHASH, keccak256("AdiriProbe"), keccak256("1"), block.chainid, address(probe))
        );
        bytes32 structHash =
            keccak256(abi.encode(ACTION_TYPEHASH, address(probe), handId, seq, action, amount, deadline));
        return keccak256(abi.encodePacked(hex"1901", domain, structHash));
    }

    function _sig(uint256 pk, uint64 handId, uint32 seq, uint8 action, uint128 amount, uint64 deadline)
        internal
        view
        returns (bytes memory)
    {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, _digest(handId, seq, action, amount, deadline));
        return abi.encodePacked(r, s, v);
    }

    /// @dev Acts for the seat that owns `seq` (seq % n) using its real key.
    function _act(uint64 handId, uint256 n, uint32 seq, uint8 action, uint128 amount) internal returns (bool) {
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes memory sig = _sig(KEY_BASE + (seq % n), handId, seq, action, amount, deadline);
        return probe.act(handId, seq, action, amount, deadline, sig);
    }

    function _deck(uint256 n, bytes32 salt) internal view returns (uint8[52] memory) {
        return probe.deriveDeck(SERVER, _seeds(n, salt));
    }

    function _holeCommit(uint64 handId, uint8 seat, uint8 c1, uint8 c2) internal pure returns (bytes32) {
        bytes32 salt = keccak256(abi.encodePacked(SERVER, handId, seat));
        return keccak256(abi.encodePacked(handId, seat, c1, c2, salt));
    }

    function _commitments(uint64 handId, uint256 n, uint8[52] memory deck) internal pure returns (bytes32[] memory c) {
        c = new bytes32[](n);
        for (uint256 s = 0; s < n; s++) {
            c[s] = _holeCommit(handId, uint8(s), deck[2 * s], deck[2 * s + 1]);
        }
    }

    function _flop(uint256 n, uint8[52] memory deck) internal pure returns (bytes memory) {
        return abi.encodePacked(deck[2 * n], deck[2 * n + 1], deck[2 * n + 2]);
    }

    /// @dev Independent expected score of a seat from the dealt cards.
    function _seatScore(uint256 n, uint256 seat, uint8[52] memory deck) internal view returns (uint32) {
        uint8[7] memory c;
        c[0] = deck[2 * seat];
        c[1] = deck[2 * seat + 1];
        for (uint256 k = 0; k < 5; k++) {
            c[2 + k] = deck[2 * n + k];
        }
        return probe.rank7(c);
    }

    function _total(uint64 handId, uint256 n) internal view returns (uint256 t) {
        for (uint8 i = 0; i < n; i++) {
            t += probe.stackOf(handId, i) + probe.committedOf(handId, i);
        }
        t += probe.rakeOf(handId);
    }

    /// @dev Finds a salt where seat 0 beats seat 1 strictly and both exceed all others, using a 2-seat table.
    function _salt(uint256 i) internal pure returns (bytes32) {
        return keccak256(abi.encode("salt", i));
    }

    // ------------------------------------------------------------ vectors

    function test_rank7Vectors() public view {
        string memory json = vm.readFile("test/vectors/rank7.json");
        uint256 count = vm.parseJsonUint(json, ".count");
        uint256[] memory cards = vm.parseJsonUintArray(json, ".cards");
        uint256[] memory scores = vm.parseJsonUintArray(json, ".scores");
        assertEq(cards.length, 7 * count);
        assertEq(scores.length, count);
        for (uint256 i = 0; i < count; i++) {
            uint8[7] memory hand;
            for (uint256 k = 0; k < 7; k++) {
                hand[k] = uint8(cards[7 * i + k]);
            }
            assertEq(uint256(probe.rank7(hand)), scores[i], "rank7 vector");
        }
    }

    function test_deckVectors() public view {
        string memory json = vm.readFile("test/vectors/deck.json");
        uint256 count = vm.parseJsonUint(json, ".count");
        bytes32[] memory servers = vm.parseJsonBytes32Array(json, ".serverSeeds");
        uint256[] memory seatCounts = vm.parseJsonUintArray(json, ".seatCounts");
        bytes32[] memory players = vm.parseJsonBytes32Array(json, ".playerSeeds");
        uint256[] memory decks = vm.parseJsonUintArray(json, ".decks");
        assertEq(servers.length, count);
        assertEq(decks.length, 52 * count);
        uint256 offset;
        for (uint256 i = 0; i < count; i++) {
            bytes32[] memory ps = new bytes32[](seatCounts[i]);
            for (uint256 s = 0; s < ps.length; s++) {
                ps[s] = players[offset + s];
            }
            offset += ps.length;
            uint8[52] memory deck = probe.deriveDeck(servers[i], ps);
            for (uint256 k = 0; k < 52; k++) {
                assertEq(uint256(deck[k]), decks[52 * i + k], "deck vector");
            }
        }
        assertEq(offset, players.length);
    }

    // ------------------------------------------------------------ act

    function test_actValidSignatureApplies() public {
        _start(1, 3, SERVER, "a", 0, 0);
        assertTrue(_act(1, 3, 0, 1, 100));
        assertEq(probe.stackOf(1, 0), START - 100);
        assertEq(probe.committedOf(1, 0), 100);
        assertEq(probe.nextSeq(1), 1);
        assertTrue(_act(1, 3, 1, 0, 0));
        assertTrue(probe.foldedOf(1, 1));
    }

    function test_actWrongSignerReverts() public {
        _start(1, 3, SERVER, "a", 0, 0);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes memory sig = _sig(KEY_BASE + 1, 1, 0, 1, 100, deadline); // seat 1 signs seat 0's turn
        vm.expectRevert(AdiriProbe.BadSigner.selector);
        probe.act(1, 0, 1, 100, deadline, sig);
    }

    function test_actTamperedAmountReverts() public {
        _start(1, 3, SERVER, "a", 0, 0);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes memory sig = _sig(KEY_BASE, 1, 0, 1, 100, deadline);
        vm.expectRevert(AdiriProbe.BadSigner.selector);
        probe.act(1, 0, 1, 200, deadline, sig);
    }

    function test_actRepeatedSeqReturnsFalseAndChangesNothing() public {
        _start(1, 3, SERVER, "a", 0, 0);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes memory sig = _sig(KEY_BASE, 1, 0, 1, 100, deadline);
        assertTrue(probe.act(1, 0, 1, 100, deadline, sig));
        // Same signature again.
        assertFalse(probe.act(1, 0, 1, 100, deadline, sig));
        // A different, validly signed action for the filled seq.
        bytes memory other = _sig(KEY_BASE, 1, 0, 0, 0, deadline);
        assertFalse(probe.act(1, 0, 0, 0, deadline, other));
        assertEq(probe.stackOf(1, 0), START - 100);
        assertEq(probe.committedOf(1, 0), 100);
        assertFalse(probe.foldedOf(1, 0));
        assertEq(probe.nextSeq(1), 1);
    }

    function test_actExpiredDeadlineReverts() public {
        _start(1, 3, SERVER, "a", 0, 0);
        uint64 deadline = uint64(block.timestamp + 10);
        bytes memory sig = _sig(KEY_BASE, 1, 0, 1, 100, deadline);
        vm.warp(block.timestamp + 11);
        vm.expectRevert(AdiriProbe.Expired.selector);
        probe.act(1, 0, 1, 100, deadline, sig);
    }

    function test_actAmountAboveStackReverts() public {
        _start(1, 3, SERVER, "a", 0, 0);
        uint64 deadline = uint64(block.timestamp + 1 hours);
        bytes memory sig = _sig(KEY_BASE, 1, 0, 1, START + 1, deadline);
        vm.expectRevert(AdiriProbe.AmountAboveStack.selector);
        probe.act(1, 0, 1, START + 1, deadline, sig);
    }

    function test_handCanOpenOnceAndSeatLimits() public {
        probe.openHand(1, bytes32(0), _keys(2), START, 0, 0);
        vm.expectRevert(AdiriProbe.BadState.selector);
        probe.openHand(1, bytes32(0), _keys(2), START, 0, 0);
        vm.expectRevert(AdiriProbe.BadInput.selector);
        probe.openHand(2, bytes32(0), _keys(1), START, 0, 0);
        vm.expectRevert(AdiriProbe.BadInput.selector);
        probe.openHand(3, bytes32(0), _keys(10), START, 0, 0);
        vm.expectRevert(AdiriProbe.BadInput.selector);
        probe.startHand(1, _seeds(3, "x"));
    }

    // ------------------------------------------------------------ hole commitments and streets

    function test_holePerSeatAndHashedBothSettle() public {
        uint8[52] memory deck = _deck(4, "a");
        bytes32[] memory c = _commitments(1, 4, deck);
        _start(1, 4, SERVER, "a", 0, 0);
        probe.dealHolePerSeat(1, c);
        vm.expectRevert(AdiriProbe.BadState.selector);
        probe.dealHoleHashed(1, c);
        probe.settle(1, SERVER);
        assertEq(uint8(probe.handState(1)), uint8(AdiriProbe.HandState.Settled));

        bytes32[] memory c2 = _commitments(2, 4, deck);
        _start(2, 4, SERVER, "a", 0, 0);
        probe.dealHoleHashed(2, c2);
        probe.settle(2, SERVER);
        assertEq(uint8(probe.handState(2)), uint8(AdiriProbe.HandState.Settled));
    }

    function test_holeWrongCountReverts() public {
        _start(1, 4, SERVER, "a", 0, 0);
        vm.expectRevert(AdiriProbe.BadInput.selector);
        probe.dealHolePerSeat(1, new bytes32[](3));
        vm.expectRevert(AdiriProbe.BadInput.selector);
        probe.dealHoleHashed(1, new bytes32[](5));
    }

    function test_dealStreetOrderAndSizes() public {
        _start(1, 2, SERVER, "a", 0, 0);
        uint8[52] memory deck = _deck(2, "a");
        vm.expectRevert(AdiriProbe.BadState.selector);
        probe.dealStreet(1, 2, abi.encodePacked(deck[7])); // turn before flop
        vm.expectRevert(AdiriProbe.BadInput.selector);
        probe.dealStreet(1, 1, abi.encodePacked(deck[4], deck[5])); // flop needs 3
        probe.dealStreet(1, 1, _flop(2, deck));
        probe.dealStreet(1, 2, abi.encodePacked(deck[7]));
        probe.dealStreet(1, 3, abi.encodePacked(deck[8]));
        (uint8 count, uint40 packed) = probe.boardOf(1);
        assertEq(count, 5);
        for (uint256 k = 0; k < 5; k++) {
            assertEq(uint8(packed >> (8 * k)), deck[4 + k]);
        }
        vm.expectRevert(AdiriProbe.BadState.selector);
        probe.dealStreet(1, 3, abi.encodePacked(deck[8]));
    }

    // ------------------------------------------------------------ settle

    function test_settleWrongSeedReverts() public {
        _start(1, 3, SERVER, "a", 0, 0);
        vm.expectRevert(AdiriProbe.BadSeed.selector);
        probe.settle(1, keccak256("wrong"));
    }

    function test_settlePaysTheBestSeat() public {
        uint256 n = 4;
        _start(1, n, SERVER, "a", 0, 0);
        for (uint32 s = 0; s < n; s++) {
            assertTrue(_act(1, n, s, 1, 100));
        }
        uint8[52] memory deck = _deck(n, "a");
        uint256 best;
        uint32 bestScore;
        bool tie;
        for (uint256 s = 0; s < n; s++) {
            uint32 sc = _seatScore(n, s, deck);
            if (sc > bestScore) {
                bestScore = sc;
                best = s;
                tie = false;
            } else if (sc == bestScore) {
                tie = true;
            }
        }
        assertFalse(tie, "pick another salt: this deck ties");
        probe.settle(1, SERVER);
        for (uint8 s = 0; s < n; s++) {
            assertEq(probe.committedOf(1, s), 0);
            assertEq(probe.stackOf(1, s), s == best ? START - 100 + 400 : START - 100);
        }
        assertEq(_total(1, n), n * START);
    }

    function test_settleFoldedSeatNeverWins() public {
        uint256 n = 3;
        _start(1, n, SERVER, "a", 0, 0);
        uint8[52] memory deck = _deck(n, "a");
        uint256 best;
        uint32 bestScore;
        for (uint256 s = 0; s < n; s++) {
            uint32 sc = _seatScore(n, s, deck);
            if (sc > bestScore) {
                bestScore = sc;
                best = s;
            }
        }
        // Everyone puts in 50 except the best seat, who folds after contributing 50.
        for (uint32 s = 0; s < n; s++) {
            uint8 action = (s == best) ? 0 : 1;
            assertTrue(_act(1, n, s, action, 50));
        }
        // Folding moves no chips, so the folded best seat committed 0 and the others 50 each.
        probe.settle(1, SERVER);
        assertEq(probe.stackOf(1, uint8(best)), START);
        assertEq(_total(1, n), n * START);
    }

    function test_settleAllFoldedVoidsAndRefunds() public {
        uint256 n = 2;
        _start(1, n, SERVER, "a", 0, 0);
        assertTrue(_act(1, n, 0, 1, 100));
        assertTrue(_act(1, n, 1, 0, 0));
        assertTrue(_act(1, n, 2, 0, 0));
        probe.settle(1, SERVER);
        assertEq(uint8(probe.handState(1)), uint8(AdiriProbe.HandState.Voided));
        assertEq(probe.stackOf(1, 0), START);
        assertEq(probe.stackOf(1, 1), START);
    }

    function test_settleTieSplitsWithOddChipToLowestSeat() public {
        uint256 n = 2;
        bytes32 found;
        bool ok;
        for (uint256 i = 0; i < 20_000 && !ok; i++) {
            uint8[52] memory deck = probe.deriveDeck(SERVER, _seeds(n, _salt(i)));
            if (_seatScore(n, 0, deck) == _seatScore(n, 1, deck)) {
                found = _salt(i);
                ok = true;
            }
        }
        assertTrue(ok, "no tie found");
        _start(1, n, SERVER, found, 0, 0);
        assertTrue(_act(1, n, 0, 1, 101));
        assertTrue(_act(1, n, 1, 1, 100));
        probe.settle(1, SERVER);
        assertEq(probe.stackOf(1, 0), START - 101 + 101); // 201 split: 100 each, odd chip to seat 0
        assertEq(probe.stackOf(1, 1), START - 100 + 100);
        assertEq(_total(1, n), n * START);
    }

    function test_rakeOnlyWithFlopAndNeverAboveCap() public {
        uint256 n = 2;
        uint8[52] memory deck = _deck(n, "a");

        // No flop: no rake.
        _start(1, n, SERVER, "a", 500, 1000);
        assertTrue(_act(1, n, 0, 1, 100));
        assertTrue(_act(1, n, 1, 1, 100));
        probe.settle(1, SERVER);
        assertEq(probe.rakeOf(1), 0);
        assertEq(probe.rakeAccrued(), 0);

        // Flop, 5% of 200 = 10.
        _start(2, n, SERVER, "a", 500, 1000);
        probe.dealStreet(2, 1, _flop(n, deck));
        assertTrue(_act(2, n, 0, 1, 100));
        assertTrue(_act(2, n, 1, 1, 100));
        probe.settle(2, SERVER);
        assertEq(probe.rakeOf(2), 10);
        assertEq(_total(2, n), n * START);

        // Flop, cap 3 below 10.
        _start(3, n, SERVER, "a", 500, 3);
        probe.dealStreet(3, 1, _flop(n, deck));
        assertTrue(_act(3, n, 0, 1, 100));
        assertTrue(_act(3, n, 1, 1, 100));
        probe.settle(3, SERVER);
        assertEq(probe.rakeOf(3), 3);
        assertEq(probe.rakeAccrued(), 13);
        assertEq(_total(3, n), n * START);
    }

    function test_boardMismatchVoidsAndRefunds() public {
        uint256 n = 3;
        uint8[52] memory deck = _deck(n, "a");
        _start(1, n, SERVER, "a", 500, 1000);
        probe.dealStreet(1, 1, abi.encodePacked(deck[2 * n], deck[2 * n + 1], uint8((deck[2 * n + 2] + 1) % 52)));
        assertTrue(_act(1, n, 0, 1, 100));
        assertTrue(_act(1, n, 1, 1, 250));
        assertTrue(_act(1, n, 2, 0, 0));
        probe.settle(1, SERVER);
        assertEq(uint8(probe.handState(1)), uint8(AdiriProbe.HandState.Voided));
        for (uint8 s = 0; s < n; s++) {
            assertEq(probe.stackOf(1, s), START);
            assertEq(probe.committedOf(1, s), 0);
        }
        assertEq(probe.rakeOf(1), 0);
        assertEq(probe.rakeAccrued(), 0);
    }

    function test_holeMismatchVoidsPerSeatAndHashed() public {
        uint256 n = 3;
        uint8[52] memory deck = _deck(n, "a");
        for (uint64 id = 1; id <= 2; id++) {
            bytes32[] memory c = _commitments(id, n, deck);
            c[1] = _holeCommit(id, 1, deck[2], uint8((deck[3] + 1) % 52)); // wrong second card
            _start(id, n, SERVER, "a", 0, 0);
            if (id == 1) probe.dealHolePerSeat(id, c);
            else probe.dealHoleHashed(id, c);
            assertTrue(_act(id, n, 0, 1, 100));
            assertTrue(_act(id, n, 1, 1, 100));
            probe.settle(id, SERVER);
            assertEq(uint8(probe.handState(id)), uint8(AdiriProbe.HandState.Voided));
            for (uint8 s = 0; s < n; s++) {
                assertEq(probe.stackOf(id, s), START);
            }
        }
    }

    // ------------------------------------------------------------ fuzz

    function testFuzz_deriveDeckIsPermutation(bytes32 server, bytes32 salt, uint8 seatsRaw) public view {
        uint256 n = bound(seatsRaw, 2, 9);
        uint8[52] memory deck = probe.deriveDeck(server, _seeds(n, salt));
        uint256 seen;
        for (uint256 i = 0; i < 52; i++) {
            assertLt(deck[i], 52);
            seen |= 1 << deck[i];
        }
        assertEq(seen, (1 << 52) - 1);
    }

    function testFuzz_chipsConserved(bytes32 salt, uint8 seatsRaw, uint256 rnd) public {
        uint256 n = bound(seatsRaw, 2, 9);
        uint8[52] memory deck = _deck(n, salt);
        probe.openHand(1, keccak256(abi.encodePacked(SERVER)), _keys(n), START, 500, 40);
        probe.startHand(1, _seeds(n, salt));
        assertEq(_total(1, n), n * START);
        if (rnd % 2 == 0) probe.dealStreet(1, 1, _flop(n, deck));
        for (uint32 s = 0; s < n; s++) {
            uint256 r = uint256(keccak256(abi.encode(rnd, s)));
            uint8 action = r % 5 == 0 ? 0 : 1;
            assertTrue(_act(1, n, s, action, uint128(r % (START + 1))));
            assertEq(_total(1, n), n * START);
        }
        probe.settle(1, SERVER);
        assertEq(_total(1, n), n * START);
        for (uint8 s = 0; s < n; s++) {
            assertEq(probe.committedOf(1, s), 0);
        }
    }

    // ------------------------------------------------------------ gas

    function test_gasReport() public {
        uint8[7] memory hand = [uint8(12), 25, 38, 51, 3, 17, 30];
        uint256 g = gasleft();
        probe.rank7(hand);
        console2.log("rank7 gas (one hand, incl. call overhead)", g - gasleft());

        uint8[3] memory seatCases = [2, 6, 9];
        for (uint256 c = 0; c < 3; c++) {
            uint256 n = seatCases[c];
            bytes32[] memory seeds = _seeds(n, "gas");
            g = gasleft();
            probe.rankHands(SERVER, seeds);
            uint256 rankGas = g - gasleft();

            uint64 id = uint64(100 + n);
            probe.openHand(id, keccak256(abi.encodePacked(SERVER)), _keys(n), START, 500, 40);
            probe.startHand(id, seeds);
            g = gasleft();
            probe.settle(id, SERVER);
            uint256 settleGas = g - gasleft();
            console2.log("seats", n);
            console2.log("  rankHands gas", rankGas);
            console2.log("  settle gas (no posts, no acts)", settleGas);
        }
    }
}
