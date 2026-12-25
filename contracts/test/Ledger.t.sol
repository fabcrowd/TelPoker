// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {Fixture} from "./Fixture.sol";
import {HandLedger} from "../src/HandLedger.sol";
import {TableVault} from "../src/TableVault.sol";
import {PlayerVault} from "../src/PlayerVault.sol";
import {SigLib} from "../src/SigLib.sol";
import {HandEvaluator, PotMath} from "../src/HandEvaluator.sol";

contract LedgerTest is Fixture {
    uint32 internal table;

    function setUp() public {
        _deploy();
        table = _table();
    }

    // ------------------------------------------------------------ helpers

    function _three() internal {
        _seat(table, 0, 0, 1000);
        _seat(table, 1, 1, 1000);
        _seat(table, 2, 2, 1000);
    }

    function _two() internal {
        _seat(table, 0, 0, 1000);
        _seat(table, 1, 1, 1000);
    }

    function _stack(uint8 seat) internal view returns (uint128 s) {
        (, s,) = ledger.seatOf(table, seat);
    }

    function _assertBalance() internal view {
        assertEq(address(ledger).balance, _ledgerAccounted(table, ledger.openHandOf(table)), "ledger balance");
    }

    function _call(uint64 handId) internal {
        assertTrue(_doAct(handId, 2, 0));
    }

    // ------------------------------------------------------------ createTable and views

    function test_createTableStoresConfigAndEmits() public {
        TableVault.TableConfig memory c = _cfg();
        c.maxSeats = 6;
        vm.expectEmit(true, false, false, false);
        emit TableVault.TableCreated(2, c);
        uint32 t2 = _table(c);
        assertEq(t2, 2);
        assertEq(ledger.tableCount(), 2);
        TableVault.TableConfig memory got = ledger.tableConfig(t2);
        assertEq(got.maxSeats, 6);
        assertEq(got.relayer, relayer);
        assertEq(got.rakeBps, 500);
        assertEq(ledger.unsweptRake(t2), 0);
        assertEq(ledger.openHandOf(t2), 0);
    }

    function test_createTableOnlyOperator() public {
        TableVault.TableConfig memory c = _cfg();
        vm.expectRevert(TableVault.NotOperator.selector);
        ledger.createTable(c);
    }

    function test_createTableRejectsBadConfigs() public {
        for (uint256 k = 0; k < 12; k++) {
            TableVault.TableConfig memory c = _cfg();
            if (k == 0) c.smallBlind = 0;
            if (k == 1) c.bigBlind = 4;
            if (k == 2) c.minBuyIn = 0;
            if (k == 3) c.minBuyIn = c.maxBuyIn + 1;
            if (k == 4) c.maxSeats = 1;
            if (k == 5) c.maxSeats = 10;
            if (k == 6) c.rakeBps = 1001;
            if (k == 7) c.actTimeout = 0;
            if (k == 8) c.seedTimeout = 0;
            if (k == 9) c.settleTimeout = 0;
            if (k == 10) c.relayer = address(0);
            if (k == 11) c.bigBlind = 0;
            vm.prank(operator);
            vm.expectRevert(TableVault.BadConfig.selector);
            ledger.createTable(c);
        }
    }

    function test_constructorsRejectZero() public {
        vm.expectRevert(TableVault.ZeroAddress.selector);
        new HandLedger(address(0), address(vault), treasury);
        vm.expectRevert(TableVault.ZeroAddress.selector);
        new HandLedger(operator, address(0), treasury);
        vm.expectRevert(TableVault.ZeroAddress.selector);
        new HandLedger(operator, address(vault), address(0));
    }

    function test_domainSeparatorMatchesSpec() public view {
        bytes32 want = keccak256(
            abi.encode(
                DOMAIN_TYPEHASH, keccak256("TelcoinPoker"), keccak256("slice-0"), block.chainid, address(ledger)
            )
        );
        assertEq(ledger.domainSeparator(), want);
    }

    function test_plainTelToLedgerReverts() public {
        vm.deal(ownerOf(1), 10);
        vm.prank(ownerOf(1));
        (bool ok,) = address(ledger).call{value: 10}("");
        assertFalse(ok);
        vm.prank(address(vault));
        vm.deal(address(vault), 1);
        (ok,) = address(ledger).call{value: 1}("");
        assertTrue(ok, "only the vault may send");
    }

    // ------------------------------------------------------------ buyIn

    function test_buyInSeatsPlayerAndMovesTel() public {
        _fund(0, 500);
        uint256 nonce = 77;
        uint64 dl = uint64(block.timestamp + 100);
        bytes memory sig = _buyInSig(table, 0, 4, 300, nonce, dl);
        vm.expectEmit(true, true, false, true);
        emit TableVault.BoughtIn(table, 4, ownerOf(0), 300);
        vm.prank(relayer);
        ledger.buyIn(ownerOf(0), table, 4, 300, nonce, dl, sig);
        (address o, uint128 st, bool lv) = ledger.seatOf(table, 4);
        assertEq(o, ownerOf(0));
        assertEq(st, 300);
        assertFalse(lv);
        (bool seated, uint8 seat) = ledger.seatOfOwner(table, ownerOf(0));
        assertTrue(seated);
        assertEq(seat, 4);
        assertEq(vault.lobbyBalance(ownerOf(0)), 200);
        assertEq(address(ledger).balance, 300);
        assertTrue(vault.isNonceUsed(ownerOf(0), nonce));
        _assertBalance();
    }

    function test_buyInRevertPaths() public {
        _fund(0, 5000);
        _fund(1, 5000);
        uint64 dl = uint64(block.timestamp + 100);
        bytes memory sig = _buyInSig(table, 0, 0, 200, 1, dl);

        vm.expectRevert(TableVault.NotRelayer.selector);
        ledger.buyIn(ownerOf(0), table, 0, 200, 1, dl, sig);

        vm.startPrank(relayer);
        vm.expectRevert(TableVault.BadSeat.selector);
        ledger.buyIn(ownerOf(0), table, 9, 200, 1, dl, sig);
        vm.expectRevert(TableVault.BadAmount.selector);
        ledger.buyIn(ownerOf(0), table, 0, 99, 1, dl, sig);
        vm.expectRevert(TableVault.BadAmount.selector);
        ledger.buyIn(ownerOf(0), table, 0, 10_001, 1, dl, sig);
        vm.expectRevert(TableVault.StaffAddress.selector);
        ledger.buyIn(treasury, table, 0, 200, 1, dl, sig);
        vm.expectRevert(TableVault.StaffAddress.selector);
        ledger.buyIn(operator, table, 0, 200, 1, dl, sig);
        vm.expectRevert(TableVault.StaffAddress.selector);
        ledger.buyIn(relayer, table, 0, 200, 1, dl, sig);
        vm.stopPrank();

        // wrong signer: owner 1's key signs for owner 0
        bytes memory bad = _relayedSig(
            keyPk(1),
            ownerOf(0),
            ledger.buyIn.selector,
            abi.encode(table, uint8(0), uint128(200)),
            1,
            dl,
            ledger.domainSeparator()
        );
        vm.prank(relayer);
        vm.expectRevert(TableVault.BadSigner.selector);
        ledger.buyIn(ownerOf(0), table, 0, 200, 1, dl, bad);

        // past deadline
        bytes memory late = _buyInSig(table, 0, 0, 200, 2, dl);
        vm.warp(block.timestamp + 101);
        vm.prank(relayer);
        vm.expectRevert(TableVault.Expired.selector);
        ledger.buyIn(ownerOf(0), table, 0, 200, 2, dl, late);
        vm.warp(block.timestamp - 101);

        // tampered amount
        vm.prank(relayer);
        vm.expectRevert(TableVault.BadSigner.selector);
        ledger.buyIn(ownerOf(0), table, 0, 201, 1, dl, sig);

        // malformed signature
        vm.prank(relayer);
        vm.expectRevert(SigLib.BadSignature.selector);
        ledger.buyIn(ownerOf(0), table, 0, 200, 1, dl, hex"1234");
    }

    function test_buyInSeatTakenAndAlreadySeated() public {
        _seat(table, 0, 0, 200);
        _fund(1, 1000);
        uint64 dl = uint64(block.timestamp + 100);
        bytes memory s1 = _buyInSig(table, 1, 0, 200, 5, dl);
        bytes memory s2 = _buyInSig(table, 0, 1, 200, 6, dl);
        vm.prank(relayer);
        vm.expectRevert(TableVault.SeatTaken.selector);
        ledger.buyIn(ownerOf(1), table, 0, 200, 5, dl, s1);
        vm.prank(relayer);
        vm.expectRevert(TableVault.AlreadySeated.selector);
        ledger.buyIn(ownerOf(0), table, 1, 200, 6, dl, s2);
    }

    function test_buyInReplayedNonceReverts() public {
        _fund(0, 1000);
        uint64 dl = uint64(block.timestamp + 100);
        bytes memory sig = _buyInSig(table, 0, 0, 200, 9, dl);
        vm.prank(relayer);
        ledger.buyIn(ownerOf(0), table, 0, 200, 9, dl, sig);
        vm.prank(ownerOf(0));
        ledger.requestLeaveDirect(table);
        vm.prank(relayer);
        vm.expectRevert(PlayerVault.NonceAlreadyUsed.selector);
        ledger.buyIn(ownerOf(0), table, 0, 200, 9, dl, sig);
    }

    function test_buyInCancelledNonceReverts() public {
        _fund(0, 1000);
        uint64 dl = uint64(block.timestamp + 100);
        bytes memory sig = _buyInSig(table, 0, 0, 200, 9, dl);
        vm.prank(ownerOf(0));
        vault.cancelNonce(9);
        vm.prank(relayer);
        vm.expectRevert(PlayerVault.NonceAlreadyUsed.selector);
        ledger.buyIn(ownerOf(0), table, 0, 200, 9, dl, sig);
    }

    function test_buyInNeedsAValidSessionKey() public {
        vm.deal(ownerOf(0), 1000);
        vm.prank(ownerOf(0));
        vault.deposit{value: 1000}();
        uint64 dl = uint64(block.timestamp + 100);
        bytes memory sig = _buyInSig(table, 0, 0, 200, 1, dl);
        vm.prank(relayer);
        vm.expectRevert(TableVault.BadSigner.selector); // no key authorized
        ledger.buyIn(ownerOf(0), table, 0, 200, 1, dl, sig);

        vm.prank(ownerOf(0));
        vault.authorizeSessionKey(vm.addr(keyPk(0)), uint64(block.timestamp + 50));
        vm.warp(block.timestamp + 60);
        dl = uint64(block.timestamp + 100);
        sig = _buyInSig(table, 0, 0, 200, 2, dl);
        vm.prank(relayer);
        vm.expectRevert(TableVault.BadSigner.selector); // key expired
        ledger.buyIn(ownerOf(0), table, 0, 200, 2, dl, sig);
    }

    function test_buyInRefusedWhenPausedOrFlaggedOrUnfunded() public {
        _fund(0, 1000);
        uint64 dl = uint64(block.timestamp + 100);
        bytes memory sig = _buyInSig(table, 0, 0, 200, 1, dl);
        vm.prank(operator);
        vault.pause();
        vm.prank(relayer);
        vm.expectRevert(PlayerVault.PausedError.selector);
        ledger.buyIn(ownerOf(0), table, 0, 200, 1, dl, sig);
        vm.prank(operator);
        vault.unpause();
        for (uint8 f = 1; f <= 7; f++) {
            vm.prank(complianceSigner);
            reg.setFlags(ownerOf(0), f);
            vm.prank(relayer);
            vm.expectRevert(PlayerVault.Flagged.selector);
            ledger.buyIn(ownerOf(0), table, 0, 200, 1, dl, sig);
        }
        vm.prank(complianceSigner);
        reg.setFlags(ownerOf(0), 0);
        // lobby of owner 1 is empty
        vm.deal(ownerOf(1), 1);
        vm.prank(ownerOf(1));
        vault.authorizeSessionKey(vm.addr(keyPk(1)), uint64(block.timestamp + 1 days));
        sig = _buyInSig(table, 1, 1, 200, 3, dl);
        vm.prank(relayer);
        vm.expectRevert(PlayerVault.InsufficientBalance.selector);
        ledger.buyIn(ownerOf(1), table, 1, 200, 3, dl, sig);
        // a failed buy-in leaves nothing behind
        assertEq(address(ledger).balance, 0);
        (address o,,) = ledger.seatOf(table, 0);
        assertEq(o, address(0));
    }

    // ------------------------------------------------------------ leaving

    function test_leaveBetweenHandsPaysAtOnce() public {
        _seat(table, 0, 3, 400);
        vm.expectEmit(true, true, false, true);
        emit TableVault.LeaveRequested(table, 3, ownerOf(0), true);
        vm.prank(ownerOf(0));
        ledger.requestLeaveDirect(table);
        assertEq(vault.lobbyBalance(ownerOf(0)), 400);
        (address o, uint128 st,) = ledger.seatOf(table, 3);
        assertEq(o, address(0));
        assertEq(st, 0);
        (bool seated,) = ledger.seatOfOwner(table, ownerOf(0));
        assertFalse(seated);
        assertEq(address(ledger).balance, 0);
        vm.prank(ownerOf(0));
        vault.withdraw(400);
        assertEq(ownerOf(0).balance, 400);
        // the seat can be taken again
        _seat(table, 1, 3, 100);
    }

    function test_relayedLeaveAndReplay() public {
        _seat(table, 0, 0, 400);
        uint64 dl = uint64(block.timestamp + 100);
        bytes memory sig = _leaveSig(table, 0, 41, dl);
        vm.expectRevert(TableVault.NotRelayer.selector);
        ledger.requestLeave(ownerOf(0), table, 41, dl, sig);
        vm.prank(relayer);
        ledger.requestLeave(ownerOf(0), table, 41, dl, sig);
        assertEq(vault.lobbyBalance(ownerOf(0)), 400);
        _seat(table, 0, 0, 100);
        vm.prank(relayer);
        vm.expectRevert(PlayerVault.NonceAlreadyUsed.selector);
        ledger.requestLeave(ownerOf(0), table, 41, dl, sig);
        // a signature for another table does not verify
        bytes memory other = _leaveSig(table + 1, 0, 42, dl);
        vm.prank(relayer);
        vm.expectRevert(TableVault.BadSigner.selector);
        ledger.requestLeave(ownerOf(0), table, 42, dl, other);
        // expired
        bytes memory old = _leaveSig(table, 0, 43, dl);
        vm.warp(dl + 1);
        vm.prank(relayer);
        vm.expectRevert(TableVault.Expired.selector);
        ledger.requestLeave(ownerOf(0), table, 43, dl, old);
    }

    function test_leaveNotSeatedAndTwice() public {
        vm.prank(ownerOf(0));
        vm.expectRevert(TableVault.NotSeated.selector);
        ledger.requestLeaveDirect(table);
        _three();
        _beginHand(table, 1);
        vm.prank(ownerOf(0));
        ledger.requestLeaveDirect(table);
        vm.prank(ownerOf(0));
        vm.expectRevert(TableVault.AlreadyLeaving.selector);
        ledger.requestLeaveDirect(table);
    }

    function test_leaveDuringHandIsMarkedAndPaidAtSettle() public {
        _three();
        _beginHand(table, 1);
        vm.expectEmit(true, true, false, true);
        emit TableVault.LeaveRequested(table, 1, ownerOf(1), false);
        vm.prank(ownerOf(1));
        ledger.requestLeaveDirect(table);
        (,, bool lv) = ledger.seatOf(table, 1);
        assertTrue(lv);
        assertEq(vault.lobbyBalance(ownerOf(1)), 0);
        _assertBalance();
        // the leaving seat is folded at once through timeout when it is its turn
        _playOutWithTimeouts(1);
        _settle(1);
        (address o,,) = ledger.seatOf(table, 1);
        assertEq(o, address(0), "freed");
        assertGt(vault.lobbyBalance(ownerOf(1)), 0);
        assertEq(address(ledger).balance, _stackSum() + ledger.unsweptRake(table));
    }

    function _playOutWithTimeouts(uint64 handId) internal {
        for (uint256 g = 0; g < 80; g++) {
            uint8 phase = _phase(handId);
            if (phase == 5) return;
            if (phase == 3) {
                (,,, uint8 ns,,,,,,) = ledger.handMeta(handId);
                _deal(handId, ns);
            } else {
                (uint8[] memory seats,) = _seatsOf(handId);
                (,, bool lv) = ledger.seatOf(table, seats[_toAct(handId)]);
                if (lv) {
                    ledger.timeout(handId);
                } else {
                    uint8 pos = _toAct(handId);
                    (,,,,,,,,, uint128[] memory sc) = ledger.handMeta(handId);
                    (,,, uint128 bet,,,,,) = ledger.handView(handId);
                    _doAct(handId, sc[pos] < bet ? 2 : 1, 0);
                }
            }
        }
        revert("no finish");
    }

    function _stackSum() internal view returns (uint256 t) {
        for (uint8 s = 0; s < 9; s++) {
            t += _stack(s);
        }
    }

    function test_leaveNeverBlockedByPause() public {
        _seat(table, 0, 0, 300);
        vm.prank(operator);
        vault.pause();
        vm.prank(ownerOf(0));
        ledger.requestLeaveDirect(table);
        vm.prank(ownerOf(0));
        vault.withdraw(300);
        assertEq(ownerOf(0).balance, 300);
    }

    function test_seatOutsideSnapshotLeavesAtOnceDuringAHand() public {
        _two();
        _beginHand(table, 1);
        _seat(table, 2, 5, 500); // joins while the hand is open
        vm.prank(ownerOf(2));
        ledger.requestLeaveDirect(table);
        assertEq(vault.lobbyBalance(ownerOf(2)), 500);
        _assertBalance();
    }

    // ------------------------------------------------------------ openHand

    function test_openHandReverts() public {
        _three();
        bytes32 sh = keccak256("x");
        vm.expectRevert(TableVault.NotRelayer.selector);
        ledger.openHand(table, 1, sh);
        vm.startPrank(relayer);
        vm.expectRevert(HandLedger.HandExists.selector);
        ledger.openHand(table, 0, sh);
        vm.expectRevert(HandLedger.SeedHashUsed.selector);
        ledger.openHand(table, 1, bytes32(0));
        ledger.openHand(table, 1, sh);
        vm.expectRevert(HandLedger.HandAlreadyOpen.selector);
        ledger.openHand(table, 2, keccak256("y"));
        vm.stopPrank();
        assertEq(ledger.openHandOf(table), 1);
    }

    function test_openHandRefusesUsedHandIdAndSeedHash() public {
        _two();
        _beginHand(table, 1);
        _playOut(1);
        _settle(1);
        vm.startPrank(relayer);
        vm.expectRevert(HandLedger.HandExists.selector);
        ledger.openHand(table, 1, keccak256("fresh"));
        vm.expectRevert(HandLedger.SeedHashUsed.selector);
        ledger.openHand(table, 2, keccak256(abi.encodePacked(_server(1))));
        vm.stopPrank();
    }

    function test_openHandRefusedWhenPausedOrTooFewPlayers() public {
        _seat(table, 0, 0, 500);
        vm.prank(relayer);
        vm.expectRevert(HandLedger.NotEnoughPlayers.selector);
        ledger.openHand(table, 1, keccak256("a"));
        _seat(table, 1, 1, 500);
        vm.prank(operator);
        vault.pause();
        vm.prank(relayer);
        vm.expectRevert(HandLedger.PausedError.selector);
        ledger.openHand(table, 1, keccak256("a"));
        vm.prank(operator);
        vault.unpause();
        vm.prank(relayer);
        ledger.openHand(table, 1, keccak256("a"));
    }

    function test_snapshotSkipsSeatsWithoutAValidKey() public {
        _three();
        vm.prank(ownerOf(2));
        vault.revokeSessionKey();
        _open(table, 1);
        (uint8[] memory seats,) = _seatsOf(1);
        assertEq(seats.length, 2);
        assertEq(seats[0], 0);
        assertEq(seats[1], 1);
    }

    function test_snapshotRecordsKeysAndStacksInEvent() public {
        _three();
        vm.recordLogs();
        _open(table, 1);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics[0] == HandLedger.HandOpened.selector) {
                (bytes32 sh, uint8 buttonSeat, uint8[] memory seats, address[] memory owners, address[] memory keys, uint128[] memory stacks) =
                    abi.decode(logs[i].data, (bytes32, uint8, uint8[], address[], address[], uint128[]));
                assertEq(sh, keccak256(abi.encodePacked(_server(1))));
                assertEq(buttonSeat, 0);
                assertEq(seats.length, 3);
                for (uint256 k = 0; k < 3; k++) {
                    assertEq(seats[k], k);
                    assertEq(owners[k], ownerOf(k));
                    assertEq(keys[k], vm.addr(keyPk(k)));
                    assertEq(stacks[k], 1000);
                }
                found = true;
            }
        }
        assertTrue(found);
    }

    function test_buttonRotatesThroughSnapshotSeats() public {
        _seat(table, 0, 1, 1000);
        _seat(table, 1, 4, 1000);
        _seat(table, 2, 7, 1000);
        uint8[4] memory want = [1, 4, 7, 1];
        for (uint64 h = 1; h <= 4; h++) {
            _beginHand(table, h);
            (uint8[] memory seats, uint8 button) = _seatsOf(h);
            assertEq(seats[button], want[h - 1]);
            // everybody folds to the big blind so the hand ends fast
            while (_phase(h) == 4) {
                _doAct(h, 0, 0);
            }
            _settle(h);
        }
    }

    function test_headsUpButtonPostsSmallBlindAndActsFirst() public {
        _two();
        _beginHand(table, 1);
        (uint8[] memory seats, uint8 button) = _seatsOf(1);
        assertEq(button, 0);
        (,,,,, uint128[] memory stacks, uint128[] memory committed,,) = ledger.handView(1);
        assertEq(committed[0], 5, "button is the small blind");
        assertEq(committed[1], 10);
        assertEq(stacks[0], 995);
        assertEq(stacks[1], 990);
        assertEq(_toAct(1), 0, "button acts first heads-up");
        assertEq(seats.length, 2);
        _assertBalance();
    }

    // ------------------------------------------------------------ startHand, blinds and deals

    function test_startHandReverts() public {
        _three();
        _open(table, 1);
        (bytes32[] memory seeds, bytes[] memory sigs) = _seedsAndSigs(table, 1);

        vm.expectRevert(TableVault.NotRelayer.selector);
        ledger.startHand(1, seeds, sigs);
        vm.startPrank(relayer);
        vm.expectRevert(HandLedger.UnknownHand.selector);
        ledger.startHand(99, seeds, sigs);
        bytes32[] memory few = new bytes32[](2);
        vm.expectRevert(HandLedger.BadSeedCount.selector);
        ledger.startHand(1, few, sigs);
        bytes[] memory fewSigs = new bytes[](2);
        vm.expectRevert(HandLedger.BadSeedCount.selector);
        ledger.startHand(1, seeds, fewSigs);
        // seed tampered at position 1
        bytes32 keep = seeds[1];
        seeds[1] = keccak256("other");
        vm.expectRevert(abi.encodeWithSelector(HandLedger.BadSeedSignature.selector, 1));
        ledger.startHand(1, seeds, sigs);
        seeds[1] = keep;
        ledger.startHand(1, seeds, sigs);
        vm.expectRevert(HandLedger.BadPhase.selector);
        ledger.startHand(1, seeds, sigs);
        vm.stopPrank();
    }

    function test_postBlindReverts() public {
        _two();
        _open(table, 1);
        vm.startPrank(relayer);
        vm.expectRevert(HandLedger.BadPhase.selector);
        ledger.postBlind(1, 0);
        vm.stopPrank();
        _start(table, 1);
        vm.expectRevert(TableVault.NotRelayer.selector);
        ledger.postBlind(1, 0);
        vm.startPrank(relayer);
        vm.expectRevert(HandLedger.WrongBlindSeat.selector);
        ledger.postBlind(1, 1); // small blind is the button heads-up
        ledger.postBlind(1, 0);
        vm.expectRevert(HandLedger.WrongBlindSeat.selector);
        ledger.postBlind(1, 0);
        ledger.postBlind(1, 1);
        vm.expectRevert(HandLedger.BadPhase.selector);
        ledger.postBlind(1, 1);
        vm.stopPrank();
    }

    function test_shortBlindsAreAllInButBetToMatchIsFull() public {
        TableVault.TableConfig memory c = _cfg();
        c.minBuyIn = 1;
        uint32 t2 = _table(c);
        _seat(t2, 0, 0, 3);
        _seat(t2, 1, 1, 1000);
        _seat(t2, 2, 2, 1000);
        // positions 0,1,2; button 0, small blind seat 1, big blind seat 2: make the big blind short
        // by re-seating: use a table where seat 2 holds 6
        uint32 t3 = _table(c);
        _seat(t3, 3, 0, 1000);
        _seat(t3, 4, 1, 1000);
        _seat(t3, 5, 2, 6);
        _beginHand(t3, 1);
        (,,, uint128 bet,, uint128[] memory stacks, uint128[] memory committed,,) = ledger.handView(1);
        assertEq(bet, 10, "full big blind");
        assertEq(committed[2], 6);
        assertEq(stacks[2], 0);
        assertEq(_phase(1), 4);
        assertEq(_toAct(1), 0);
    }

    // ------------------------------------------------------------ one seat can bet against a short big blind

    /// @dev Seats `amounts` in seat order on a fresh table (position 0 is the button) and deals hand 1.
    function _shortHand(uint128[] memory amounts) internal returns (uint32 t) {
        TableVault.TableConfig memory c = _cfg();
        c.minBuyIn = 1;
        t = _table(c);
        for (uint256 i = 0; i < amounts.length; i++) {
            _seat(t, i, uint8(i), amounts[i]);
        }
        _beginHand(t, 1);
    }

    function _headsUp(uint128 a, uint128 b) internal returns (uint32) {
        uint128[] memory amounts = new uint128[](2);
        (amounts[0], amounts[1]) = (a, b);
        return _shortHand(amounts);
    }

    function _threeHanded(uint128 a, uint128 b, uint128 d) internal returns (uint32) {
        uint128[] memory amounts = new uint128[](3);
        (amounts[0], amounts[1], amounts[2]) = (a, b, d);
        return _shortHand(amounts);
    }

    function _assertAsked(uint8 pos) internal view {
        assertEq(_phase(1), 4, "betting");
        assertEq(_toAct(1), pos, "actor");
    }

    function test_coveredBlindBelowSmallBlindAsksNobodyAndReturnsTheRest() public {
        uint32 t = _headsUp(1000, 3);
        assertEq(_phase(1), 3, "no action is asked");
        vm.expectRevert(HandLedger.BadPhase.selector);
        ledger.timeout(1);
        _playOut(1);
        assertEq(_nextSeq(1), 0);
        _settle(1);
        (, uint128 covering,) = ledger.seatOf(t, 0);
        (, uint128 short_,) = ledger.seatOf(t, 1);
        // lost, split or won: the 2 chips nobody matched always come back
        assertTrue(covering == 997 || covering == 1000 || covering == 1003, "covering stack");
        assertEq(uint256(covering) + short_, 1003);
        assertEq(address(ledger).balance, _ledgerAccounted(t, 0));
    }

    function test_coveredBlindEqualToSmallBlindAsksNobody() public {
        _headsUp(1000, 5);
        assertEq(_phase(1), 3);
    }

    function test_bigBlindAboveSmallBlindStillAsksTheSmallBlind() public {
        uint32 t = _headsUp(1000, 7);
        _assertAsked(0);
        _call(1);
        assertEq(_phase(1), 3);
        (,,,,,, uint128[] memory committed,,) = ledger.handView(1);
        assertEq(committed[0], 10);
        assertEq(committed[1], 7);
        _playOut(1);
        _settle(1);
        (, uint128 covering,) = ledger.seatOf(t, 0);
        assertGe(covering, 993, "the 3 uncalled chips came back");
    }

    function test_coveredBlindAfterTheThirdSeatFolds() public {
        _threeHanded(1000, 1000, 3);
        _assertAsked(0);
        assertTrue(_doAct(1, 0, 0));
        assertEq(_phase(1), 3);
    }

    function test_coveredBlindThirdSeatCallsSoTheSmallBlindIsAsked() public {
        _threeHanded(1000, 1000, 3);
        _call(1);
        _assertAsked(1);
        (,,, uint128 bet,,,,,) = ledger.handView(1);
        assertEq(bet, 10);
        _call(1);
        (,,,,,, uint128[] memory committed,,) = ledger.handView(1);
        assertEq(committed[1], 10);
    }

    function test_coveredBlindWithTheThirdSeatAllInBelowTheSmallBlind() public {
        _threeHanded(4, 1000, 3);
        _call(1);
        assertEq(_phase(1), 3);
    }

    function test_thirdSeatAllInAboveTheSmallBlindStillAsksIt() public {
        _threeHanded(8, 1000, 3);
        _call(1);
        _assertAsked(1);
    }

    function test_laterStreetShortCallEndsTheStreet() public {
        _headsUp(1000, 30);
        _call(1);
        assertTrue(_doAct(1, 1, 0));
        _deal(1, 1);
        assertTrue(_doAct(1, 1, 0));
        assertTrue(_doAct(1, 3, 50));
        _call(1);
        assertEq(_phase(1), 3);
    }

    function test_bigBlindFacingAShortSmallBlindIsNotAsked() public {
        _headsUp(3, 1000);
        assertEq(_phase(1), 3);
    }

    function test_dealStreetReverts() public {
        _three();
        _open(table, 1);
        _start(table, 1);
        _blinds(1);
        bytes memory c0 = _streetData(1, 0);
        bytes memory flop = _streetData(1, 1);
        vm.expectRevert(TableVault.NotRelayer.selector);
        ledger.dealStreet(1, 0, c0);
        vm.startPrank(relayer);
        vm.expectRevert(HandLedger.BadStreet.selector);
        ledger.dealStreet(1, 1, flop);
        vm.expectRevert(HandLedger.BadHoleCommitments.selector);
        ledger.dealStreet(1, 0, abi.encode(new bytes32[](2)));
        ledger.dealStreet(1, 0, c0);
        vm.expectRevert(HandLedger.BadPhase.selector);
        ledger.dealStreet(1, 1, flop);
        vm.stopPrank();
        // play the preflop to the flop
        _call(1);
        _call(1);
        assertTrue(_doAct(1, 1, 0));
        assertEq(_phase(1), 3);
        vm.startPrank(relayer);
        vm.expectRevert(HandLedger.BadCards.selector);
        ledger.dealStreet(1, 1, hex"0102");
        vm.expectRevert(HandLedger.BadStreet.selector);
        ledger.dealStreet(1, 2, hex"01");
        ledger.dealStreet(1, 1, flop);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ act

    function test_actStaleSeqReturnsFalseAndChangesNothing() public {
        _three();
        _beginHand(table, 1);
        (uint32 t, , uint256 pk) = _actor(1);
        uint64 dl = uint64(block.timestamp + 1 hours);
        bytes memory sig = _actSig(1, t, pk, 0, 2, 0, dl);
        vm.prank(relayer);
        assertTrue(ledger.act(1, 0, 2, 0, dl, sig));
        (,,,,, uint128[] memory before,,,) = ledger.handView(1);
        vm.prank(relayer);
        assertFalse(ledger.act(1, 0, 2, 0, dl, sig));
        vm.prank(ownerOf(1));
        assertFalse(ledger.actDirect(1, 0, 2, 0, dl, sig));
        vm.prank(ownerOf(2));
        assertFalse(ledger.actDirect(1, 0, 0, 0, dl, sig));
        (,,,, uint32 seq, uint128[] memory afterS,,,) = ledger.handView(1);
        assertEq(seq, 1);
        for (uint256 i = 0; i < 3; i++) {
            assertEq(afterS[i], before[i]);
        }
        // a seq in the future also returns false
        vm.prank(relayer);
        assertFalse(ledger.act(1, 5, 2, 0, dl, sig));
    }

    function test_actRevertPaths() public {
        _three();
        _beginHand(table, 1);
        (uint32 t,, uint256 pk) = _actor(1);
        uint64 dl = uint64(block.timestamp + 1 hours);
        bytes memory good = _actSig(1, t, pk, 0, 2, 0, dl);
        bytes memory wrong = _actSig(1, t, keyPk(1), 0, 2, 0, dl);
        bytes memory otherTable = _actSig(1, t + 1, pk, 0, 2, 0, dl);
        bytes memory otherHand = _actSig(2, t, pk, 0, 2, 0, dl);
        uint64 past = uint64(block.timestamp - 1);
        bytes memory pastSig = _actSig(1, t, pk, 0, 2, 0, past);
        vm.expectRevert(TableVault.NotRelayer.selector);
        ledger.act(1, 0, 2, 0, dl, good);
        vm.startPrank(relayer);
        vm.expectRevert(HandLedger.UnknownHand.selector);
        ledger.act(77, 0, 2, 0, dl, good);
        vm.expectRevert(TableVault.BadSigner.selector);
        ledger.act(1, 0, 2, 0, dl, wrong);
        // tampered fields
        vm.expectRevert(TableVault.BadSigner.selector);
        ledger.act(1, 0, 1, 0, dl, good);
        vm.expectRevert(TableVault.BadSigner.selector);
        ledger.act(1, 0, 2, 0, dl + 1, good);
        // signature for another table or another hand
        vm.expectRevert(TableVault.BadSigner.selector);
        ledger.act(1, 0, 2, 0, dl, otherTable);
        vm.expectRevert(TableVault.BadSigner.selector);
        ledger.act(1, 0, 2, 0, dl, otherHand);
        // past deadline
        vm.expectRevert(TableVault.Expired.selector);
        ledger.act(1, 0, 2, 0, past, pastSig);
        vm.expectRevert(SigLib.BadSignature.selector);
        ledger.act(1, 0, 2, 0, dl, hex"00");
        vm.stopPrank();
        assertEq(_nextSeq(1), 0, "nothing applied");
    }

    function _try(uint64 handId, uint8 action, uint128 amount, bytes4 err) internal {
        (uint32 t,, uint256 pk) = _actor(handId);
        uint32 seq = _nextSeq(handId);
        uint64 dl = uint64(block.timestamp + 1 hours);
        bytes memory sig = _actSig(handId, t, pk, seq, action, amount, dl);
        vm.prank(relayer);
        vm.expectRevert(err);
        ledger.act(handId, seq, action, amount, dl, sig);
    }

    function test_illegalActionsRevert() public {
        _three();
        _beginHand(table, 1); // button (pos 0) to act facing 10; min raise-to 20
        _try(1, 1, 0, HandLedger.IllegalAction.selector); // check while a call is owed
        _try(1, 0, 5, HandLedger.IllegalAction.selector); // amount on a fold
        _try(1, 2, 5, HandLedger.IllegalAction.selector); // amount on a call
        _try(1, 1, 5, HandLedger.IllegalAction.selector); // amount on a check
        _try(1, 4, 0, HandLedger.IllegalAction.selector); // unknown action
        _try(1, 3, 10, HandLedger.IllegalAction.selector); // raise-to not above the bet
        _try(1, 3, 5, HandLedger.IllegalAction.selector); // below the bet
        _try(1, 3, 19, HandLedger.IllegalAction.selector); // short of a full raise, not all in
        _try(1, 3, 1001, HandLedger.IllegalAction.selector); // above the stack
        assertEq(_nextSeq(1), 0);
        assertTrue(_doAct(1, 3, 20)); // legal min raise
        assertTrue(_doAct(1, 2, 0)); // small blind calls
        assertTrue(_doAct(1, 2, 0)); // big blind calls; raiser has acted
        assertEq(_phase(1), 3);
        _deal(1, 1);
        // postflop: first to act is the small blind; call is not owed so check is legal, call is not
        _try(1, 2, 0, HandLedger.IllegalAction.selector);
        _try(1, 3, 5, HandLedger.IllegalAction.selector); // below the min bet (big blind), not all in
        assertTrue(_doAct(1, 3, 10)); // bet of one big blind
    }

    function test_actedSeatCannotRaiseAgainAfterAShortAllIn() public {
        TableVault.TableConfig memory c = _cfg();
        c.minBuyIn = 1;
        uint32 t = _table(c);
        _seat(t, 0, 0, 1000);
        _seat(t, 1, 1, 1000);
        _seat(t, 2, 2, 25);
        // pos 0 button acts first (3-handed): raise to 20; small blind folds; big blind (25, posted 10) all-in to 25
        _beginHand(t, 1);
        assertTrue(_doAct(1, 3, 20)); // pos 0 raises to 20
        assertTrue(_doAct(1, 2, 0)); // pos 1 (sb) calls
        assertTrue(_doAct(1, 3, 25)); // pos 2 (bb) all in for 25: short raise (needs 30)
        // pos 0 had acted since the last full raise... it was the raiser, and the short raise does not reopen
        assertEq(_toAct(1), 0);
        _try(1, 3, 60, HandLedger.IllegalAction.selector);
        assertTrue(_doAct(1, 2, 0));
        // pos 1 acted too (called): may not raise either
        _try(1, 3, 100, HandLedger.IllegalAction.selector);
        assertTrue(_doAct(1, 2, 0));
        assertEq(_phase(1), 3);
    }

    function test_actDirectOnlyBySeatOwner() public {
        _three();
        _beginHand(table, 1);
        (uint32 t, uint8 seat, uint256 pk) = _actor(1);
        uint64 dl = uint64(block.timestamp + 1 hours);
        bytes memory sig = _actSig(1, t, pk, 0, 2, 0, dl);
        (address o,,) = ledger.seatOf(table, seat);
        vm.prank(ownerOf(2) == o ? ownerOf(1) : ownerOf(2));
        vm.expectRevert(HandLedger.NotYourSeat.selector);
        ledger.actDirect(1, 0, 2, 0, dl, sig);
        vm.prank(relayer);
        vm.expectRevert(HandLedger.NotYourSeat.selector);
        ledger.actDirect(1, 0, 2, 0, dl, sig);
        vm.prank(o);
        assertTrue(ledger.actDirect(1, 0, 2, 0, dl, sig));
        assertEq(_nextSeq(1), 1);
    }

    function test_actWhenNotBettingReverts() public {
        _three();
        _open(table, 1);
        _start(table, 1);
        uint64 dl = uint64(block.timestamp + 1 hours);
        vm.prank(relayer);
        vm.expectRevert(HandLedger.BadPhase.selector);
        ledger.act(1, 0, 2, 0, dl, new bytes(65));
    }

    // ------------------------------------------------------------ timeout

    function test_timeoutRules() public {
        _three();
        vm.expectRevert(HandLedger.UnknownHand.selector);
        ledger.timeout(1);
        _open(table, 1);
        vm.expectRevert(HandLedger.BadPhase.selector);
        ledger.timeout(1);
        _start(table, 1);
        _blinds(1);
        _deal(1, 0);
        vm.expectRevert(HandLedger.TooEarly.selector);
        ledger.timeout(1);
        vm.warp(block.timestamp + 4);
        vm.expectRevert(HandLedger.TooEarly.selector);
        ledger.timeout(1);
        vm.warp(block.timestamp + 1);
        uint8 actor = _toAct(1);
        ledger.timeout(1); // owes a call: folds
        (,,,,,,, uint16 folded,) = ledger.handView(1);
        assertEq(folded, uint16(1) << actor);
        assertEq(_nextSeq(1), 1);
        // a late signed action for the consumed seq returns false
        (uint32 t, , uint256 pk) = _actor(1);
        uint64 dl = uint64(block.timestamp + 1 hours);
        bytes memory late = _actSig(1, t, pk, 0, 2, 0, dl);
        vm.prank(relayer);
        assertFalse(ledger.act(1, 0, 2, 0, dl, late));
    }

    function test_timeoutChecksWhenFree() public {
        _two();
        _beginHand(table, 1);
        _doAct(1, 2, 0); // button calls
        // big blind has the option: owes nothing
        vm.warp(block.timestamp + 5);
        ledger.timeout(1);
        (,,,,,,, uint16 folded,) = ledger.handView(1);
        assertEq(folded, 0, "a check, not a fold");
        assertEq(_phase(1), 3);
    }

    // ------------------------------------------------------------ whole hands

    function _scores(uint64 handId, uint16 folded) internal view returns (uint32[] memory sc) {
        (uint8[] memory seats,) = _seatsOf(handId);
        uint256 n = seats.length;
        uint8[52] memory deck = _deck(handId);
        sc = new uint32[](n);
        uint8[7] memory c;
        for (uint256 k = 0; k < 5; k++) {
            c[2 + k] = deck[2 * n + k];
        }
        for (uint256 i = 0; i < n; i++) {
            if ((folded >> i) & 1 == 1) continue;
            c[0] = deck[2 * i];
            c[1] = deck[2 * i + 1];
            sc[i] = HandEvaluator.rank7(c);
        }
    }

    function test_showdownPaysWhatTheCardsSay() public {
        for (uint64 h = 1; h <= 4; h++) {
            _three();
            _beginHand(table, h);
            _playOut(h);
            (,,,,,, uint128[] memory committed, uint16 folded,) = ledger.handView(h);
            uint32[] memory sc = _scores(h, folded);
            (uint128[] memory payouts, uint128 rake, uint128 uncalled) =
                PotMath.compute(committed, folded, sc, 500, 100, true);
            assertEq(uncalled, 0);
            uint128[] memory before = new uint128[](3);
            for (uint8 s = 0; s < 3; s++) {
                before[s] = _stack(s);
            }
            _settle(h);
            for (uint8 s = 0; s < 3; s++) {
                assertEq(_stack(s), before[s] + payouts[s]);
            }
            assertEq(ledger.unsweptRake(table), rake);
            assertEq(ledger.openHandOf(table), 0);
            assertEq(_phase(h), 6);
            _assertBalance();
            // sweep and reset the table for the next iteration
            if (rake > 0) {
                vm.prank(relayer);
                ledger.sweepRake(table);
                assertEq(treasury.balance, rake);
                vm.deal(treasury, 0);
            }
            for (uint8 s = 0; s < 3; s++) {
                vm.prank(ownerOf(s));
                ledger.requestLeaveDirect(table);
                uint256 bal = vault.lobbyBalance(ownerOf(s));
                vm.prank(ownerOf(s));
                vault.withdraw(bal);
            }
            assertEq(address(ledger).balance, 0);
        }
    }

    function test_foldOutPreflopPaysBigBlindAndNoRake() public {
        _three();
        _beginHand(table, 1);
        _doAct(1, 0, 0); // button folds
        _doAct(1, 0, 0); // small blind folds
        assertEq(_phase(1), 5);
        vm.recordLogs();
        _settle(1);
        assertEq(_stack(0), 1000);
        assertEq(_stack(1), 995);
        assertEq(_stack(2), 1005);
        assertEq(ledger.unsweptRake(table), 0);
        _assertBalance();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics[0] == HandLedger.HandSettled.selector) {
                (bytes32 seed, uint128 rake, uint128 uncalled, uint128[] memory payouts) =
                    abi.decode(logs[i].data, (bytes32, uint128, uint128, uint128[]));
                assertEq(seed, _server(1));
                assertEq(rake, 0);
                assertEq(uncalled, 5);
                assertEq(payouts[0], 0);
                assertEq(payouts[1], 0);
                assertEq(payouts[2], 15);
                found = true;
            }
        }
        assertTrue(found);
    }

    function test_allInRunOutDealsStreetsBackToBack() public {
        _two();
        _beginHand(table, 1);
        _doAct(1, 3, 1000); // button all in
        _doAct(1, 2, 0); // big blind calls
        assertEq(_phase(1), 3);
        (,,, uint8 ns,,,,,,) = ledger.handMeta(1);
        assertEq(ns, 1);
        _deal(1, 1);
        assertEq(_phase(1), 3);
        _deal(1, 2);
        assertEq(_phase(1), 3);
        _deal(1, 3);
        assertEq(_phase(1), 5);
        (,,,,,, uint128[] memory committed, uint16 folded, uint8 board) = ledger.handView(1);
        assertEq(board, 5);
        (uint128[] memory payouts, uint128 rake,) =
            PotMath.compute(committed, folded, _scores(1, folded), 500, 100, true);
        assertEq(rake, 100);
        _settle(1);
        assertEq(_stack(0), payouts[0]);
        assertEq(_stack(1), payouts[1]);
        assertEq(uint256(_stack(0)) + _stack(1) + 100, 2000);
        _assertBalance();
    }

    function test_unequalAllInReturnsUncalledPart() public {
        _seat(table, 0, 0, 300);
        _seat(table, 1, 1, 1000);
        _beginHand(table, 1);
        _doAct(1, 3, 300); // short stack all in
        _doAct(1, 3, 1000); // big stack shoves over it: raise-to 1000
        // the first seat is all in: nobody can bet, big stack's bet is above, street over
        assertEq(_phase(1), 3);
        _deal(1, 1);
        _deal(1, 2);
        _deal(1, 3);
        _settle(1);
        // the larger stack always gets 700 back
        assertGe(_stack(1), 700);
        _assertBalance();
    }

    // ------------------------------------------------------------ settle

    function test_settleReverts() public {
        _two();
        _beginHand(table, 1);
        vm.expectRevert(TableVault.NotRelayer.selector);
        ledger.settle(1, _server(1));
        vm.startPrank(relayer);
        vm.expectRevert(HandLedger.UnknownHand.selector);
        ledger.settle(9, _server(1));
        vm.expectRevert(HandLedger.BadPhase.selector);
        ledger.settle(1, _server(1));
        vm.stopPrank();
        _playOut(1);
        vm.startPrank(relayer);
        vm.expectRevert(HandLedger.BadSeed.selector);
        ledger.settle(1, keccak256("not the seed"));
        ledger.settle(1, _server(1));
        vm.expectRevert(HandLedger.BadPhase.selector);
        ledger.settle(1, _server(1));
        vm.stopPrank();
    }

    function test_zeroStackSeatIsFreedAtHandEnd() public {
        _seat(table, 0, 0, 300);
        _seat(table, 1, 1, 300);
        _beginHand(table, 1);
        _doAct(1, 3, 300);
        _doAct(1, 2, 0);
        _deal(1, 1);
        _deal(1, 2);
        _deal(1, 3);
        _settle(1);
        // one of them lost everything and the seat is freed with zero credited
        uint256 empty;
        for (uint8 s = 0; s < 2; s++) {
            (address o,,) = ledger.seatOf(table, s);
            if (o == address(0)) empty++;
        }
        (,,,,,, uint128[] memory committed,,) = ledger.handView(1);
        assertEq(committed[0] + committed[1], 0);
        assertLe(empty, 1);
        if (_stack(0) == 0) {
            (bool seated,) = ledger.seatOfOwner(table, ownerOf(0));
            assertFalse(seated);
        }
        _assertBalance();
    }

    // ------------------------------------------------------------ sweepRake

    function test_sweepRake() public {
        vm.expectRevert(TableVault.NotRelayer.selector);
        ledger.sweepRake(table);
        vm.prank(relayer);
        vm.expectRevert(TableVault.NothingToSweep.selector);
        ledger.sweepRake(table);
        _two();
        _beginHand(table, 1);
        _doAct(1, 3, 1000);
        _doAct(1, 2, 0);
        _deal(1, 1);
        _deal(1, 2);
        _deal(1, 3);
        _settle(1);
        assertEq(ledger.unsweptRake(table), 100);
        vm.expectEmit(true, true, false, true);
        emit TableVault.RakeSwept(table, treasury, 100);
        vm.prank(relayer);
        ledger.sweepRake(table);
        assertEq(treasury.balance, 100);
        assertEq(ledger.unsweptRake(table), 0);
        _assertBalance();
        vm.prank(relayer);
        vm.expectRevert(TableVault.NothingToSweep.selector);
        ledger.sweepRake(table);
    }

    function test_voidHandAndForceExitBasics() public {
        _two();
        _open(table, 1);
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.voidHand(1);
        vm.expectRevert(HandLedger.UnknownHand.selector);
        ledger.voidHand(2);
        vm.warp(block.timestamp + 5);
        ledger.voidHand(1);
        assertEq(_phase(1), 7);
        assertEq(ledger.openHandOf(table), 0);
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.voidHand(1);
        vm.expectRevert(TableVault.NotSeated.selector);
        vm.prank(ownerOf(5));
        ledger.forceExit(table);
        vm.expectRevert(HandLedger.NotLeaving.selector);
        vm.prank(ownerOf(0));
        ledger.forceExit(table);
        _assertBalance();
    }
}
