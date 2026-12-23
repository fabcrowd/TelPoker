// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {Fixture} from "./Fixture.sol";
import {TableVault} from "../src/TableVault.sol";

/// @dev setBlindLevel: who may call it, when, how far, and that it moves nothing but the two blinds.
contract BlindsTest is Fixture {
    uint32 internal table;

    function setUp() public {
        _deploy();
        TableVault.TableConfig memory c = _cfg();
        c.maxBuyIn = 1000; // 100 big blinds of 10: twice doubled leaves 25, three times would leave 12
        table = _table(c);
        _seat(table, 0, 0, 1000);
        _seat(table, 1, 1, 1000);
    }

    function _set(uint8 level) internal {
        vm.prank(relayer);
        ledger.setBlindLevel(table, level);
    }

    function _refuse(uint8 level, bytes4 why) internal {
        vm.prank(relayer);
        vm.expectRevert(why);
        ledger.setBlindLevel(table, level);
    }

    function _expectBlinds(uint8 level, uint128 small, uint128 big) internal view {
        TableVault.TableConfig memory c = ledger.tableConfig(table);
        assertEq(c.smallBlind, small);
        assertEq(c.bigBlind, big);
        assertEq(ledger.blindLevelOf(table), level);
    }

    function test_onlyTheRelayerSetsTheLevel() public {
        address[3] memory others = [operator, ownerOf(0), treasury];
        for (uint256 i = 0; i < 3; i++) {
            vm.prank(others[i]);
            vm.expectRevert(TableVault.NotRelayer.selector);
            ledger.setBlindLevel(table, 1);
        }
        _refuse(0, TableVault.BadConfig.selector);
        _expectBlinds(0, 5, 10);
    }

    function test_eachLevelDoublesAndZeroGoesBack() public {
        vm.expectEmit(true, false, false, true);
        emit TableVault.BlindsChanged(table, 1, 10, 20);
        _set(1);
        _expectBlinds(1, 10, 20);
        _refuse(1, TableVault.BadConfig.selector);
        _set(2);
        _expectBlinds(2, 20, 40);
        _set(0);
        _expectBlinds(0, 5, 10);
    }

    function test_aRaiseStopsWhereTheLargestBuyInIsUnderTwentyBigBlinds() public {
        _refuse(3, TableVault.BadConfig.selector);
        _refuse(17, TableVault.BadConfig.selector);
        _refuse(255, TableVault.BadConfig.selector);
        _set(2);
        _refuse(3, TableVault.BadConfig.selector);
        _expectBlinds(2, 20, 40);
    }

    function test_neverDuringAHand() public {
        _beginHand(table, 1);
        _refuse(1, TableVault.HandInProgress.selector);
        _playOut(1);
        _refuse(1, TableVault.HandInProgress.selector);
        _settle(1);
        _set(1);
    }

    function test_theNextHandPostsTheNewBlindsAndConservesChips() public {
        _set(1);
        _beginHand(table, 1);
        (,,, uint128 bet,,, uint128[] memory committed,,) = ledger.handView(1);
        assertEq(bet, 20);
        assertEq(uint256(committed[0]) + committed[1], 30);
        _playOut(1);
        _settle(1);
        assertEq(address(ledger).balance, _ledgerAccounted(table, 0));
    }

    function test_movesNoMoneyAndKeepsTheOtherParameters() public {
        TableVault.TableConfig memory before = ledger.tableConfig(table);
        uint256 held = address(ledger).balance;
        _set(2);
        TableVault.TableConfig memory got = ledger.tableConfig(table);
        assertEq(address(ledger).balance, held);
        for (uint8 s = 0; s < 2; s++) {
            (, uint128 stack,) = ledger.seatOf(table, s);
            assertEq(stack, 1000);
        }
        got.smallBlind = before.smallBlind;
        got.bigBlind = before.bigBlind;
        assertEq(keccak256(abi.encode(got)), keccak256(abi.encode(before)));
    }

    function test_playersStillLeaveAfterARaise() public {
        _set(2);
        vm.prank(ownerOf(0));
        ledger.requestLeaveDirect(table);
        assertEq(vault.lobbyBalance(ownerOf(0)), 1000);
    }

    function testFuzz_levelsNeverLoseTheBlindsOfCreation(uint8 a, uint8 b) public {
        vm.startPrank(relayer);
        try ledger.setBlindLevel(table, a) {} catch {}
        try ledger.setBlindLevel(table, b) {} catch {}
        vm.stopPrank();
        uint8 level = ledger.blindLevelOf(table);
        _expectBlinds(level, uint128(5) << level, uint128(10) << level);
        assertLe(uint256(10) << level, 1000 / 20);
    }
}

/// @dev The test runner deploys contracts of any size; a chain refuses one over the EIP-170 limit.
contract CodeSizeTest is Fixture {
    function test_theContractsFitTheCodeSizeLimit() public {
        _deploy();
        assertLe(address(ledger).code.length, 24_576);
        assertLe(address(vault).code.length, 24_576);
    }
}
