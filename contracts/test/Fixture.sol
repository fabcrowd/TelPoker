// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {ComplianceRegistry} from "../src/ComplianceRegistry.sol";
import {PlayerVault} from "../src/PlayerVault.sol";
import {HandLedger} from "../src/HandLedger.sol";
import {TableVault} from "../src/TableVault.sol";
import {DeckLib} from "../src/HandEvaluator.sol";

/// @dev Shared deployment, signing and hand-driving helpers for the slice tests.
abstract contract Fixture is Test {
    bytes32 internal constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 internal constant RELAYED_TYPEHASH =
        keccak256("RelayedCall(address player,bytes4 call,bytes args,uint256 nonce,uint64 deadline)");
    bytes32 internal constant ACTION_TYPEHASH =
        keccak256("Action(uint32 table,uint64 handId,uint32 seq,uint8 action,uint128 amount,uint64 deadline)");
    bytes32 internal constant SEED_TYPEHASH =
        keccak256("Seed(uint32 table,uint64 handId,uint8 seat,bytes32 playerSeed)");
    bytes32 internal constant AUTHORIZE_TYPEHASH =
        keccak256("AuthorizeSessionKey(address owner,address key,uint64 expiry,uint256 nonce,uint64 deadline)");

    uint256 internal constant OWNER_BASE = 0x1000;
    uint256 internal constant KEY_BASE = 0x2000;

    ComplianceRegistry internal reg;
    PlayerVault internal vault;
    HandLedger internal ledger;

    address internal operator = address(0xA11CE);
    address internal complianceSigner = address(0xC0DE);
    address internal treasury = address(0x7EA5);
    address internal relayer = address(0x2E1A);

    mapping(address => uint256) internal keyPkOf;
    uint256 internal nonceCounter;

    // ------------------------------------------------------------ deployment

    function _deploy() internal virtual {
        vm.warp(1_700_000_000);
        reg = new ComplianceRegistry(complianceSigner);
        vault = new PlayerVault(operator, address(reg));
        ledger = _newLedger();
        vm.prank(operator);
        vault.setTableVault(address(ledger));
    }

    function _newLedger() internal virtual returns (HandLedger) {
        return new HandLedger(operator, address(vault), treasury);
    }

    function _cfg() internal view returns (TableVault.TableConfig memory c) {
        c = TableVault.TableConfig({
            smallBlind: 5,
            bigBlind: 10,
            minBuyIn: 100,
            maxBuyIn: 10_000,
            maxSeats: 9,
            rakeBps: 500,
            rakeCap: 100,
            actTimeout: 5,
            seedTimeout: 5,
            settleTimeout: 20,
            relayer: relayer,
            handFee: 0
        });
    }

    function _table(TableVault.TableConfig memory c) internal returns (uint32 table) {
        vm.prank(operator);
        table = ledger.createTable(c);
    }

    function _table() internal returns (uint32) {
        return _table(_cfg());
    }

    function ownerOf(uint256 i) internal pure returns (address) {
        return vm.addr(OWNER_BASE + i);
    }

    function keyPk(uint256 i) internal pure returns (uint256) {
        return KEY_BASE + i;
    }

    // ------------------------------------------------------------ funding and seating

    function _fund(uint256 i, uint256 amount) internal {
        address o = ownerOf(i);
        vm.deal(o, o.balance + amount);
        vm.prank(o);
        vault.depositAndAuthorize{value: amount}(vm.addr(keyPk(i)), uint64(block.timestamp + 1 days));
        keyPkOf[o] = keyPk(i);
    }

    function _signDigest(uint256 pk, bytes32 domain, bytes32 structHash) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, keccak256(abi.encodePacked(hex"1901", domain, structHash)));
        return abi.encodePacked(r, s, v);
    }

    function _relayedSig(
        uint256 pk,
        address player,
        bytes4 sel,
        bytes memory args,
        uint256 nonce,
        uint64 deadline,
        bytes32 domain
    ) internal pure returns (bytes memory) {
        bytes32 sh = keccak256(abi.encode(RELAYED_TYPEHASH, player, sel, keccak256(args), nonce, deadline));
        return _signDigest(pk, domain, sh);
    }

    /// @dev PlayerVault's AuthorizeSessionKey message, signed with `pk` under `domain`.
    function _authSig(
        uint256 pk,
        address owner,
        address key,
        uint64 expiry,
        uint256 nonce,
        uint64 deadline,
        bytes32 domain
    ) internal pure returns (bytes memory) {
        return _signDigest(pk, domain, keccak256(abi.encode(AUTHORIZE_TYPEHASH, owner, key, expiry, nonce, deadline)));
    }

    function _buyInSig(uint32 table, uint256 i, uint8 seat, uint128 amount, uint256 nonce, uint64 dl)
        internal
        view
        returns (bytes memory)
    {
        return _relayedSig(
            keyPk(i),
            ownerOf(i),
            ledger.buyIn.selector,
            abi.encode(table, seat, amount),
            nonce,
            dl,
            ledger.domainSeparator()
        );
    }

    /// @dev Relayed buy-in of owner `i` at `seat`, funding the lobby first if it is short.
    function _seat(uint32 table, uint256 i, uint8 seat, uint128 amount) internal {
        uint256 bal = vault.lobbyBalance(ownerOf(i));
        if (bal < amount) _fund(i, amount - bal);
        uint256 nonce = ++nonceCounter;
        uint64 dl = uint64(block.timestamp + 1 hours);
        bytes memory sig = _buyInSig(table, i, seat, amount, nonce, dl);
        vm.prank(relayer);
        ledger.buyIn(ownerOf(i), table, seat, amount, nonce, dl, sig);
    }

    function _leaveSig(uint32 table, uint256 i, uint256 nonce, uint64 dl) internal view returns (bytes memory) {
        return _relayedSig(
            keyPk(i), ownerOf(i), ledger.requestLeave.selector, abi.encode(table), nonce, dl, ledger.domainSeparator()
        );
    }

    // ------------------------------------------------------------ hand driving

    function _server(uint64 handId) internal pure returns (bytes32) {
        return keccak256(abi.encode("server", handId));
    }

    function _playerSeed(uint64 handId, uint8 seat) internal pure returns (bytes32) {
        return keccak256(abi.encode("player", handId, seat));
    }

    function _seatsOf(uint64 handId) internal view returns (uint8[] memory seats, uint8 button) {
        (, , button, , , , , seats, , ) = ledger.handMeta(handId);
    }

    function _pkOfSeat(uint32 table, uint8 seat) internal view returns (uint256) {
        (address o,,) = ledger.seatOf(table, seat);
        return keyPkOf[o];
    }

    function _seedSig(uint256 pk, uint32 table, uint64 handId, uint8 seat, bytes32 seed)
        internal
        view
        returns (bytes memory)
    {
        return _signDigest(
            pk, ledger.domainSeparator(), keccak256(abi.encode(SEED_TYPEHASH, table, handId, seat, seed))
        );
    }

    function _open(uint32 table, uint64 handId) internal {
        vm.prank(relayer);
        ledger.openHand(table, handId, keccak256(abi.encodePacked(_server(handId))));
    }

    function _seedsAndSigs(uint32 table, uint64 handId)
        internal
        view
        returns (bytes32[] memory seeds, bytes[] memory sigs)
    {
        (uint8[] memory seats,) = _seatsOf(handId);
        seeds = new bytes32[](seats.length);
        sigs = new bytes[](seats.length);
        for (uint256 i = 0; i < seats.length; i++) {
            seeds[i] = _playerSeed(handId, seats[i]);
            sigs[i] = _seedSig(_pkOfSeat(table, seats[i]), table, handId, seats[i], seeds[i]);
        }
    }

    function _start(uint32 table, uint64 handId) internal {
        (bytes32[] memory seeds, bytes[] memory sigs) = _seedsAndSigs(table, handId);
        vm.prank(relayer);
        ledger.startHand(handId, seeds, sigs);
    }

    function _blinds(uint64 handId) internal {
        (uint8[] memory seats, uint8 button) = _seatsOf(handId);
        uint256 n = seats.length;
        uint256 sb = n == 2 ? button : (button + 1) % n;
        vm.startPrank(relayer);
        ledger.postBlind(handId, seats[sb]);
        ledger.postBlind(handId, seats[(sb + 1) % n]);
        vm.stopPrank();
    }

    function _deck(uint64 handId) internal view returns (uint8[52] memory) {
        (uint8[] memory seats,) = _seatsOf(handId);
        bytes32[] memory seeds = new bytes32[](seats.length);
        for (uint256 i = 0; i < seats.length; i++) {
            seeds[i] = _playerSeed(handId, seats[i]);
        }
        return DeckLib.deriveDeck(_server(handId), seeds);
    }

    function _streetData(uint64 handId, uint8 street) internal view returns (bytes memory) {
        (uint8[] memory seats,) = _seatsOf(handId);
        uint256 n = seats.length;
        uint8[52] memory deck = _deck(handId);
        if (street == 0) {
            bytes32[] memory c = new bytes32[](n);
            for (uint256 i = 0; i < n; i++) {
                c[i] = DeckLib.holeCommitment(handId, seats[i], deck[2 * i], deck[2 * i + 1], _server(handId));
            }
            return abi.encode(c);
        }
        if (street == 1) return abi.encodePacked(deck[2 * n], deck[2 * n + 1], deck[2 * n + 2]);
        return abi.encodePacked(deck[2 * n + street + 1]);
    }

    function _deal(uint64 handId, uint8 street) internal {
        bytes memory data = _streetData(handId, street);
        vm.prank(relayer);
        ledger.dealStreet(handId, street, data);
    }

    function _phase(uint64 handId) internal view returns (uint8 phase) {
        (phase,,,,,,,,) = ledger.handView(handId);
    }

    function _toAct(uint64 handId) internal view returns (uint8 toAct) {
        (, , toAct, , , , , , ) = ledger.handView(handId);
    }

    function _nextSeq(uint64 handId) internal view returns (uint32 seq) {
        (, , , , seq, , , , ) = ledger.handView(handId);
    }

    function _actSig(uint64 handId, uint32 table, uint256 pk, uint32 seq, uint8 action, uint128 amount, uint64 dl)
        internal
        view
        returns (bytes memory)
    {
        return _signDigest(
            pk, ledger.domainSeparator(), keccak256(abi.encode(ACTION_TYPEHASH, table, handId, seq, action, amount, dl))
        );
    }

    /// @dev Table id, seat number and session key of the position to act.
    function _actor(uint64 handId) internal view returns (uint32 table, uint8 seat, uint256 pk) {
        (, table,,,,,,,) = ledger.handView(handId);
        (uint8[] memory seats,) = _seatsOf(handId);
        seat = seats[_toAct(handId)];
        pk = _pkOfSeat(table, seat);
    }

    /// @dev Signs and relays an action for the seat to act.
    function _doAct(uint64 handId, uint8 action, uint128 amount) internal returns (bool) {
        (uint32 table,, uint256 pk) = _actor(handId);
        uint32 seq = _nextSeq(handId);
        uint64 dl = uint64(block.timestamp + 1 hours);
        bytes memory sig = _actSig(handId, table, pk, seq, action, amount, dl);
        vm.prank(relayer);
        return ledger.act(handId, seq, action, amount, dl, sig);
    }

    /// @dev Opens, starts, posts blinds and deals the hole commitments.
    function _beginHand(uint32 table, uint64 handId) internal {
        _open(table, handId);
        _start(table, handId);
        _blinds(handId);
        _deal(handId, 0);
    }

    /// @dev Plays the hand to AwaitSettle: everybody calls or checks, streets are dealt honestly.
    function _playOut(uint64 handId) internal {
        for (uint256 guard = 0; guard < 80; guard++) {
            uint8 phase = _phase(handId);
            if (phase == 5) return;
            if (phase == 3) {
                (,,, uint8 nextStreet,,,,,,) = ledger.handMeta(handId);
                _deal(handId, nextStreet);
            } else if (phase == 4) {
                uint8 pos = _toAct(handId);
                (,,,,,,,,, uint128[] memory sc) = ledger.handMeta(handId);
                (,,, uint128 bet,,,,,) = ledger.handView(handId);
                _doAct(handId, sc[pos] < bet ? 2 : 1, 0);
            } else {
                revert("unexpected phase");
            }
        }
        revert("hand did not finish");
    }

    function _settle(uint64 handId) internal {
        vm.prank(relayer);
        ledger.settle(handId, _server(handId));
    }

    /// @dev Sum of all seat stacks of a table, committed chips of an open hand and unswept rake.
    function _ledgerAccounted(uint32 table, uint64 handId) internal view returns (uint256 total) {
        for (uint8 s = 0; s < 9; s++) {
            (, uint128 stack,) = ledger.seatOf(table, s);
            total += stack;
        }
        if (handId != 0) {
            (,,,,,, uint128[] memory committed,,) = ledger.handView(handId);
            for (uint256 i = 0; i < committed.length; i++) {
                total += committed[i];
            }
            total += uint256(ledger.handFeeOf(handId)) * committed.length;
        }
        total += ledger.unsweptRake(table) + ledger.unclaimedHandFees(table);
    }
}
