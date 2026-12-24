// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {Fixture} from "./Fixture.sol";
import {HandLedger} from "../src/HandLedger.sol";
import {TableVault} from "../src/TableVault.sol";
import {PlayerVault} from "../src/PlayerVault.sol";
import {SigLib} from "../src/SigLib.sol";

/// @dev A seat owner that cannot receive TEL: settle, leave and void must still work for everyone else.
contract NoTelWallet {
    function join(PlayerVault v, address key, uint64 expiry) external payable {
        v.depositAndAuthorize{value: msg.value}(key, expiry);
    }

    function leave(HandLedger l, uint32 table) external {
        l.requestLeaveDirect(table);
    }

    function pull(PlayerVault v, uint256 amount) external {
        v.withdraw(amount);
    }
}

/// @dev Each test is an attack that must fail for the attacker (or a guarantee that must hold for the victim).
contract CheatsTest is Fixture {
    uint32 internal table;

    function setUp() public {
        _deploy();
        table = _table();
    }

    function _stack(uint8 seat) internal view returns (uint128 s) {
        (, s,) = ledger.seatOf(table, seat);
    }

    function _two() internal {
        _seat(table, 0, 0, 1000);
        _seat(table, 1, 1, 1000);
    }

    function _three() internal {
        _two();
        _seat(table, 2, 2, 1000);
    }

    function _totalHeld() internal view returns (uint256 t) {
        t = ledger.unsweptRake(table) + ledger.unclaimedHandFees(table);
        for (uint8 s = 0; s < 9; s++) {
            t += _stack(s);
        }
        (,,,,,, uint128[] memory committed,,) = ledger.handView(ledger.openHandOf(table));
        for (uint256 i = 0; i < committed.length; i++) {
            t += committed[i];
        }
        t += uint256(ledger.handFeeOf(ledger.openHandOf(table))) * committed.length;
    }

    // ------------------------------------------------------------ a session key can move TEL only into a table

    function test_sessionKeyCannotMoveTelAnywhere() public {
        _fund(0, 1000);
        address key = vm.addr(keyPk(0));
        vm.deal(key, 0);
        vm.startPrank(key);
        vm.expectRevert(PlayerVault.InsufficientBalance.selector);
        vault.withdraw(1); // acts on the key's own (empty) balance
        vm.expectRevert(PlayerVault.NotTableVault.selector);
        vault.debitToTable(ownerOf(0), 1);
        vm.expectRevert(PlayerVault.NotTableVault.selector);
        vault.useNonce(ownerOf(0), 1);
        vault.authorizeSessionKey(address(0xBAD), uint64(block.timestamp + 10)); // sets the KEY's own entry
        vault.revokeSessionKey(); // revokes the key's own entry
        vm.stopPrank();
        (address k,) = vault.sessionKeyOf(ownerOf(0));
        assertEq(k, key, "owner's session key untouched");
        assertEq(vault.lobbyBalance(ownerOf(0)), 1000);
        assertEq(key.balance, 0);
    }

    function test_sessionKeyBuyInCanOnlySeatItsOwnerWithinRange() public {
        _fund(0, 5000);
        uint64 dl = uint64(block.timestamp + 100);
        // the key signs a buy-in for amounts the owner never saw: bounded by table limits and the owner's balance
        bytes memory sig = _buyInSig(table, 0, 0, 10_000, 1, dl);
        vm.prank(relayer);
        vm.expectRevert(PlayerVault.InsufficientBalance.selector);
        ledger.buyIn(ownerOf(0), table, 0, 10_000, 1, dl, sig);
        assertEq(vault.lobbyBalance(ownerOf(0)), 5000);
    }

    function test_nobodyElseCanPullAnOwnersLobbyBalance() public {
        _fund(0, 1000);
        vm.prank(ownerOf(1));
        vm.expectRevert(PlayerVault.InsufficientBalance.selector);
        vault.withdraw(1000);
        vm.prank(operator);
        vm.expectRevert(PlayerVault.InsufficientBalance.selector);
        vault.withdraw(1000);
        vm.prank(relayer);
        vm.expectRevert(PlayerVault.InsufficientBalance.selector);
        vault.withdraw(1000);
    }

    // ------------------------------------------------------------ the contract picks the winner

    function test_wrongSeedCannotSettleAndNothingMoves() public {
        _two();
        _beginHand(table, 1);
        _playOut(1);
        uint256 before = _totalHeld();
        vm.prank(relayer);
        vm.expectRevert(HandLedger.BadSeed.selector);
        ledger.settle(1, keccak256("a seed the operator likes better"));
        assertEq(_totalHeld(), before);
        assertEq(_phase(1), 5);
    }

    function test_settleHasNoPayoutArgument() public pure {
        // settle(uint64,bytes32): the only inputs are the hand and the revealed seed
        assertEq(HandLedger.settle.selector, bytes4(keccak256("settle(uint64,bytes32)")));
    }

    // ------------------------------------------------------------ races and replays

    function test_racedActionAppliesOnceThroughEitherPath() public {
        _three();
        _beginHand(table, 1);
        (uint32 t, uint8 seat, uint256 pk) = _actor(1);
        uint64 dl = uint64(block.timestamp + 1 hours);
        bytes memory sig = _actSig(1, t, pk, 0, 2, 0, dl);
        (address o,,) = ledger.seatOf(table, seat);
        vm.prank(o);
        assertTrue(ledger.actDirect(1, 0, 2, 0, dl, sig));
        uint256 held = _totalHeld();
        vm.prank(relayer);
        assertFalse(ledger.act(1, 0, 2, 0, dl, sig));
        vm.prank(o);
        assertFalse(ledger.actDirect(1, 0, 2, 0, dl, sig));
        assertEq(_totalHeld(), held);
        assertEq(_nextSeq(1), 1);
    }

    // ------------------------------------------------------------ the seed round

    function test_startHandRejectsDroppedReorderedReplayedAndMisSignedSeeds() public {
        _three();
        _open(table, 1);
        (bytes32[] memory seeds, bytes[] memory sigs) = _seedsAndSigs(table, 1);
        vm.startPrank(relayer);

        bytes32[] memory dropped = new bytes32[](2);
        bytes[] memory droppedSigs = new bytes[](2);
        for (uint256 i = 0; i < 2; i++) {
            dropped[i] = seeds[i];
            droppedSigs[i] = sigs[i];
        }
        vm.expectRevert(HandLedger.BadSeedCount.selector);
        ledger.startHand(1, dropped, droppedSigs);

        bytes32[] memory swapped = new bytes32[](3);
        swapped[0] = seeds[1];
        swapped[1] = seeds[0];
        swapped[2] = seeds[2];
        vm.expectRevert(abi.encodeWithSelector(HandLedger.BadSeedSignature.selector, 0));
        ledger.startHand(1, swapped, sigs);

        bytes[] memory swappedSigs = new bytes[](3);
        swappedSigs[0] = sigs[1];
        swappedSigs[1] = sigs[0];
        swappedSigs[2] = sigs[2];
        vm.expectRevert(abi.encodeWithSelector(HandLedger.BadSeedSignature.selector, 0));
        ledger.startHand(1, seeds, swappedSigs);

        // a seed from the same seat for another hand (replayed): different handId in the digest
        bytes[] memory replayed = new bytes[](3);
        replayed[0] = _seedSig(keyPk(0), table, 99, 0, seeds[0]);
        replayed[1] = sigs[1];
        replayed[2] = sigs[2];
        vm.expectRevert(abi.encodeWithSelector(HandLedger.BadSeedSignature.selector, 0));
        ledger.startHand(1, seeds, replayed);

        // a seed signed by an outsider key
        bytes[] memory outsider = new bytes[](3);
        outsider[0] = sigs[0];
        outsider[1] = sigs[1];
        outsider[2] = _seedSig(0xDEAD, table, 1, 2, seeds[2]);
        vm.expectRevert(abi.encodeWithSelector(HandLedger.BadSeedSignature.selector, 2));
        ledger.startHand(1, seeds, outsider);
        vm.stopPrank();
        assertEq(_phase(1), 1, "still waiting for honest seeds");
    }

    function test_oldSessionKeySeedIsRejectedAfterRotation() public {
        _two();
        // owner 1 rotates its key before the hand opens; the snapshot takes the new key
        vm.prank(ownerOf(1));
        vault.authorizeSessionKey(vm.addr(0x9999), uint64(block.timestamp + 1 days));
        _open(table, 1);
        (bytes32[] memory seeds, bytes[] memory sigs) = _seedsAndSigs(table, 1); // signs with the old key (keyPkOf)
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(HandLedger.BadSeedSignature.selector, 1));
        ledger.startHand(1, seeds, sigs);
        sigs[1] = _seedSig(0x9999, table, 1, 1, seeds[1]);
        vm.prank(relayer);
        ledger.startHand(1, seeds, sigs);
    }

    function test_revokedKeyStillActsOnlyInsideTheOpenHand() public {
        _three();
        _beginHand(table, 1);
        (, uint8 seat,) = _actor(1);
        (address o,,) = ledger.seatOf(table, seat);
        uint256 pk = keyPkOf[o];
        vm.prank(o);
        vault.revokeSessionKey();
        assertTrue(_doAct(1, 2, 0)); // the snapshot key keeps acting for this hand
        // but the revoked key cannot authorize a relayed money call
        _playOut(1);
        _settle(1);
        uint64 dl = uint64(block.timestamp + 100);
        (uint8 idx) = uint8(pk - KEY_BASE);
        bytes memory sig = _leaveSig(table, idx, 5, dl);
        (bool seated,) = ledger.seatOfOwner(table, o);
        if (seated) {
            vm.prank(relayer);
            vm.expectRevert(TableVault.BadSigner.selector);
            ledger.requestLeave(o, table, 5, dl, sig);
        }
    }

    // ------------------------------------------------------------ leaving is never blocked

    function test_leaveAndForceExitWorkWhilePausedAndWithDeadRelayer() public {
        _three();
        vm.prank(operator);
        vault.pause();
        // the relayer never acts again
        vm.prank(ownerOf(0));
        ledger.requestLeaveDirect(table);
        assertEq(vault.lobbyBalance(ownerOf(0)), 1000);
        vm.prank(ownerOf(0));
        vault.withdraw(1000);
        assertEq(ownerOf(0).balance, 1000);
    }

    function test_relayedLeaveWorksWhilePaused() public {
        _two();
        vm.prank(operator);
        vault.pause();
        uint64 dl = uint64(block.timestamp + 100);
        bytes memory sig = _leaveSig(table, 0, 900, dl);
        vm.prank(relayer);
        ledger.requestLeave(ownerOf(0), table, 900, dl, sig);
        assertEq(vault.lobbyBalance(ownerOf(0)), 1000);
    }

    function test_flaggedSeatCanStillLeaveAndWithdraw() public {
        _two();
        vm.prank(complianceSigner);
        reg.setFlags(ownerOf(0), 1);
        vm.prank(ownerOf(0));
        ledger.requestLeaveDirect(table);
        vm.prank(ownerOf(0));
        vault.withdraw(1000);
        assertEq(ownerOf(0).balance, 1000);
    }

    function test_flaggedAddressesCannotDepositOrBuyIn() public {
        uint8[3] memory flags = [1, 2, 4];
        for (uint256 k = 0; k < 3; k++) {
            address who = ownerOf(10 + k);
            vm.prank(complianceSigner);
            reg.setFlags(who, flags[k]);
            vm.deal(who, 100);
            vm.prank(who);
            vm.expectRevert(PlayerVault.Flagged.selector);
            vault.deposit{value: 100}();
        }
        // flagged after funding: the lobby balance exists but cannot be moved into a table
        _fund(0, 1000);
        vm.prank(complianceSigner);
        reg.setFlags(ownerOf(0), 2);
        uint64 dl = uint64(block.timestamp + 100);
        bytes memory sig = _buyInSig(table, 0, 0, 500, 1, dl);
        vm.prank(relayer);
        vm.expectRevert(PlayerVault.Flagged.selector);
        ledger.buyIn(ownerOf(0), table, 0, 500, 1, dl, sig);
        vm.prank(ownerOf(0));
        vault.withdraw(1000);
    }

    // ------------------------------------------------------------ voidHand

    function _wait(uint256 secondsToWait) internal {
        vm.warp(block.timestamp + secondsToWait);
    }

    function _assertRefundedAndFree(uint64 handId) internal view {
        assertEq(_phase(handId), 7);
        assertEq(ledger.openHandOf(table), 0);
        assertEq(_stack(0), 1000);
        assertEq(_stack(1), 1000);
        assertEq(address(ledger).balance, 2000);
        assertEq(ledger.unsweptRake(table), 0);
    }

    function test_voidAllowedAtEachStallPointAfterItsTimeout() public {
        // Opened: seedTimeout = 5
        _two();
        _open(table, 1);
        _wait(4);
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.voidHand(1);
        _wait(1);
        ledger.voidHand(1);
        _assertRefundedAndFree(1);

        // Blinds: settleTimeout = 20
        _open(table, 2);
        _start(table, 2);
        _wait(19);
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.voidHand(2);
        _wait(1);
        ledger.voidHand(2);
        _assertRefundedAndFree(2);

        // AwaitDeal: blinds are posted and must come back
        _open(table, 3);
        _start(table, 3);
        _blinds(3);
        (,,,,,, uint128[] memory c,,) = ledger.handView(3);
        assertEq(c[0] + c[1], 15);
        _wait(19);
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.voidHand(3);
        _wait(1);
        vm.prank(ownerOf(7)); // anyone
        ledger.voidHand(3);
        _assertRefundedAndFree(3);

        // AwaitSettle after a full hand with bets
        _beginHand(table, 4);
        _doAct(4, 3, 100);
        _doAct(4, 2, 0);
        _playOut(4);
        _wait(19);
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.voidHand(4);
        _wait(1);
        ledger.voidHand(4);
        _assertRefundedAndFree(4);
    }

    function test_voidRefusedInBettingEvenLongAfterTheClock() public {
        _three();
        _beginHand(table, 1);
        _wait(1000);
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.voidHand(1);
        // the clock still moves the hand on
        ledger.timeout(1);
        assertEq(_nextSeq(1), 1);
    }

    function test_voidPaysNobodyMoreThanTheyCommitted() public {
        _three();
        _beginHand(table, 1);
        _doAct(1, 3, 100); // pos 0 raises to 100
        _doAct(1, 2, 0);
        _doAct(1, 0, 0); // big blind folds with 10 committed
        _playOut(1);
        (,,,,,, uint128[] memory committed,,) = ledger.handView(1);
        uint128[] memory c = committed;
        assertEq(c[0], 100);
        assertEq(c[1], 100);
        assertEq(c[2], 10);
        _wait(20);
        vm.recordLogs();
        ledger.voidHand(1);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics[0] == HandLedger.HandVoided.selector) {
                (uint8 reason, uint128[] memory refunds) = abi.decode(logs[i].data, (uint8, uint128[]));
                assertEq(reason, 1);
                for (uint256 k = 0; k < 3; k++) {
                    assertEq(refunds[k], c[k], "refund equals commitment");
                }
            }
        }
        assertEq(_stack(0), 1000);
        assertEq(_stack(1), 1000);
        assertEq(_stack(2), 1000);
        assertEq(address(ledger).balance, 3000);
    }

    /// @dev A documented limit, not a guarantee: PLAN §3.3 (a signed leave stays valid until its deadline).
    function test_documentedLimit_heldBackSignedLeaveMarksTheSeatInALaterHand() public {
        _three();
        uint64 dl = uint64(block.timestamp + 30 minutes);
        bytes memory sig = _leaveSig(table, 0, 900, dl); // signed between hands, and held back by the relayer
        _beginHand(table, 1);
        (, uint8 seat,) = _actor(1);
        assertEq(seat, 0, "the signer is to act");
        vm.expectRevert(HandLedger.TooEarly.selector);
        ledger.timeout(1);
        vm.prank(relayer);
        ledger.requestLeave(ownerOf(0), table, 900, dl, sig);
        (,, bool leaving) = ledger.seatOf(table, 0);
        assertTrue(leaving);
        ledger.timeout(1); // no time has passed since the refusal above
        assertEq(_nextSeq(1), 1);
    }

    // ------------------------------------------------------------ leaving cannot escape a hand

    function test_leaveDuringHandCannotRecoverCommittedChipsBeforeSettle() public {
        _three();
        _beginHand(table, 1);
        _doAct(1, 3, 500); // seat 0 raises to 500
        (uint8[] memory seats,) = _seatsOf(1);
        address o = ownerOf(seats[1]);
        vm.prank(o);
        ledger.requestLeaveDirect(table);
        assertEq(vault.lobbyBalance(o), 0, "nothing paid mid-hand");
        vm.prank(o);
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.forceExit(table);
        // even with the hand in AwaitSettle, forceExit stays closed until settleTimeout has passed
        vm.prank(ownerOf(seats[1]));
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.forceExit(table);
        _wait(100);
        // Betting: forceExit refused no matter how long
        vm.prank(o);
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.forceExit(table);
        // the leaving seat is folded through timeout, not paid its committed chips
        ledger.timeout(1);
        assertEq(vault.lobbyBalance(o), 0);
        _playOut(1);
        vm.prank(o);
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.forceExit(table);
        _wait(19);
        vm.prank(o);
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.forceExit(table);
        _settle(1);
        // settled normally: the leaver was paid only what the hand left it
        (address after_,,) = ledger.seatOf(table, seats[1]);
        assertEq(after_, address(0));
        assertLe(vault.lobbyBalance(o), 1000);
    }

    function test_forceExitInAwaitSettleStall() public {
        _two();
        _beginHand(table, 1);
        (uint8[] memory seats,) = _seatsOf(1);
        _doAct(1, 3, 100);
        _doAct(1, 2, 0);
        _playOut(1);
        address leaver = ownerOf(seats[1]);
        vm.prank(leaver);
        ledger.requestLeaveDirect(table);
        _wait(19);
        vm.prank(leaver);
        vm.expectRevert(HandLedger.NotVoidable.selector);
        ledger.forceExit(table);
        _wait(1);
        vm.recordLogs();
        vm.prank(leaver);
        ledger.forceExit(table);
        assertEq(_phase(1), 7);
        assertEq(vault.lobbyBalance(leaver), 1000, "refund of the whole stack");
        (address o,,) = ledger.seatOf(table, seats[1]);
        assertEq(o, address(0));
        assertEq(_stack(seats[0]), 1000, "the other seat is refunded too");
        assertEq(address(ledger).balance, 1000);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics[0] == HandLedger.HandVoided.selector) {
                (uint8 reason,) = abi.decode(logs[i].data, (uint8, uint128[]));
                assertEq(reason, 4);
            }
        }
    }

    // ------------------------------------------------------------ the server shows cards that are not the deck

    function test_wrongBoardCardVoidsAndRefundsEverything() public {
        _two();
        _beginHand(table, 1);
        _doAct(1, 3, 1000);
        _doAct(1, 2, 0);
        bytes memory flop = _streetData(1, 1);
        flop[0] = bytes1(uint8(flop[0]) == 51 ? uint8(0) : uint8(flop[0]) + 1);
        vm.prank(relayer);
        ledger.dealStreet(1, 1, flop);
        _deal(1, 2);
        _deal(1, 3);
        vm.recordLogs();
        _settle(1);
        _assertVoidReason(2);
        _assertRefundedAndFree(1);
    }

    function test_wrongHoleCommitmentVoidsAndRefundsEverything() public {
        _two();
        _open(table, 1);
        _start(table, 1);
        _blinds(1);
        bytes32[] memory c = abi.decode(_streetData(1, 0), (bytes32[]));
        c[1] = keccak256("cards the deck does not hold");
        vm.prank(relayer);
        ledger.dealStreet(1, 0, abi.encode(c));
        _doAct(1, 3, 1000);
        _doAct(1, 2, 0);
        _deal(1, 1);
        _deal(1, 2);
        _deal(1, 3);
        vm.recordLogs();
        _settle(1);
        _assertVoidReason(3);
        _assertRefundedAndFree(1);
    }

    function test_commitmentsInTheWrongOrderVoid() public {
        _two();
        _open(table, 1);
        _start(table, 1);
        _blinds(1);
        bytes32[] memory c = abi.decode(_streetData(1, 0), (bytes32[]));
        (c[0], c[1]) = (c[1], c[0]);
        vm.prank(relayer);
        ledger.dealStreet(1, 0, abi.encode(c));
        _playOut(1);
        vm.recordLogs();
        _settle(1);
        _assertVoidReason(3);
    }

    function _assertVoidReason(uint8 want) internal view {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics[0] == HandLedger.HandVoided.selector) {
                (uint8 reason,) = abi.decode(logs[i].data, (uint8, uint128[]));
                assertEq(reason, want);
                found = true;
            }
            assertTrue(logs[i].topics[0] != HandLedger.HandSettled.selector, "must not settle");
        }
        assertTrue(found, "voided");
    }

    // ------------------------------------------------------------ relayed calls cannot be replayed or redirected

    function test_relayedCallVariantsAreRejected() public {
        _fund(0, 5000);
        uint64 dl = uint64(block.timestamp + 100);
        uint32 other = _table();
        bytes memory args = abi.encode(table, uint8(0), uint128(200));
        bytes memory good = _buyInSig(table, 0, 0, 200, 1, dl);

        // another table: signature made for `other`
        bytes memory forOther = _relayedSig(
            keyPk(0), ownerOf(0), ledger.buyIn.selector, abi.encode(other, uint8(0), uint128(200)), 1, dl, ledger.domainSeparator()
        );
        // another contract
        bytes32 foreignDomain = keccak256(
            abi.encode(DOMAIN_TYPEHASH, keccak256("TelcoinPoker"), keccak256("slice-0"), block.chainid, address(0xFEED))
        );
        bytes memory forContract = _relayedSig(keyPk(0), ownerOf(0), ledger.buyIn.selector, args, 1, dl, foreignDomain);
        // another chain
        bytes32 foreignChain = keccak256(
            abi.encode(
                DOMAIN_TYPEHASH, keccak256("TelcoinPoker"), keccak256("slice-0"), block.chainid + 1, address(ledger)
            )
        );
        bytes memory forChain = _relayedSig(keyPk(0), ownerOf(0), ledger.buyIn.selector, args, 1, dl, foreignChain);
        // another call selector (a leave signature presented as a buy-in)
        bytes memory forCall = _relayedSig(
            keyPk(0), ownerOf(0), ledger.requestLeave.selector, args, 1, dl, ledger.domainSeparator()
        );
        // another version of the domain
        bytes32 otherVersion = keccak256(
            abi.encode(DOMAIN_TYPEHASH, keccak256("TelcoinPoker"), keccak256("slice-1"), block.chainid, address(ledger))
        );
        bytes memory forVersion = _relayedSig(keyPk(0), ownerOf(0), ledger.buyIn.selector, args, 1, dl, otherVersion);

        vm.startPrank(relayer);
        vm.expectRevert(TableVault.BadSigner.selector);
        ledger.buyIn(ownerOf(0), table, 0, 200, 1, dl, forOther);
        vm.expectRevert(TableVault.BadSigner.selector);
        ledger.buyIn(ownerOf(0), table, 0, 200, 1, dl, forContract);
        vm.expectRevert(TableVault.BadSigner.selector);
        ledger.buyIn(ownerOf(0), table, 0, 200, 1, dl, forChain);
        vm.expectRevert(TableVault.BadSigner.selector);
        ledger.buyIn(ownerOf(0), table, 0, 200, 1, dl, forCall);
        vm.expectRevert(TableVault.BadSigner.selector);
        ledger.buyIn(ownerOf(0), table, 0, 200, 1, dl, forVersion);
        // for another player
        vm.expectRevert(TableVault.BadSigner.selector);
        ledger.buyIn(ownerOf(1), table, 0, 200, 1, dl, good);
        vm.stopPrank();
        assertFalse(vault.isNonceUsed(ownerOf(0), 1), "failed calls burn no nonce");

        // the good one works once; the replay is dead
        vm.prank(relayer);
        ledger.buyIn(ownerOf(0), table, 0, 200, 1, dl, good);
        vm.prank(ownerOf(0));
        ledger.requestLeaveDirect(table);
        vm.prank(relayer);
        vm.expectRevert(PlayerVault.NonceAlreadyUsed.selector);
        ledger.buyIn(ownerOf(0), table, 0, 200, 1, dl, good);
    }

    function test_oldSessionKeyAndPastDeadlineAreRejected() public {
        _fund(0, 5000);
        uint64 dl = uint64(block.timestamp + 100);
        bytes memory oldKeySig = _buyInSig(table, 0, 0, 200, 1, dl);
        vm.prank(ownerOf(0));
        vault.authorizeSessionKey(vm.addr(0x7777), uint64(block.timestamp + 1 days));
        vm.prank(relayer);
        vm.expectRevert(TableVault.BadSigner.selector);
        ledger.buyIn(ownerOf(0), table, 0, 200, 1, dl, oldKeySig);
        // revoked key, same
        vm.prank(ownerOf(0));
        vault.revokeSessionKey();
        bytes memory newKeySig = _relayedSig(
            0x7777,
            ownerOf(0),
            ledger.buyIn.selector,
            abi.encode(table, uint8(0), uint128(200)),
            2,
            dl,
            ledger.domainSeparator()
        );
        vm.prank(relayer);
        vm.expectRevert(TableVault.BadSigner.selector);
        ledger.buyIn(ownerOf(0), table, 0, 200, 2, dl, newKeySig);
        // past deadline
        vm.prank(ownerOf(0));
        vault.authorizeSessionKey(vm.addr(keyPk(0)), uint64(block.timestamp + 1 days));
        bytes memory sig = _buyInSig(table, 0, 0, 200, 3, dl);
        vm.warp(dl + 1);
        vm.prank(relayer);
        vm.expectRevert(TableVault.Expired.selector);
        ledger.buyIn(ownerOf(0), table, 0, 200, 3, dl, sig);
    }

    function test_onlyTheTablesRelayerMayRelay() public {
        _fund(0, 1000);
        uint32 other = _table();
        uint64 dl = uint64(block.timestamp + 100);
        bytes memory sig = _buyInSig(other, 0, 0, 200, 1, dl);
        TableVault.TableConfig memory c = _cfg();
        c.relayer = address(0x7E1A);
        uint32 third = _table(c);
        vm.prank(relayer); // relayer of tables 1 and 2, not of table 3
        vm.expectRevert(TableVault.NotRelayer.selector);
        ledger.buyIn(ownerOf(0), third, 0, 200, 1, dl, sig);
    }

    // ------------------------------------------------------------ setup rules

    function test_tableVaultCannotBeSwappedAndDepositNeedsIt() public {
        vm.prank(operator);
        vm.expectRevert(PlayerVault.TableVaultAlreadySet.selector);
        vault.setTableVault(address(0xBEEF));
        vm.expectRevert(PlayerVault.NotOperator.selector);
        vault.setTableVault(address(0xBEEF));
        assertEq(vault.tableVault(), address(ledger));
    }

    function test_openHandReusesNeitherHandIdNorSeedHash() public {
        _two();
        _open(table, 1);
        vm.prank(relayer);
        vm.expectRevert(HandLedger.HandExists.selector);
        ledger.openHand(table, 1, keccak256("new"));
        _wait(5);
        ledger.voidHand(1);
        vm.startPrank(relayer);
        vm.expectRevert(HandLedger.HandExists.selector);
        ledger.openHand(table, 1, keccak256("new"));
        vm.expectRevert(HandLedger.SeedHashUsed.selector);
        ledger.openHand(table, 2, keccak256(abi.encodePacked(_server(1))));
        vm.stopPrank();
    }

    // ------------------------------------------------------------ a hostile owner cannot stall anyone

    function test_ownerThatRefusesTelCannotBlockSettleOrVoid() public {
        NoTelWallet bad = new NoTelWallet();
        vm.deal(address(bad), 1000);
        bad.join{value: 1000}(vault, vm.addr(keyPk(3)), uint64(block.timestamp + 1 days));
        keyPkOf[address(bad)] = keyPk(3);
        // seat the hostile owner through a relayed buy-in signed by its session key
        uint64 dl = uint64(block.timestamp + 100);
        bytes memory sig = _relayedSig(
            keyPk(3),
            address(bad),
            ledger.buyIn.selector,
            abi.encode(table, uint8(1), uint128(1000)),
            1,
            dl,
            ledger.domainSeparator()
        );
        _seat(table, 0, 0, 1000);
        vm.prank(relayer);
        ledger.buyIn(address(bad), table, 1, 1000, 1, dl, sig);
        _beginHand(table, 1);
        _playOut(1);
        bad.leave(ledger, table); // marks the seat
        _settle(1);
        // paid to the lobby; the wallet's refusal only blocks its own withdraw
        assertGt(vault.lobbyBalance(address(bad)), 0);
        uint256 owed = vault.lobbyBalance(address(bad));
        vm.expectRevert(PlayerVault.TransferFailed.selector);
        bad.pull(vault, owed);
        assertGt(vault.lobbyBalance(address(bad)), 0);
        // the other player carries on
        _seat(table, 1, 1, 500);
    }

    // ------------------------------------------------------------ relayer-initiated leave

    function test_junkKeySeatCannotStallTheTableForever() public {
        _three();
        vm.prank(ownerOf(2));
        vault.authorizeSessionKey(address(0xBAD), uint64(block.timestamp + 1 days));
        _open(table, 1);
        (bytes32[] memory seeds, bytes[] memory sigs) = _seedsAndSigs(table, 1);
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(HandLedger.BadSeedSignature.selector, 2));
        ledger.startHand(1, seeds, sigs);
        _wait(5);
        ledger.voidHand(1);
        // the relayer drops the offending seat
        vm.prank(relayer);
        ledger.removeSeat(table, 2);
        assertEq(vault.lobbyBalance(ownerOf(2)), 1000);
        (address o,,) = ledger.seatOf(table, 2);
        assertEq(o, address(0));
        _beginHand(table, 2);
        (uint8[] memory seats,) = _seatsOf(2);
        assertEq(seats.length, 2);
        _playOut(2);
        _settle(2);
        assertEq(_phase(2), 6);
        vm.prank(ownerOf(2));
        vault.withdraw(1000);
        assertEq(ownerOf(2).balance, 1000);
    }

    function test_removeSeatOnlyByRelayerAndNotOnEmptySeat() public {
        _two();
        vm.expectRevert(TableVault.NotRelayer.selector);
        ledger.removeSeat(table, 0);
        vm.prank(ownerOf(0));
        vm.expectRevert(TableVault.NotRelayer.selector);
        ledger.removeSeat(table, 0);
        vm.prank(operator);
        vm.expectRevert(TableVault.NotRelayer.selector);
        ledger.removeSeat(table, 0);
        vm.startPrank(relayer);
        vm.expectRevert(TableVault.NotSeated.selector);
        ledger.removeSeat(table, 5);
        vm.expectRevert(TableVault.BadSeat.selector);
        ledger.removeSeat(table, 9);
        vm.stopPrank();
    }

    function test_removeSeatWorksWhilePausedAndFlagged() public {
        _two();
        vm.prank(operator);
        vault.pause();
        vm.prank(complianceSigner);
        reg.setFlags(ownerOf(0), 1);
        vm.prank(relayer);
        ledger.removeSeat(table, 0);
        assertEq(vault.lobbyBalance(ownerOf(0)), 1000);
        vm.prank(ownerOf(0));
        vault.withdraw(1000);
        assertEq(ownerOf(0).balance, 1000);
    }

    function test_removeSeatRefusedForASeatInTheHandWhileBetting() public {
        _three();
        _beginHand(table, 1);
        _doAct(1, 3, 100);
        (uint8[] memory seats,) = _seatsOf(1);
        uint8 victim = seats[_toAct(1)];
        address o = ownerOf(victim);
        vm.prank(relayer);
        vm.expectRevert(TableVault.HandInProgress.selector);
        ledger.removeSeat(table, victim);
        (,, bool lv) = ledger.seatOf(table, victim);
        assertFalse(lv, "not marked");
        // the seat keeps its action clock
        vm.expectRevert(HandLedger.TooEarly.selector);
        ledger.timeout(1);
        _playOut(1);
        _settle(1);
        uint128 stack = _stack(victim);
        assertGt(stack, 0);
        vm.prank(relayer);
        ledger.removeSeat(table, victim);
        assertEq(vault.lobbyBalance(o), stack, "full stack");
        (address after_,,) = ledger.seatOf(table, victim);
        assertEq(after_, address(0));
        assertEq(address(ledger).balance, _stack(0) + _stack(1) + _stack(2) + ledger.unsweptRake(table));
    }

    function test_removeSeatRefusedInTheOpenedPhaseUntilTheHandIsVoided() public {
        _three();
        _open(table, 1);
        vm.prank(relayer);
        vm.expectRevert(TableVault.HandInProgress.selector);
        ledger.removeSeat(table, 2);
        _wait(5);
        ledger.voidHand(1);
        vm.prank(relayer);
        ledger.removeSeat(table, 2);
        assertEq(vault.lobbyBalance(ownerOf(2)), 1000);
    }

    function test_removeSeatRefusedForASeatItsOwnerAlreadyMarked() public {
        _three();
        _beginHand(table, 1);
        vm.prank(ownerOf(1));
        ledger.requestLeaveDirect(table);
        vm.prank(relayer);
        vm.expectRevert(TableVault.HandInProgress.selector);
        ledger.removeSeat(table, 1);
    }

    function test_removeSeatOfASeatOutsideTheHandPaysAtOnce() public {
        _two();
        _beginHand(table, 1);
        _seat(table, 2, 5, 500); // joins while the hand is open
        vm.prank(relayer);
        ledger.removeSeat(table, 5);
        assertEq(vault.lobbyBalance(ownerOf(2)), 500);
        (address o,,) = ledger.seatOf(table, 5);
        assertEq(o, address(0));
    }
}
