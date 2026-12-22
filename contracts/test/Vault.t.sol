// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {Fixture} from "./Fixture.sol";
import {ComplianceRegistry} from "../src/ComplianceRegistry.sol";
import {PlayerVault} from "../src/PlayerVault.sol";

contract ReentrantWallet {
    PlayerVault internal immutable vault;
    bool public tried;
    bool public reentered;
    bool public swallow;

    constructor(PlayerVault v, bool swallow_) {
        vault = v;
        swallow = swallow_;
    }

    function fund(uint256 amount) external payable {
        vault.deposit{value: amount}();
    }

    function pull(uint256 amount) external {
        vault.withdraw(amount);
    }

    receive() external payable {
        if (tried) return;
        tried = true;
        if (swallow) {
            try vault.withdraw(1) {
                reentered = true;
            } catch {}
        } else {
            vault.withdraw(1);
            reentered = true;
        }
    }
}

contract ComplianceRegistryTest is Fixture {
    function setUp() public {
        _deploy();
    }

    function test_constructorRejectsZeroSigner() public {
        vm.expectRevert(ComplianceRegistry.ZeroAddress.selector);
        new ComplianceRegistry(address(0));
    }

    function test_setFlagsAndRead() public {
        assertEq(reg.signer(), complianceSigner);
        vm.expectEmit(true, false, false, true);
        emit ComplianceRegistry.FlagsSet(ownerOf(1), 5, 0);
        vm.prank(complianceSigner);
        reg.setFlags(ownerOf(1), 5);
        assertEq(reg.flagsOf(ownerOf(1)), 5);
        vm.prank(complianceSigner);
        reg.setFlags(ownerOf(1), 0);
        assertEq(reg.flagsOf(ownerOf(1)), 0);
    }

    function test_setFlagsOnlySigner() public {
        vm.expectRevert(ComplianceRegistry.NotSigner.selector);
        reg.setFlags(ownerOf(1), 1);
        vm.prank(operator);
        vm.expectRevert(ComplianceRegistry.NotSigner.selector);
        reg.setFlags(ownerOf(1), 1);
    }

    function test_setFlagsRejectsUnknownBitsAndZeroAddress() public {
        vm.startPrank(complianceSigner);
        vm.expectRevert(ComplianceRegistry.UnknownFlags.selector);
        reg.setFlags(ownerOf(1), 8);
        vm.expectRevert(ComplianceRegistry.ZeroAddress.selector);
        reg.setFlags(address(0), 1);
        vm.stopPrank();
    }

    function test_flagConstants() public view {
        assertEq(reg.SANCTIONED(), 1);
        assertEq(reg.BLOCKED_REGION(), 2);
        assertEq(reg.STAFF(), 4);
    }
}

contract PlayerVaultTest is Fixture {
    function setUp() public {
        _deploy();
    }

    function test_constructorRejectsZero() public {
        vm.expectRevert(PlayerVault.ZeroAddress.selector);
        new PlayerVault(address(0), address(reg));
        vm.expectRevert(PlayerVault.ZeroAddress.selector);
        new PlayerVault(operator, address(0));
    }

    function test_setTableVaultRules() public {
        PlayerVault v = new PlayerVault(operator, address(reg));
        vm.expectRevert(PlayerVault.NotOperator.selector);
        v.setTableVault(address(1));
        vm.startPrank(operator);
        vm.expectRevert(PlayerVault.ZeroAddress.selector);
        v.setTableVault(address(0));
        v.setTableVault(address(1));
        vm.expectRevert(PlayerVault.TableVaultAlreadySet.selector);
        v.setTableVault(address(2));
        vm.stopPrank();
        assertEq(v.tableVault(), address(1));
    }

    function test_depositRefusedUntilTableVaultSet() public {
        PlayerVault v = new PlayerVault(operator, address(reg));
        vm.deal(ownerOf(1), 10);
        vm.prank(ownerOf(1));
        vm.expectRevert(PlayerVault.TableVaultNotSet.selector);
        v.deposit{value: 10}();
        vm.prank(ownerOf(1));
        vm.expectRevert(PlayerVault.TableVaultNotSet.selector);
        v.depositAndAuthorize{value: 10}(address(5), uint64(block.timestamp + 1));
    }

    function test_depositWithdrawRoundTrip() public {
        address o = ownerOf(1);
        vm.deal(o, 100);
        vm.expectEmit(true, false, false, true);
        emit PlayerVault.Deposited(o, 100);
        vm.prank(o);
        vault.deposit{value: 100}();
        assertEq(vault.lobbyBalance(o), 100);
        assertEq(address(vault).balance, 100);
        vm.expectEmit(true, false, false, true);
        emit PlayerVault.Withdrawn(o, 40);
        vm.prank(o);
        vault.withdraw(40);
        assertEq(vault.lobbyBalance(o), 60);
        assertEq(o.balance, 40);
        assertEq(address(vault).balance, 60);
    }

    function test_depositZeroReverts() public {
        vm.prank(ownerOf(1));
        vm.expectRevert(PlayerVault.ZeroAmount.selector);
        vault.deposit();
    }

    function test_withdrawRevertPaths() public {
        _fund(1, 100);
        vm.startPrank(ownerOf(1));
        vm.expectRevert(PlayerVault.ZeroAmount.selector);
        vault.withdraw(0);
        vm.expectRevert(PlayerVault.InsufficientBalance.selector);
        vault.withdraw(101);
        vm.stopPrank();
        vm.prank(ownerOf(2));
        vm.expectRevert(PlayerVault.InsufficientBalance.selector);
        vault.withdraw(1);
    }

    function test_pauseBlocksDepositNotWithdraw() public {
        _fund(1, 100);
        vm.expectRevert(PlayerVault.NotOperator.selector);
        vault.pause();
        vm.prank(operator);
        vault.pause();
        assertTrue(vault.paused());
        vm.prank(operator);
        vm.expectRevert(PlayerVault.AlreadyPaused.selector);
        vault.pause();
        vm.deal(ownerOf(2), 10);
        vm.prank(ownerOf(2));
        vm.expectRevert(PlayerVault.PausedError.selector);
        vault.deposit{value: 10}();
        vm.prank(ownerOf(2));
        vm.expectRevert(PlayerVault.PausedError.selector);
        vault.depositAndAuthorize{value: 10}(address(9), uint64(block.timestamp + 1));
        vm.prank(ownerOf(1));
        vault.withdraw(100);
        assertEq(ownerOf(1).balance, 100);
        vm.expectRevert(PlayerVault.NotOperator.selector);
        vault.unpause();
        vm.prank(operator);
        vault.unpause();
        assertFalse(vault.paused());
        vm.prank(operator);
        vm.expectRevert(PlayerVault.NotPaused.selector);
        vault.unpause();
        vm.prank(ownerOf(2));
        vault.deposit{value: 10}();
    }

    function test_flaggedAddressCannotDepositButCanWithdraw() public {
        _fund(1, 100);
        for (uint8 f = 1; f <= 7; f++) {
            vm.prank(complianceSigner);
            reg.setFlags(ownerOf(1), f);
            vm.deal(ownerOf(1), 5);
            vm.prank(ownerOf(1));
            vm.expectRevert(PlayerVault.Flagged.selector);
            vault.deposit{value: 5}();
        }
        vm.prank(ownerOf(1));
        vault.withdraw(100);
        assertEq(vault.lobbyBalance(ownerOf(1)), 0);
    }

    function test_sessionKeyLifecycle() public {
        address o = ownerOf(1);
        vm.startPrank(o);
        vm.expectRevert(PlayerVault.ZeroAddress.selector);
        vault.authorizeSessionKey(address(0), uint64(block.timestamp + 10));
        vm.expectRevert(PlayerVault.BadExpiry.selector);
        vault.authorizeSessionKey(address(7), uint64(block.timestamp));
        vault.authorizeSessionKey(address(7), uint64(block.timestamp + 10));
        (address k, uint64 e) = vault.sessionKeyOf(o);
        assertEq(k, address(7));
        assertEq(e, block.timestamp + 10);
        vault.authorizeSessionKey(address(8), uint64(block.timestamp + 20));
        (k,) = vault.sessionKeyOf(o);
        assertEq(k, address(8));
        vault.revokeSessionKey();
        (k, e) = vault.sessionKeyOf(o);
        assertEq(k, address(0));
        assertEq(e, 0);
        vm.stopPrank();
    }

    function test_sessionKeyActsOnCallerOnly() public {
        address o = ownerOf(1);
        vm.prank(o);
        vault.authorizeSessionKey(address(7), uint64(block.timestamp + 10));
        vm.prank(ownerOf(2));
        vault.revokeSessionKey();
        (address k,) = vault.sessionKeyOf(o);
        assertEq(k, address(7));
    }

    function test_nonces() public {
        assertFalse(vault.isNonceUsed(ownerOf(1), 300));
        vm.prank(ownerOf(1));
        vault.cancelNonce(300);
        assertTrue(vault.isNonceUsed(ownerOf(1), 300));
        assertFalse(vault.isNonceUsed(ownerOf(1), 301));
        assertFalse(vault.isNonceUsed(ownerOf(2), 300));
        vm.startPrank(address(ledger));
        vault.useNonce(ownerOf(1), 301);
        vm.expectRevert(PlayerVault.NonceAlreadyUsed.selector);
        vault.useNonce(ownerOf(1), 301);
        vm.expectRevert(PlayerVault.NonceAlreadyUsed.selector);
        vault.useNonce(ownerOf(1), 300);
        vm.stopPrank();
    }

    function test_tableOnlyFunctionsRefuseEveryoneElse() public {
        _fund(1, 100);
        address[3] memory who = [ownerOf(1), operator, relayer];
        for (uint256 i = 0; i < who.length; i++) {
            vm.startPrank(who[i]);
            vm.expectRevert(PlayerVault.NotTableVault.selector);
            vault.debitToTable(ownerOf(1), 1);
            vm.expectRevert(PlayerVault.NotTableVault.selector);
            vault.useNonce(ownerOf(1), 1);
            vm.deal(who[i], 1);
            vm.expectRevert(PlayerVault.NotTableVault.selector);
            vault.creditFromTable{value: 1}(ownerOf(1));
            vm.stopPrank();
        }
    }

    function test_tableOnlyFunctionsRefuseEveryoneBeforeSet() public {
        PlayerVault v = new PlayerVault(operator, address(reg));
        vm.expectRevert(PlayerVault.NotTableVault.selector);
        v.debitToTable(ownerOf(1), 1);
        vm.prank(address(0));
        vm.expectRevert(PlayerVault.NotTableVault.selector);
        v.useNonce(ownerOf(1), 1);
    }

    function test_debitToTableChecksAndMoves() public {
        _fund(1, 100);
        vm.startPrank(address(ledger));
        vm.expectRevert(PlayerVault.ZeroAmount.selector);
        vault.debitToTable(ownerOf(1), 0);
        vm.expectRevert(PlayerVault.InsufficientBalance.selector);
        vault.debitToTable(ownerOf(1), 101);
        vm.stopPrank();
        vm.prank(operator);
        vault.pause();
        vm.prank(address(ledger));
        vm.expectRevert(PlayerVault.PausedError.selector);
        vault.debitToTable(ownerOf(1), 10);
        vm.prank(operator);
        vault.unpause();
        vm.prank(complianceSigner);
        reg.setFlags(ownerOf(1), 4);
        vm.prank(address(ledger));
        vm.expectRevert(PlayerVault.Flagged.selector);
        vault.debitToTable(ownerOf(1), 10);
        vm.prank(complianceSigner);
        reg.setFlags(ownerOf(1), 0);
        vm.prank(address(ledger));
        vault.debitToTable(ownerOf(1), 10);
        assertEq(vault.lobbyBalance(ownerOf(1)), 90);
        assertEq(address(ledger).balance, 10);
    }

    function test_creditFromTableAddsBalance() public {
        vm.deal(address(ledger), 50);
        vm.prank(address(ledger));
        vault.creditFromTable{value: 50}(ownerOf(3));
        assertEq(vault.lobbyBalance(ownerOf(3)), 50);
    }

    function test_plainTelRevertsAndNothingAccrues() public {
        vm.deal(ownerOf(1), 10);
        vm.prank(ownerOf(1));
        (bool ok,) = address(vault).call{value: 10}("");
        assertFalse(ok);
        vm.prank(ownerOf(1));
        (ok,) = address(vault).call{value: 10}(hex"deadbeef");
        assertFalse(ok);
        assertEq(address(vault).balance, 0);
    }

    function test_reentrantWalletCannotDoubleWithdraw() public {
        _fund(5, 1000);
        ReentrantWallet w = new ReentrantWallet(vault, false);
        vm.deal(address(w), 100);
        w.fund(100);
        vm.expectRevert(PlayerVault.TransferFailed.selector);
        w.pull(50);
        assertEq(vault.lobbyBalance(address(w)), 100);
        assertEq(address(vault).balance, 1100);
    }

    function test_reentrantWalletSwallowingTheFailureDrainsNothingExtra() public {
        _fund(5, 1000);
        ReentrantWallet w = new ReentrantWallet(vault, true);
        vm.deal(address(w), 100);
        w.fund(100);
        w.pull(50);
        assertTrue(w.tried());
        assertFalse(w.reentered());
        assertEq(vault.lobbyBalance(address(w)), 50);
        assertEq(address(w).balance, 50);
        assertEq(address(vault).balance, 1050);
    }
}
