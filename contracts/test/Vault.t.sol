// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {Fixture} from "./Fixture.sol";
import {ComplianceRegistry} from "../src/ComplianceRegistry.sol";
import {PlayerVault} from "../src/PlayerVault.sol";
import {SigLib} from "../src/SigLib.sol";
import {TableVault} from "../src/TableVault.sol";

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

/// @dev Code etched on a signer's address (as delegated code would be): refuses TEL.
contract RevertingReceiver {
    receive() external payable {
        revert();
    }
}

/// @dev Burns all the gas of the send.
contract GasBurner {
    receive() external payable {
        while (true) {}
    }
}

/// @dev On receiving TEL, calls the vault with the calldata kept as the code of `PAYLOAD` (reading code is cheap
///      enough for the 30,000 gas of the send; reading storage is not).
contract Reenterer {
    address internal constant PAYLOAD = address(0xDA7A);
    PlayerVault internal immutable vault;
    bool internal immutable failAfter;

    event Tried(bool ok, bytes4 err);

    constructor(PlayerVault v, bool failAfter_) {
        vault = v;
        failAfter = failAfter_;
    }

    receive() external payable {
        bytes memory data = PAYLOAD.code;
        uint256 value = bytes4(data) == PlayerVault.deposit.selector ? msg.value : 0;
        (bool ok, bytes memory ret) = address(vault).call{value: value}(data);
        if (failAfter) revert();
        emit Tried(ok, bytes4(ret));
    }
}

/// @dev Fee-free start: a sponsor funds another account's lobby balance, and a session key is set by signature.
contract SponsorTest is Fixture {
    address internal sponsor = address(0x5905);
    uint256 internal constant PK = OWNER_BASE + 1;
    uint256 internal constant N = 77;

    address internal owner;
    address internal key;
    uint64 internal expiry;
    uint64 internal deadline;

    function setUp() public {
        _deploy();
        vm.prank(operator);
        vault.setSponsor(sponsor);
        vm.deal(sponsor, 1000);
        owner = ownerOf(1);
        key = vm.addr(keyPk(1));
        expiry = uint64(block.timestamp + 1 days);
        deadline = uint64(block.timestamp + 1 hours);
    }

    function _sig() internal view returns (bytes memory) {
        return _authSig(PK, owner, key, expiry, N, deadline, vault.domainSeparator());
    }

    function _sponsor(bytes memory sig) internal {
        vm.prank(sponsor);
        vault.sponsorDeposit{value: 100}(owner, 0, key, expiry, N, deadline, sig);
    }

    /// @dev Both functions refuse the call with `err`, and nothing changes.
    function _bothRefuse(
        address o,
        address k,
        uint64 e,
        uint256 n,
        uint64 dl,
        bytes memory sig,
        bytes4 err
    ) internal {
        bool used = vault.isNonceUsed(o, n);
        vm.prank(sponsor);
        vm.expectRevert(err);
        vault.sponsorDeposit{value: 100}(o, 40, k, e, n, dl, sig);
        vm.expectRevert(err);
        vault.authorizeSessionKeyFor(o, k, e, n, dl, sig);
        _assertUntouched(o);
        assertEq(vault.isNonceUsed(o, n), used);
    }

    function _assertUntouched(address o) internal view {
        (address k, uint64 e) = vault.sessionKeyOf(o);
        assertEq(k, address(0));
        assertEq(e, 0);
        assertEq(vault.lobbyBalance(o), 0);
        assertEq(address(vault).balance, 0);
        assertEq(sponsor.balance, 1000);
    }

    function test_setSponsorOnlyOperator() public {
        PlayerVault v = new PlayerVault(operator, address(reg));
        assertEq(v.sponsor(), address(0));
        vm.expectRevert(PlayerVault.NotOperator.selector);
        v.setSponsor(address(this));
        vm.prank(sponsor);
        vm.expectRevert(PlayerVault.NotOperator.selector);
        v.setSponsor(sponsor);
        vm.startPrank(operator);
        vm.expectEmit(true, false, false, true);
        emit PlayerVault.SponsorSet(sponsor);
        v.setSponsor(sponsor);
        assertEq(v.sponsor(), sponsor);
        v.setSponsor(address(9));
        assertEq(v.sponsor(), address(9));
        v.setSponsor(address(0));
        assertEq(v.sponsor(), address(0));
        vm.stopPrank();
    }

    function test_domainSeparator() public {
        bytes32 expected = keccak256(
            abi.encode(
                DOMAIN_TYPEHASH, keccak256("TelcoinPoker"), keccak256("slice-0"), block.chainid, address(vault)
            )
        );
        assertEq(vault.domainSeparator(), expected);
        vm.chainId(999);
        assertTrue(vault.domainSeparator() != expected);
    }

    function test_sponsorDepositFundsAndAuthorizes() public {
        bytes memory sig = _sig();
        vm.expectEmit(true, false, false, true, address(vault));
        emit PlayerVault.Deposited(owner, 100);
        vm.expectEmit(true, false, false, true, address(vault));
        emit PlayerVault.NonceUsed(owner, N);
        vm.expectEmit(true, true, false, true, address(vault));
        emit PlayerVault.SessionKeyAuthorized(owner, key, expiry);
        _sponsor(sig);
        assertEq(vault.lobbyBalance(owner), 100);
        assertEq(vault.lobbyBalance(sponsor), 0);
        assertEq(address(vault).balance, 100);
        assertTrue(vault.isNonceUsed(owner, N));
        (address k, uint64 e) = vault.sessionKeyOf(owner);
        assertEq(k, key);
        assertEq(e, expiry);
        (k,) = vault.sessionKeyOf(sponsor);
        assertEq(k, address(0));
        assertEq(owner.balance, 0, "the owner never held TEL");
    }

    function test_authorizeSessionKeyForByAnyRelayer() public {
        bytes memory sig = _sig();
        vm.expectEmit(true, false, false, true, address(vault));
        emit PlayerVault.NonceUsed(owner, N);
        vm.expectEmit(true, true, false, true, address(vault));
        emit PlayerVault.SessionKeyAuthorized(owner, key, expiry);
        vm.prank(address(0xBEEF));
        vault.authorizeSessionKeyFor(owner, key, expiry, N, deadline, sig);
        (address k, uint64 e) = vault.sessionKeyOf(owner);
        assertEq(k, key);
        assertEq(e, expiry);
        (k,) = vault.sessionKeyOf(address(0xBEEF));
        assertEq(k, address(0));
    }

    function test_sponsorDepositRefusesEveryoneElse() public {
        bytes memory sig = _sig();
        address[4] memory who = [owner, operator, relayer, address(ledger)];
        for (uint256 i = 0; i < who.length; i++) {
            vm.deal(who[i], 100);
            vm.prank(who[i]);
            vm.expectRevert(PlayerVault.NotSponsor.selector);
            vault.sponsorDeposit{value: 100}(owner, 0, key, expiry, N, deadline, sig);
        }
        _assertUntouched(owner);
    }

    function test_sponsorOff() public {
        bytes memory sig = _sig();
        vm.prank(operator);
        vault.setSponsor(address(0));
        vm.prank(sponsor);
        vm.expectRevert(PlayerVault.NotSponsor.selector);
        vault.sponsorDeposit{value: 100}(owner, 0, key, expiry, N, deadline, sig);
        _assertUntouched(owner);
        // the signature still renews a key: it needs no sponsor
        vault.authorizeSessionKeyFor(owner, key, expiry, N, deadline, sig);
    }

    function test_onlyTheOwnersSignatureCounts() public {
        bytes32 d = vault.domainSeparator();
        bytes4 bad = PlayerVault.BadSigner.selector;
        // the session key itself, and another account
        _bothRefuse(owner, key, expiry, N, deadline, _authSig(keyPk(1), owner, key, expiry, N, deadline, d), bad);
        _bothRefuse(owner, key, expiry, N, deadline, _authSig(OWNER_BASE + 2, owner, key, expiry, N, deadline, d), bad);
        // signed for another key, expiry, nonce, deadline or owner than submitted
        bytes memory sig = _sig();
        _bothRefuse(owner, address(7), expiry, N, deadline, sig, bad);
        _bothRefuse(owner, key, expiry + 1, N, deadline, sig, bad);
        _bothRefuse(owner, key, expiry, N + 1, deadline, sig, bad);
        _bothRefuse(owner, key, expiry, N, deadline + 1, sig, bad);
        _bothRefuse(ownerOf(2), key, expiry, N, deadline, sig, bad);
    }

    function test_signatureForAnotherVaultRefused() public {
        PlayerVault v = new PlayerVault(operator, address(reg));
        bytes memory sig = _authSig(PK, owner, key, expiry, N, deadline, v.domainSeparator());
        _bothRefuse(owner, key, expiry, N, deadline, sig, PlayerVault.BadSigner.selector);
    }

    function test_chainIdIsReadAtCallTime() public {
        bytes memory old = _sig();
        vm.chainId(999);
        _bothRefuse(owner, key, expiry, N, deadline, old, PlayerVault.BadSigner.selector);
        _sponsor(_sig());
        assertEq(vault.lobbyBalance(owner), 100);
    }

    function test_replayRefused() public {
        bytes memory sig = _sig();
        _sponsor(sig);
        vm.prank(sponsor);
        vm.expectRevert(PlayerVault.NonceAlreadyUsed.selector);
        vault.sponsorDeposit{value: 100}(owner, 0, key, expiry, N, deadline, sig);
        vm.prank(owner);
        vault.revokeSessionKey();
        vm.expectRevert(PlayerVault.NonceAlreadyUsed.selector);
        vault.authorizeSessionKeyFor(owner, key, expiry, N, deadline, sig);
        (address k,) = vault.sessionKeyOf(owner);
        assertEq(k, address(0), "a revoked key stays revoked");
        assertEq(vault.lobbyBalance(owner), 100);
    }

    function test_cancelledNonceRefused() public {
        bytes memory sig = _sig();
        vm.prank(owner);
        vault.cancelNonce(N);
        _bothRefuse(owner, key, expiry, N, deadline, sig, PlayerVault.NonceAlreadyUsed.selector);
    }

    function test_noncesAreSharedWithTableCalls() public {
        uint32 table = _table();
        _fund(1, 1000);
        // a table call uses the nonce first
        uint256 nonce = 500;
        bytes memory buy = _buyInSig(table, 1, 0, 100, nonce, deadline);
        vm.prank(relayer);
        ledger.buyIn(owner, table, 0, 100, nonce, deadline, buy);
        bytes memory sig = _authSig(PK, owner, key, expiry, nonce, deadline, vault.domainSeparator());
        vm.expectRevert(PlayerVault.NonceAlreadyUsed.selector);
        vault.authorizeSessionKeyFor(owner, key, expiry, nonce, deadline, sig);
        // and the other way round
        vault.authorizeSessionKeyFor(owner, key, expiry, N, deadline, _sig());
        bytes memory leave = _leaveSig(table, 1, N, deadline);
        vm.prank(relayer);
        vm.expectRevert(PlayerVault.NonceAlreadyUsed.selector);
        ledger.requestLeave(owner, table, N, deadline, leave);
    }

    function test_deadline() public {
        bytes memory sig = _sig();
        vm.warp(uint256(deadline) + 1);
        _bothRefuse(owner, key, expiry, N, deadline, sig, PlayerVault.Expired.selector);
        vm.warp(deadline);
        _sponsor(sig);
        assertEq(vault.lobbyBalance(owner), 100);
    }

    function test_badKeyOrExpiryRefused() public {
        bytes32 d = vault.domainSeparator();
        uint64 past = uint64(block.timestamp);
        bytes memory sig = _authSig(PK, owner, key, past, N, deadline, d);
        _bothRefuse(owner, key, past, N, deadline, sig, PlayerVault.BadExpiry.selector);
        sig = _authSig(PK, owner, address(0), expiry, N, deadline, d);
        _bothRefuse(owner, address(0), expiry, N, deadline, sig, PlayerVault.ZeroAddress.selector);
    }

    function test_malleableSignatureRefused() public {
        bytes32 structHash = keccak256(abi.encode(AUTHORIZE_TYPEHASH, owner, key, expiry, N, deadline));
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(PK, keccak256(abi.encodePacked(hex"1901", vault.domainSeparator(), structHash)));
        uint256 order = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes memory flipped = abi.encodePacked(r, bytes32(order - uint256(s)), uint8(v == 27 ? 28 : 27));
        _bothRefuse(owner, key, expiry, N, deadline, flipped, SigLib.BadSignature.selector);
    }

    function test_sponsorDepositZeroValueAndUnsetTable() public {
        bytes memory sig = _sig();
        vm.prank(sponsor);
        vm.expectRevert(PlayerVault.ZeroAmount.selector);
        vault.sponsorDeposit(owner, 0, key, expiry, N, deadline, sig);
        _assertUntouched(owner);

        PlayerVault v = new PlayerVault(operator, address(reg));
        vm.prank(operator);
        v.setSponsor(sponsor);
        sig = _authSig(PK, owner, key, expiry, N, deadline, v.domainSeparator());
        vm.prank(sponsor);
        vm.expectRevert(PlayerVault.TableVaultNotSet.selector);
        v.sponsorDeposit{value: 100}(owner, 0, key, expiry, N, deadline, sig);
    }

    /// @dev authorizeSessionKeyFor does what authorizeSessionKey does: pause and flags do not stop a key.
    function test_pausedVaultRefusesMoneyNotKeys() public {
        bytes memory sig = _sig();
        vm.prank(operator);
        vault.pause();
        vm.prank(sponsor);
        vm.expectRevert(PlayerVault.PausedError.selector);
        vault.sponsorDeposit{value: 100}(owner, 0, key, expiry, N, deadline, sig);
        _assertUntouched(owner);
        assertFalse(vault.isNonceUsed(owner, N));
        vault.authorizeSessionKeyFor(owner, key, expiry, N, deadline, sig);
        (address k,) = vault.sessionKeyOf(owner);
        assertEq(k, key);
    }

    function test_flaggedOwnerRefusedMoneyNotKeys() public {
        bytes memory sig = _sig();
        vm.prank(complianceSigner);
        reg.setFlags(owner, 1);
        vm.prank(sponsor);
        vm.expectRevert(PlayerVault.Flagged.selector);
        vault.sponsorDeposit{value: 100}(owner, 0, key, expiry, N, deadline, sig);
        _assertUntouched(owner);
        assertFalse(vault.isNonceUsed(owner, N));
        vault.authorizeSessionKeyFor(owner, key, expiry, N, deadline, sig);
        (address k,) = vault.sessionKeyOf(owner);
        assertEq(k, key);
    }

    function _split(uint256 toWallet) internal {
        bytes memory sig = _sig();
        vm.prank(sponsor);
        vault.sponsorDeposit{value: 100}(owner, toWallet, key, expiry, N, deadline, sig);
    }

    function _count(Vm.Log[] memory logs, bytes32 topic) internal pure returns (uint256 n) {
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics[0] == topic) n++;
        }
    }

    function test_splitBetweenLobbyAndWallet() public {
        bytes memory sig = _sig();
        vm.expectEmit(true, false, false, true, address(vault));
        emit PlayerVault.Deposited(owner, 60);
        vm.expectEmit(true, false, false, true, address(vault));
        emit PlayerVault.SponsoredToWallet(owner, 40);
        vm.prank(sponsor);
        vault.sponsorDeposit{value: 100}(owner, 40, key, expiry, N, deadline, sig);
        assertEq(vault.lobbyBalance(owner), 60);
        assertEq(owner.balance, 40);
        assertEq(address(vault).balance, 60);
        assertEq(sponsor.balance, 900);
        (address k,) = vault.sessionKeyOf(owner);
        assertEq(k, key);
    }

    function test_zeroToWalletSendsNothing() public {
        // a receiver that would refuse shows that no call is made
        vm.etch(owner, address(new RevertingReceiver()).code);
        vm.recordLogs();
        _split(0);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(_count(logs, PlayerVault.SponsoredToWallet.selector), 0);
        assertEq(_count(logs, PlayerVault.Deposited.selector), 1);
        assertEq(vault.lobbyBalance(owner), 100);
        assertEq(owner.balance, 0);
    }

    function test_toWalletMustLeaveALobbyPart() public {
        bytes memory sig = _sig();
        uint256[3] memory parts = [uint256(100), 101, type(uint256).max];
        for (uint256 i = 0; i < parts.length; i++) {
            vm.prank(sponsor);
            vm.expectRevert(PlayerVault.WalletPartTooLarge.selector);
            vault.sponsorDeposit{value: 100}(owner, parts[i], key, expiry, N, deadline, sig);
        }
        _assertUntouched(owner);
        assertEq(owner.balance, 0);
        _split(99);
        assertEq(vault.lobbyBalance(owner), 1);
        assertEq(owner.balance, 99);
    }

    function test_badSignatureMovesNothingToTheWallet() public {
        bytes memory sig = _authSig(keyPk(1), owner, key, expiry, N, deadline, vault.domainSeparator());
        vm.prank(sponsor);
        vm.expectRevert(PlayerVault.BadSigner.selector);
        vault.sponsorDeposit{value: 100}(owner, 40, key, expiry, N, deadline, sig);
        _assertUntouched(owner);
        assertEq(owner.balance, 0);
    }

    /// @dev The send fails, so the whole value ends in the lobby balance and nothing reverts.
    function _assertFellBack() internal {
        vm.recordLogs();
        _split(40);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(_count(logs, PlayerVault.SponsoredToWallet.selector), 0);
        assertEq(_count(logs, PlayerVault.Deposited.selector), 2);
        assertEq(vault.lobbyBalance(owner), 100);
        assertEq(address(vault).balance, 100);
        assertEq(owner.balance, 0);
        assertTrue(vault.isNonceUsed(owner, N));
        (address k,) = vault.sessionKeyOf(owner);
        assertEq(k, key);
    }

    function test_revertingReceiverIsCreditedInTheLobby() public {
        vm.etch(owner, address(new RevertingReceiver()).code);
        _assertFellBack();
    }

    function test_gasBurningReceiverIsCreditedInTheLobby() public {
        vm.etch(owner, address(new GasBurner()).code);
        _assertFellBack();
    }

    function _reenter(bytes memory payload, bool failAfter) internal {
        vm.etch(address(0xDA7A), payload);
        vm.etch(owner, address(new Reenterer(vault, failAfter)).code);
    }

    function test_receiverCannotReenterWithdraw() public {
        _reenter(abi.encodeCall(PlayerVault.withdraw, (1)), false);
        vm.expectEmit(false, false, false, true, owner);
        emit Reenterer.Tried(false, PlayerVault.Reentrancy.selector);
        _split(40);
        assertEq(vault.lobbyBalance(owner), 60);
        assertEq(owner.balance, 40);
        assertEq(address(vault).balance, 60);
    }

    function test_receiverReentersDepositWithItsOwnTelOnly() public {
        _reenter(abi.encodeCall(PlayerVault.deposit, ()), false);
        vm.expectEmit(false, false, false, true, owner);
        emit Reenterer.Tried(true, bytes4(0));
        _split(40);
        assertEq(vault.lobbyBalance(owner), 100);
        assertEq(owner.balance, 0);
        assertEq(address(vault).balance, 100);
    }

    function test_depositInAFailedSendIsUndoneAndCreditedOnce() public {
        _reenter(abi.encodeCall(PlayerVault.deposit, ()), true);
        _assertFellBack();
    }

    function test_receiverCannotReplayTheSignature() public {
        _reenter(
            abi.encodeCall(PlayerVault.authorizeSessionKeyFor, (owner, key, expiry, N, deadline, _sig())), false
        );
        vm.expectEmit(false, false, false, true, owner);
        emit Reenterer.Tried(false, PlayerVault.NonceAlreadyUsed.selector);
        _split(40);
        assertEq(vault.lobbyBalance(owner), 60);
        assertEq(owner.balance, 40);
    }

    function test_ownerWithdrawsSponsoredDepositInFull() public {
        _sponsor(_sig());
        vm.prank(sponsor);
        vm.expectRevert(PlayerVault.InsufficientBalance.selector);
        vault.withdraw(100);
        vm.startPrank(sponsor);
        vm.expectRevert(PlayerVault.NotTableVault.selector);
        vault.debitToTable(owner, 1);
        vm.stopPrank();
        vm.prank(operator);
        vault.pause();
        vm.prank(complianceSigner);
        reg.setFlags(owner, 1);
        vm.prank(owner);
        vault.withdraw(100);
        assertEq(owner.balance, 100);
        assertEq(vault.lobbyBalance(owner), 0);
        assertEq(address(vault).balance, 0);
    }
}
