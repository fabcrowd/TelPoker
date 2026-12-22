// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {Fixture} from "./Fixture.sol";
import {HarnessLedger} from "./Harness.sol";
import {HandLedger} from "../src/HandLedger.sol";
import {TableVault} from "../src/TableVault.sol";

struct VStep {
    uint8 kind; // 0 blind, 1 deal, 2 act, 3 timeout
    uint8 pos;
    uint8 action;
    uint128 amount;
    bytes data;
    bool ok;
    uint8 phase;
    uint8 toAct;
    uint128 betToMatch;
    uint128[] stacks;
    uint128[] committed;
    uint16 foldedMask;
}

struct VHand {
    string name;
    uint64 handId;
    uint128 smallBlind;
    uint128 bigBlind;
    uint16 rakeBps;
    uint128 rakeCap;
    uint8[] seatNumbers;
    uint128[] startStacks;
    uint8 prevButtonSeat;
    uint8 buttonPos;
    bytes32 serverSeed;
    bytes32[] playerSeeds;
    VStep[] steps;
    uint128[] finalStacks;
    uint128 rake;
    uint128 uncalled;
}

/// @dev Replays the shared engine vectors against HandLedger. Each hand gets a fresh table.
contract VectorReplayTest is Fixture {
    HarnessLedger internal harness;
    uint32 internal constant ACT_TIMEOUT = 10;
    uint256 internal replayed;
    uint256 internal stepsRun;
    uint256 internal rejectedRun;

    function setUp() public {
        _deploy();
    }

    function _newLedger() internal override returns (HandLedger) {
        harness = new HarnessLedger(operator, address(vault), treasury);
        return harness;
    }

    // ------------------------------------------------------------ the shared file

    function test_replaySharedVectors() public {
        string memory path = "test/vectors/hands.json";
        if (!vm.exists(path)) {
            emit log("hands.json not present: shared vector replay skipped");
            return;
        }
        string memory json = vm.readFile(path);
        assertEq(vm.parseJsonUint(json, ".version"), 1);
        bytes[] memory encoded = vm.parseJsonBytesArray(json, ".hands");
        // Optional parallel array: handFees[i] is the table handFee in wei of hands[i]; absent means 0 for all.
        bool hasFees = vm.keyExistsJson(json, ".handFees");
        uint256[] memory fees = hasFees ? vm.parseJsonUintArray(json, ".handFees") : new uint256[](0);
        if (hasFees) assertEq(fees.length, encoded.length, "handFees length");
        for (uint256 i = 0; i < encoded.length; i++) {
            VHand memory h = abi.decode(encoded[i], (VHand));
            _replay(h, hasFees ? fees[i] : 0);
        }
        emit log_named_uint("hands replayed", replayed);
        emit log_named_uint("steps replayed", stepsRun);
        emit log_named_uint("rejected steps replayed", rejectedRun);
        assertEq(replayed, encoded.length);
    }

    // ------------------------------------------------------------ replay engine

    function _replay(VHand memory h, uint256 fee) internal {
        uint256 n = h.seatNumbers.length;
        TableVault.TableConfig memory c = _cfg();
        c.smallBlind = h.smallBlind;
        c.bigBlind = h.bigBlind;
        c.rakeBps = h.rakeBps;
        c.rakeCap = h.rakeCap;
        c.handFee = fee;
        c.actTimeout = ACT_TIMEOUT;
        c.settleTimeout = 1000;
        c.seedTimeout = 1000;
        uint128 lo = type(uint128).max;
        uint128 hi;
        for (uint256 i = 0; i < n; i++) {
            if (h.startStacks[i] < lo) lo = h.startStacks[i];
            if (h.startStacks[i] > hi) hi = h.startStacks[i];
        }
        c.minBuyIn = lo;
        c.maxBuyIn = hi;
        uint32 table = _table(c);
        for (uint256 i = 0; i < n; i++) {
            _seat(table, i, h.seatNumbers[i], h.startStacks[i]);
        }
        if (h.prevButtonSeat != 255) harness.setPrevButton(table, h.prevButtonSeat);

        vm.prank(relayer);
        ledger.openHand(table, h.handId, keccak256(abi.encodePacked(h.serverSeed)));
        (uint8[] memory seats, uint8 button) = _seatsOf(h.handId);
        assertEq(seats.length, n, h.name);
        assertEq(button, h.buttonPos, h.name);
        bytes[] memory sigs = new bytes[](n);
        for (uint256 i = 0; i < n; i++) {
            assertEq(seats[i], h.seatNumbers[i], h.name);
            sigs[i] = _seedSig(keyPk(i), table, h.handId, seats[i], h.playerSeeds[i]);
        }
        vm.prank(relayer);
        ledger.startHand(h.handId, h.playerSeeds, sigs);

        for (uint256 k = 0; k < h.steps.length; k++) {
            _runStep(h, table, h.steps[k], k);
        }

        assertEq(_phase(h.handId), 5, string.concat(h.name, ": ends in AwaitSettle"));
        vm.recordLogs();
        vm.prank(relayer);
        ledger.settle(h.handId, h.serverSeed);
        _checkSettle(h, table, fee);
        replayed++;
    }

    function _checkSettle(VHand memory h, uint32 table, uint256 fee) internal {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics[0] == HandLedger.HandSettled.selector) {
                (, uint128 rake, uint128 uncalled,) = abi.decode(logs[i].data, (bytes32, uint128, uint128, uint128[]));
                assertEq(rake, h.rake, string.concat(h.name, ": rake"));
                assertEq(uncalled, h.uncalled, string.concat(h.name, ": uncalled"));
                found = true;
            }
            assertTrue(logs[i].topics[0] != HandLedger.HandVoided.selector, string.concat(h.name, ": voided"));
        }
        assertTrue(found, h.name);
        assertEq(ledger.unsweptRake(table), h.rake, string.concat(h.name, ": unswept rake"));
        assertEq(
            ledger.unclaimedHandFees(table), fee * h.seatNumbers.length, string.concat(h.name, ": hand fees held for the relayer")
        );
        (,,,,, uint128[] memory stacks,,,) = ledger.handView(h.handId);
        for (uint256 i = 0; i < stacks.length; i++) {
            assertEq(stacks[i], h.finalStacks[i], string.concat(h.name, ": final stack"));
        }
    }

    function _runStep(VHand memory h, uint32 table, VStep memory s, uint256 idx) internal {
        string memory tag = string.concat(h.name, " step ", vm.toString(idx));
        stepsRun++;
        if (!s.ok) rejectedRun++;
        if (s.ok) {
            _apply(h, table, s);
        } else {
            vm.expectRevert();
            this.applyExternal(h, table, s);
        }
        _compare(h.handId, s, tag);
    }

    /// @dev External wrapper so `vm.expectRevert` has a call frame to observe.
    function applyExternal(VHand memory h, uint32 table, VStep memory s) external {
        _apply(h, table, s);
    }

    function _apply(VHand memory h, uint32 table, VStep memory s) internal {
        if (s.kind == 0) {
            (,,,,,, uint128[] memory before,,) = ledger.handView(h.handId);
            vm.prank(relayer);
            ledger.postBlind(h.handId, h.seatNumbers[s.pos]);
            (,,,,,, uint128[] memory afterC,,) = ledger.handView(h.handId);
            assertEq(afterC[s.pos] - before[s.pos], s.amount, "blind amount");
        } else if (s.kind == 1) {
            vm.prank(relayer);
            ledger.dealStreet(h.handId, s.action, s.data);
        } else if (s.kind == 2) {
            uint32 seq = _nextSeq(h.handId);
            uint64 dl = uint64(block.timestamp + 1 hours);
            bytes memory sig = _actSig(h.handId, table, keyPk(s.pos), seq, s.action, s.amount, dl);
            vm.prank(relayer);
            assertTrue(ledger.act(h.handId, seq, s.action, s.amount, dl, sig));
        } else {
            vm.warp(block.timestamp + ACT_TIMEOUT);
            (,,,,,, uint128[] memory committed,,) = ledger.handView(h.handId);
            uint8 actor = _toAct(h.handId);
            ledger.timeout(h.handId);
            (,,,,,, uint128[] memory committedAfter,, ) = ledger.handView(h.handId);
            (, , , , , , , uint16 folded, ) = ledger.handView(h.handId);
            if (s.action == 0) assertTrue((folded >> actor) & 1 == 1, "timeout folds");
            else assertEq(committedAfter[actor], committed[actor], "timeout checks");
        }
    }

    function _compare(uint64 handId, VStep memory s, string memory tag) internal view {
        _compareScalars(handId, s, tag);
        (,,,,, uint128[] memory stacks, uint128[] memory committed,,) = ledger.handView(handId);
        assertEq(stacks.length, s.stacks.length, tag);
        for (uint256 i = 0; i < stacks.length; i++) {
            assertEq(stacks[i], s.stacks[i], string.concat(tag, ": stack"));
            assertEq(committed[i], s.committed[i], string.concat(tag, ": committed"));
        }
    }

    function _compareScalars(uint64 handId, VStep memory s, string memory tag) internal view {
        (uint8 phase,, uint8 toAct, uint128 bet,,,, uint16 folded,) = ledger.handView(handId);
        assertEq(phase, s.phase, string.concat(tag, ": phase"));
        assertEq(toAct, s.toAct, string.concat(tag, ": toAct"));
        assertEq(bet, s.betToMatch, string.concat(tag, ": betToMatch"));
        assertEq(folded, s.foldedMask, string.concat(tag, ": foldedMask"));
    }
}
