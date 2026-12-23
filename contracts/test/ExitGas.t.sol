// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {Fixture} from "./Fixture.sol";
import {TableVault} from "../src/TableVault.sol";

/// @dev Pins the gas of the four exits a player sends from a wallet with a fixed limit. No estimate serves them (three wait
///      for a contract timeout, the leave request costs more if the hand ends before it is included), so a call that needs
///      more than the limit runs out of gas and the player cannot get out.
///      If one of these tests fails because the contract grew, raise the limit in web/src/lib/table/chain.ts and the
///      server's in server/src/table/relayer.ts (DEFAULT_GAS_LIMITS), then the constants here.
///      Isolation makes every call its own transaction: storage is cold and `gasTotalUsed` holds the transaction's base
///      cost and calldata, before refunds. Without it the calls that build the hand warm the storage and hide half
///      of the cost of a void (362,202 instead of 734,206).
/// forge-config: default.isolate = true
contract ExitGasTest is Fixture {
    uint256 internal constant PAGE_VOID_LIMIT = 800_000; // voidHand and forceExit
    uint256 internal constant PAGE_TIMEOUT_LIMIT = 500_000;
    uint256 internal constant PAGE_LEAVE_LIMIT = 150_000; // requestLeaveDirect
    /// @dev Above the 21,000 base plus the calldata of a one-argument call, so the call gets no more than the page's limit leaves it.
    uint256 internal constant TX_OVERHEAD = 22_000;

    uint8 internal constant AWAIT_DEAL = 3;
    uint8 internal constant BETTING = 4;
    uint8 internal constant AWAIT_SETTLE = 5;
    uint8 internal constant VOIDED = 7;
    uint8 internal constant CALL = 2;
    uint8 internal constant RAISE = 3;

    uint256 internal constant SEATS = 9;
    uint128 internal constant BUY_IN = 1000;
    uint64 internal constant HAND = 1;

    uint32 internal table;
    TableVault.TableConfig internal cfg;

    /// @dev Nine seats in a hand that waits for its first action. Each buy-in is the whole deposit, so every lobby balance is 0.
    function setUp() public {
        _deploy();
        cfg = _cfg();
        cfg.handFee = 1;
        table = _table(cfg);
        for (uint256 i = 0; i < SEATS; i++) {
            _seat(table, i, uint8(i), BUY_IN);
        }
        _beginHand(table, HAND);
    }

    /// @dev The dearest void: all nine stacks and lobby balances go from zero to non-zero, and every seat is paid and freed.
    function _allInAllLeavingPastTimeout() internal {
        _doAct(HAND, RAISE, BUY_IN - uint128(cfg.handFee));
        while (_phase(HAND) == BETTING) {
            _doAct(HAND, CALL, 0);
        }
        assertEq(_phase(HAND), AWAIT_DEAL);
        for (uint256 i = 0; i < SEATS; i++) {
            (address owner, uint128 stack,) = ledger.seatOf(table, uint8(i));
            assertEq(stack, 0);
            assertEq(vault.lobbyBalance(owner), 0);
            vm.prank(owner);
            ledger.requestLeaveDirect(table);
        }
        vm.warp(vm.getBlockTimestamp() + cfg.settleTimeout);
    }

    function _assertVoidedAndPaid() internal view {
        assertEq(_phase(HAND), VOIDED);
        for (uint256 i = 0; i < SEATS; i++) {
            assertEq(vault.lobbyBalance(ownerOf(i)), BUY_IN);
        }
    }

    function test_forceExitOfNineAllInLeavingSeatsFitsThePageLimit() public {
        _allInAllLeavingPastTimeout();
        vm.prank(ownerOf(0));
        ledger.forceExit{gas: PAGE_VOID_LIMIT - TX_OVERHEAD}(table);
        uint256 used = vm.lastFrameGas().gasTotalUsed;
        emit log_named_uint("forceExit, 9 all-in leaving seats, transaction gas", used);
        assertLt(used, PAGE_VOID_LIMIT);
        _assertVoidedAndPaid();
    }

    function test_voidHandOfNineAllInLeavingSeatsFitsThePageLimit() public {
        _allInAllLeavingPastTimeout();
        vm.prank(ownerOf(0));
        ledger.voidHand{gas: PAGE_VOID_LIMIT - TX_OVERHEAD}(HAND);
        uint256 used = vm.lastFrameGas().gasTotalUsed;
        emit log_named_uint("voidHand, 9 all-in leaving seats, transaction gas", used);
        assertLt(used, PAGE_VOID_LIMIT);
        _assertVoidedAndPaid();
    }

    function _timeout() internal returns (uint256 used) {
        vm.warp(vm.getBlockTimestamp() + cfg.actTimeout);
        vm.prank(ownerOf(0));
        ledger.timeout{gas: PAGE_TIMEOUT_LIMIT - TX_OVERHEAD}(HAND);
        used = vm.lastFrameGas().gasTotalUsed;
        assertLt(used, PAGE_TIMEOUT_LIMIT);
    }

    /// @dev Every turn of the first street times out, down to the one that ends the betting.
    function test_everyTimeoutOfANineSeatStreetFitsThePageLimit() public {
        uint256 most;
        while (_phase(HAND) == BETTING) {
            uint256 used = _timeout();
            if (used > most) most = used;
        }
        assertEq(_phase(HAND), AWAIT_SETTLE);
        emit log_named_uint("timeout, 9 seats folding in turn, most transaction gas", most);
    }

    /// @dev Sends seat 8's own leave request with the page's limit and returns the transaction's gas.
    function _leaveWithPageLimit(uint32 atTable, address owner) internal returns (uint256 used) {
        vm.prank(owner);
        ledger.requestLeaveDirect{gas: PAGE_LEAVE_LIMIT - TX_OVERHEAD}(atTable);
        used = vm.lastFrameGas().gasTotalUsed;
    }

    /// @dev The dear path releases the seat: it is cleared and its stack is the first credit of an empty lobby balance.
    function _assertReleasedWithinMargin(uint32 atTable, address owner, uint256 used) internal view {
        (address seated,,) = ledger.seatOf(atTable, uint8(SEATS - 1));
        assertEq(seated, address(0));
        assertGt(vault.lobbyBalance(owner), 0);
        assertLe(used * 130, PAGE_LEAVE_LIMIT * 100, "less than 30% above the dearest leave request");
    }

    /// @dev The cheap path only marks the seat. A limit above ten times its use would cost the player on Telcoin Network.
    function test_leaveRequestDuringAHandIsNotUnderATenthOfThePageLimit() public {
        address owner = ownerOf(SEATS - 1);
        uint256 used = _leaveWithPageLimit(table, owner);
        emit log_named_uint("requestLeaveDirect during a hand, transaction gas", used);
        (,, bool leaving) = ledger.seatOf(table, uint8(SEATS - 1));
        assertTrue(leaving);
        assertGt(used * 10, PAGE_LEAVE_LIMIT, "the limit is ten times the cheapest leave request");
    }

    function test_leaveRequestAtATableBetweenHandsFitsThePageLimit() public {
        uint32 idle = _table(cfg);
        _seat(idle, 100, uint8(SEATS - 1), BUY_IN);
        address owner = ownerOf(100);
        assertEq(vault.lobbyBalance(owner), 0);
        uint256 used = _leaveWithPageLimit(idle, owner);
        emit log_named_uint("requestLeaveDirect between hands, first credit, transaction gas", used);
        _assertReleasedWithinMargin(idle, owner, used);
    }

    /// @dev The case the page meets when a hand settles before the request is included: hand fees wait unclaimed.
    function test_leaveRequestAfterASettledHandFitsThePageLimit() public {
        _playOut(HAND);
        _settle(HAND);
        address owner = ownerOf(SEATS - 1);
        assertGt(ledger.unclaimedHandFees(table), 0);
        assertEq(vault.lobbyBalance(owner), 0);
        uint256 used = _leaveWithPageLimit(table, owner);
        emit log_named_uint("requestLeaveDirect after a settled hand, first credit, transaction gas", used);
        _assertReleasedWithinMargin(table, owner, used);
    }

    /// @dev The dearest timeout: everyone called, so the big blind's check closes the street with nine seats' bets to reset.
    function test_timeoutThatClosesANineSeatStreetFitsThePageLimit() public {
        for (uint256 i = 1; i < SEATS; i++) {
            _doAct(HAND, CALL, 0);
        }
        assertEq(_phase(HAND), BETTING);
        uint256 used = _timeout();
        assertEq(_phase(HAND), AWAIT_DEAL);
        emit log_named_uint("timeout that closes a 9-seat street, transaction gas", used);
    }
}
