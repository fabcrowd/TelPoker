// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {Fixture} from "./Fixture.sol";
import {HandLedger} from "../src/HandLedger.sol";
import {TableVault} from "../src/TableVault.sol";
import {PlayerVault} from "../src/PlayerVault.sol";

/// @dev A relayer that cannot receive TEL.
contract RefusingRelayer {
    function claim(HandLedger l, uint32 table) external {
        l.claimHandFees(table);
    }
}

/// @dev Hand fee (PLAN 3.12 "Who pays gas") and the seconds-based timeouts.
contract FeesTest is Fixture {
    uint32 internal table;
    uint256 internal constant FEE = 3;

    function setUp() public {
        _deploy();
        table = _feeTable(relayer, FEE);
        clock = block.timestamp;
    }

    uint256 internal clock;

    /// @dev Advances time from a stored clock: the optimizer may reuse an earlier read of block.timestamp.
    function _warpBy(uint256 secs) internal {
        clock += secs;
        vm.warp(clock);
    }

    function _feeTable(address rel, uint256 fee) internal returns (uint32) {
        TableVault.TableConfig memory c = _cfg();
        c.relayer = rel;
        c.handFee = fee;
        c.minBuyIn = 1;
        return _table(c);
    }

    function _seats(uint256 n) internal {
        for (uint256 i = 0; i < n; i++) {
            _seat(table, i, uint8(i), 1000);
        }
    }

    function _stack(uint8 seat) internal view returns (uint128 s) {
        (, s,) = ledger.seatOf(table, seat);
    }

    function _balanceIdentity() internal view {
        assertEq(address(ledger).balance, _ledgerAccounted(table, ledger.openHandOf(table)), "ledger balance");
    }

    // ------------------------------------------------------------ config

    function test_createTableFeeBounds() public {
        TableVault.TableConfig memory c = _cfg();
        c.handFee = 10; // equal to the big blind
        _table(c);
        c.handFee = 0;
        _table(c);
        c.handFee = 11;
        vm.prank(operator);
        vm.expectRevert(TableVault.BadConfig.selector);
        ledger.createTable(c);
        assertEq(ledger.tableConfig(table).handFee, FEE);
    }

    // ------------------------------------------------------------ charge at start

    function test_startHandChargesEverySeatDealtIn() public {
        _seats(3);
        _open(table, 1);
        assertEq(ledger.handFeeOf(1), 0, "nothing before startHand");
        assertEq(_stack(0), 1000);
        (bytes32[] memory seeds, bytes[] memory sigs) = _seedsAndSigs(table, 1);
        vm.expectEmit(true, false, false, true);
        emit HandLedger.HandFeeCharged(1, FEE, 3);
        vm.prank(relayer);
        ledger.startHand(1, seeds, sigs);
        for (uint8 s = 0; s < 3; s++) {
            assertEq(_stack(s), 1000 - FEE);
        }
        assertEq(ledger.handFeeOf(1), FEE);
        assertEq(ledger.unclaimedHandFees(table), 0, "held, not yet claimable");
        _balanceIdentity();
        _blinds(1);
        _deal(1, 0);
        _balanceIdentity();
    }

    function test_noFeeMeansNoFeeEvent() public {
        uint32 free = _feeTable(relayer, 0);
        _seat(free, 5, 0, 500);
        _seat(free, 6, 1, 500);
        _open(free, 7);
        vm.recordLogs();
        _start(free, 7);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = 0; i < logs.length; i++) {
            assertTrue(logs[i].topics[0] != HandLedger.HandFeeCharged.selector);
        }
        (, uint128 st,) = ledger.seatOf(free, 0);
        assertEq(st, 500);
    }

    function test_feeDoesNotDependOnGasPrice() public {
        _seats(2);
        vm.txGasPrice(500 gwei);
        _open(table, 1);
        _start(table, 1);
        assertEq(_stack(0), 1000 - FEE);
        assertEq(ledger.handFeeOf(1), FEE);
    }

    function test_seatThatCannotPayFeeAndHoldAChipSitsOut() public {
        uint32 t = _feeTable(relayer, 10);
        _seat(t, 0, 0, 1000);
        _seat(t, 1, 1, 1000);
        _seat(t, 2, 2, 10); // exactly the fee: cannot pay and keep a chip
        _open(t, 1);
        (uint8[] memory seats,) = _seatsOf(1);
        assertEq(seats.length, 2);
        _start(t, 1);
        (, uint128 st,) = ledger.seatOf(t, 2);
        assertEq(st, 10, "a seat that is not dealt in is never charged");
        _blinds(1);
        _deal(1, 0);
        _playOut(1);
        _settle(1);
        (, st,) = ledger.seatOf(t, 2);
        assertEq(st, 10);
        // with one more wei it plays
        uint32 t2 = _feeTable(relayer, 10);
        _seat(t2, 3, 0, 1000);
        _seat(t2, 4, 1, 1000);
        _seat(t2, 5, 2, 11);
        _open(t2, 2);
        (seats,) = _seatsOf(2);
        assertEq(seats.length, 3);
        _start(t2, 2);
        (, st,) = ledger.seatOf(t2, 2);
        assertEq(st, 1, "one chip left after the fee");
    }

    // ------------------------------------------------------------ settle and claim

    function test_settleHoldsFeesForTheRelayerAndKeepsRakeSeparate() public {
        _seats(2);
        _beginHand(table, 1);
        _doAct(1, 3, 997);
        _doAct(1, 2, 0);
        _deal(1, 1);
        _deal(1, 2);
        _deal(1, 3);
        _settle(1);
        // two seats committed 997 each: contested 1994, 5% = 99
        assertEq(ledger.unsweptRake(table), 99);
        assertEq(ledger.unclaimedHandFees(table), 2 * FEE);
        assertEq(uint256(_stack(0)) + _stack(1) + 99 + 2 * FEE, 2000);
        _balanceIdentity();

        uint256 before = relayer.balance;
        vm.expectEmit(true, true, false, true);
        emit TableVault.HandFeesClaimed(table, relayer, 2 * FEE);
        vm.prank(relayer);
        ledger.claimHandFees(table);
        assertEq(relayer.balance, before + 2 * FEE);
        assertEq(ledger.unclaimedHandFees(table), 0);
        _balanceIdentity();
        vm.prank(relayer);
        vm.expectRevert(TableVault.NothingToClaim.selector);
        ledger.claimHandFees(table);
    }

    function test_claimIsRelayerOnlyAndOnlyForItsOwnTable() public {
        address relayer2 = address(0x7E1A2);
        uint32 other = _feeTable(relayer2, 2);
        _seats(2);
        _seatAs(relayer2, other, 2, 0, 1000);
        _seatAs(relayer2, other, 3, 1, 1000);
        _beginHand(table, 1);
        _playOut(1);
        _settle(1);
        _openStartAndSettleOther(other, 2);
        assertEq(ledger.unclaimedHandFees(table), 2 * FEE);
        assertEq(ledger.unclaimedHandFees(other), 4);

        address[3] memory outsiders = [ownerOf(0), operator, treasury];
        for (uint256 i = 0; i < 3; i++) {
            vm.prank(outsiders[i]);
            vm.expectRevert(TableVault.NotRelayer.selector);
            ledger.claimHandFees(table);
        }
        vm.prank(relayer2);
        vm.expectRevert(TableVault.NotRelayer.selector);
        ledger.claimHandFees(table);
        vm.prank(relayer);
        vm.expectRevert(TableVault.NotRelayer.selector);
        ledger.claimHandFees(other);

        uint256 r2 = relayer2.balance;
        vm.prank(relayer2);
        ledger.claimHandFees(other);
        assertEq(relayer2.balance, r2 + 4);
        assertEq(ledger.unclaimedHandFees(table), 2 * FEE, "the other table's balance is untouched");
        assertEq(ledger.unclaimedHandFees(other), 0);
    }

    /// @dev Runs a whole hand on a table whose relayer is not the fixture default, then restores it.
    function _openStartAndSettleOther(uint32 other, uint64 id) internal {
        address saved = relayer;
        relayer = ledger.tableConfig(other).relayer;
        _beginHand(other, id);
        _playOut(id);
        _settle(id);
        relayer = saved;
    }

    function _seatAs(address rel, uint32 t, uint256 i, uint8 seat, uint128 amount) internal {
        address saved = relayer;
        relayer = rel;
        _seat(t, i, seat, amount);
        relayer = saved;
    }

    function test_claimNeverBlockedByPauseOrFlagsAndNeverTouchesPlayerMoney() public {
        _seats(2);
        _beginHand(table, 1);
        _playOut(1);
        _settle(1);
        vm.prank(operator);
        vault.pause();
        vm.prank(complianceSigner);
        reg.setFlags(relayer, 4);
        uint256 lobby0 = vault.lobbyBalance(ownerOf(0));
        uint128 s0 = _stack(0);
        uint128 s1 = _stack(1);
        vm.prank(relayer);
        ledger.claimHandFees(table);
        assertEq(vault.lobbyBalance(ownerOf(0)), lobby0);
        assertEq(_stack(0), s0);
        assertEq(_stack(1), s1);
        _balanceIdentity();
    }

    /// @dev A claim made while a fee hand is open pays only settled hands; the open hand's held fee stays.
    function test_claimWhileFeeHandOpenLeavesHeldFeeAndLaterVoidRefundsInFull() public {
        _seats(3);
        _beginHand(table, 1);
        _playOut(1);
        _settle(1);
        assertEq(ledger.unclaimedHandFees(table), 3 * FEE);
        uint128[3] memory before_;
        for (uint8 s = 0; s < 3; s++) {
            before_[s] = _stack(s);
        }

        _open(table, 2);
        _start(table, 2);
        assertEq(ledger.handFeeOf(2), FEE);
        for (uint8 s = 0; s < 3; s++) {
            assertEq(_stack(s), before_[s] - FEE, "second hand's fee is held");
        }
        uint256 gain = relayer.balance;
        vm.prank(relayer);
        ledger.claimHandFees(table);
        assertEq(relayer.balance - gain, 3 * FEE, "only the settled hand's fees are paid");
        assertEq(ledger.unclaimedHandFees(table), 0);
        assertEq(ledger.handFeeOf(2), FEE, "held fee of the open hand untouched");
        _balanceIdentity();
        vm.prank(relayer);
        vm.expectRevert(TableVault.NothingToClaim.selector);
        ledger.claimHandFees(table);

        _blinds(2);
        _warpBy(20);
        ledger.voidHand(2);
        for (uint8 s = 0; s < 3; s++) {
            assertEq(_stack(s), before_[s], "void refunds the held fee to every seat");
        }
        assertEq(ledger.unclaimedHandFees(table), 0, "a voided hand pays the relayer nothing");
        _balanceIdentity();
    }

    /// @dev A seat that asked to leave mid-hand is paid out after settle: start stack - fee +/- hand result.
    function test_leavingSeatPaidStartMinusFeePlusResult() public {
        _seats(2);
        _beginHand(table, 1);
        address leaver = ownerOf(1);
        assertEq(vault.lobbyBalance(leaver), 0);
        vm.prank(leaver);
        ledger.requestLeaveDirect(table);
        _balanceIdentity();
        _playOut(1);
        (uint8[] memory seats,) = _seatsOf(1);
        uint256 idx = seats[0] == 1 ? 0 : 1;
        (,,,,,, uint128[] memory committed,,) = ledger.handView(1);
        uint128 mine = committed[idx];
        vm.recordLogs();
        _settle(1);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint128 payout;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics[0] == HandLedger.HandSettled.selector) {
                (,,, uint128[] memory payouts) = abi.decode(logs[i].data, (bytes32, uint128, uint128, uint128[]));
                payout = payouts[idx];
            }
        }
        assertEq(vault.lobbyBalance(leaver), 1000 - FEE + payout - mine, "start - fee + result");
        (address o,,) = ledger.seatOf(table, 1);
        assertEq(o, address(0), "seat freed");
        assertEq(ledger.unclaimedHandFees(table), 2 * FEE);
        _balanceIdentity();
    }

    function test_relayerThatRefusesTelCannotLoseOrStealTheBalance() public {
        RefusingRelayer bad = new RefusingRelayer();
        uint32 t = _feeTable(address(bad), 3);
        _seatAs(address(bad), t, 0, 0, 1000);
        _seatAs(address(bad), t, 1, 1, 1000);
        _openStartAndSettleOther(t, 3);
        assertEq(ledger.unclaimedHandFees(t), 6);
        vm.expectRevert(TableVault.ClaimFailed.selector);
        bad.claim(ledger, t);
        assertEq(ledger.unclaimedHandFees(t), 6, "still owed after a failed push");
    }

    // ------------------------------------------------------------ voids return every wei

    function _assertWhole(uint32 t, uint256 total) internal view {
        uint256 sum = ledger.unsweptRake(t) + ledger.unclaimedHandFees(t);
        for (uint8 s = 0; s < 9; s++) {
            (, uint128 st,) = ledger.seatOf(t, s);
            sum += st;
        }
        assertEq(sum, total);
    }

    function test_voidInOpenedNeverChargedAnything() public {
        _seats(3);
        _open(table, 1);
        _warpBy(5);
        ledger.voidHand(1);
        for (uint8 s = 0; s < 3; s++) {
            assertEq(_stack(s), 1000);
        }
        assertEq(ledger.unclaimedHandFees(table), 0);
    }

    function test_voidAfterChargeReturnsFeeWithTheChips() public {
        _seats(3);
        _open(table, 1);
        _start(table, 1);
        _blinds(1);
        vm.recordLogs();
        _warpBy(20);
        ledger.voidHand(1);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool refunded;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics[0] == HandLedger.HandFeeRefunded.selector) {
                (uint256 fee, uint8 n) = abi.decode(logs[i].data, (uint256, uint8));
                assertEq(fee, FEE);
                assertEq(n, 3);
                refunded = true;
            }
        }
        assertTrue(refunded);
        for (uint8 s = 0; s < 3; s++) {
            assertEq(_stack(s), 1000, "every wei back, fee included");
        }
        assertEq(ledger.unclaimedHandFees(table), 0);
        assertEq(address(ledger).balance, 3000);
    }

    function test_forceExitVoidReturnsFee() public {
        _seats(2);
        _beginHand(table, 1);
        _doAct(1, 3, 100);
        _doAct(1, 2, 0);
        _playOut(1);
        address leaver = ownerOf(1);
        vm.prank(leaver);
        ledger.requestLeaveDirect(table);
        _warpBy(20);
        vm.prank(leaver);
        ledger.forceExit(table);
        assertEq(vault.lobbyBalance(leaver), 1000);
        assertEq(_stack(0), 1000);
        assertEq(ledger.unclaimedHandFees(table), 0);
        assertEq(address(ledger).balance, 1000);
    }

    function test_settleMismatchVoidReturnsFee() public {
        _seats(2);
        _beginHand(table, 1);
        _doAct(1, 3, 997);
        _doAct(1, 2, 0);
        bytes memory flop = _streetData(1, 1);
        flop[0] = bytes1(uint8(flop[0]) == 51 ? uint8(0) : uint8(flop[0]) + 1);
        vm.prank(relayer);
        ledger.dealStreet(1, 1, flop);
        _deal(1, 2);
        _deal(1, 3);
        _settle(1);
        assertEq(_phase(1), 7);
        assertEq(_stack(0), 1000);
        assertEq(_stack(1), 1000);
        assertEq(ledger.unclaimedHandFees(table), 0);
        assertEq(ledger.unsweptRake(table), 0);
    }

    /// @dev Over random fees and stacks a settled hand and a voided hand both conserve every wei.
    function testFuzz_feeConservesChips(uint8 feeRaw, uint16 stackA, uint16 stackB, uint16 stackC, bool voidIt) public {
        uint256 fee = bound(feeRaw, 0, 10);
        uint32 t = _feeTable(relayer, fee);
        uint128 a = uint128(bound(stackA, 100, 5000));
        uint128 b = uint128(bound(stackB, 100, 5000));
        uint128 c = uint128(bound(stackC, 100, 5000));
        _seat(t, 0, 0, a);
        _seat(t, 1, 1, b);
        _seat(t, 2, 2, c);
        uint256 total = uint256(a) + b + c;
        table = t;
        if (voidIt) {
            _open(t, 1);
            _start(t, 1);
            _blinds(1);
            assertEq(address(ledger).balance, _ledgerAccounted(t, 1));
            _warpBy(20);
            ledger.voidHand(1);
        } else {
            _beginHand(t, 1);
            assertEq(address(ledger).balance, _ledgerAccounted(t, 1));
            _playOut(1);
            _settle(1);
        }
        if (_phase(1) == 7) {
            assertEq(ledger.unclaimedHandFees(t), 0);
            assertEq(uint256(_stack(0)) + _stack(1) + _stack(2), total);
        } else if (_phase(1) == 6) {
            assertEq(ledger.unclaimedHandFees(t), 3 * fee);
        }
        assertLe(ledger.unsweptRake(t), 100);
        _assertWhole(t, total);
        assertEq(address(ledger).balance, total);
    }

    // ------------------------------------------------------------ seconds, not blocks

    function _betting() internal {
        _seats(3);
        _beginHand(table, 1);
    }

    function test_timeoutAllowedAfterSecondsWithNoNewBlock() public {
        _betting();
        uint256 blockBefore = block.number;
        _warpBy(5);
        assertEq(block.number, blockBefore);
        ledger.timeout(1); // actTimeout = 5 s: allowed exactly at the boundary
        assertEq(_nextSeq(1), 1);
    }

    function test_timeoutRefusedOneSecondEarlyEvenAfterManyBlocks() public {
        _betting();
        vm.roll(block.number + 10_000);
        _warpBy(4);
        vm.expectRevert(HandLedger.TooEarly.selector);
        ledger.timeout(1);
        _warpBy(1);
        ledger.timeout(1);
    }

    function test_timeoutForALeavingSeatNeedsNoWait() public {
        _betting();
        (uint8[] memory seats,) = _seatsOf(1);
        vm.prank(ownerOf(seats[_toAct(1)]));
        ledger.requestLeaveDirect(table);
        ledger.timeout(1);
        assertEq(_nextSeq(1), 1);
    }

    function test_voidInOpenedFollowsSecondsOnly() public {
        _seats(2);
        _open(table, 1);
        vm.roll(block.number + 10_000);
        _warpBy(4); // seedTimeout = 5 s
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.voidHand(1);
        _warpBy(1);
        ledger.voidHand(1);
        assertEq(_phase(1), 7);
    }

    function test_voidInOpenedAllowedWithNoNewBlock() public {
        _seats(2);
        _open(table, 1);
        uint256 blockBefore = block.number;
        _warpBy(5);
        assertEq(block.number, blockBefore);
        ledger.voidHand(1);
        assertEq(_phase(1), 7);
    }

    function test_voidInLaterPhasesFollowsSecondsOnly() public {
        _seats(2);
        // Blinds
        _open(table, 1);
        _start(table, 1);
        vm.roll(block.number + 10_000);
        _warpBy(19); // settleTimeout = 20 s
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.voidHand(1);
        _warpBy(1);
        ledger.voidHand(1);
        // AwaitDeal, no block mined
        _open(table, 2);
        _start(table, 2);
        _blinds(2);
        _warpBy(20);
        ledger.voidHand(2);
        // AwaitSettle
        _beginHand(table, 3);
        _playOut(3);
        vm.roll(block.number + 10_000);
        _warpBy(19);
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.voidHand(3);
        _warpBy(1);
        ledger.voidHand(3);
        assertEq(_phase(3), 7);
    }

    function test_forceExitFollowsSecondsOnly() public {
        _seats(2);
        _beginHand(table, 1);
        _playOut(1);
        address leaver = ownerOf(1);
        vm.prank(leaver);
        ledger.requestLeaveDirect(table);
        vm.roll(block.number + 10_000);
        _warpBy(19);
        vm.prank(leaver);
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.forceExit(table);
        _warpBy(1);
        uint256 blockBefore = block.number;
        vm.prank(leaver);
        ledger.forceExit(table);
        assertEq(block.number, blockBefore);
        assertEq(_phase(1), 7);
    }

    function test_progressMarkerIsATimestamp() public {
        _seats(2);
        uint256 t0 = clock;
        _open(table, 1);
        (, uint64 at,,,,,,,,) = ledger.handMeta(1);
        assertEq(at, t0);
        _warpBy(7);
        _start(table, 1);
        (, at,,,,,,,,) = ledger.handMeta(1);
        assertEq(at, t0 + 7);
    }
}
