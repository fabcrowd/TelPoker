// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {Vm} from "forge-std/Vm.sol";
import {Fixture} from "./Fixture.sol";
import {HandLedger} from "../src/HandLedger.sol";
import {TableVault} from "../src/TableVault.sol";
import {PlayerVault} from "../src/PlayerVault.sol";

/// @dev Plays random legal and illegal steps over two tables and six players. Reverts are expected and ignored;
///      every wrong outcome is recorded in `violation`.
contract SliceHandler is Fixture {
    uint256 internal constant PLAYERS = 6;
    uint256 internal constant WALLET = 1_000_000;

    uint256 public total;
    uint32[2] public tbl;
    uint64 public nextHand = 1;
    mapping(uint32 => uint64) public cur;
    mapping(uint64 => uint256) public handTotal;

    uint256 public violation;
    uint256 public opened;
    uint256 public started;
    uint256 public settled;
    uint256 public voided;
    uint256 public actions;
    uint256 public timeouts;
    uint256 public buyIns;
    uint256 public leaves;
    uint256 public rejected;
    uint256 public sweeps;
    uint256 public withRake;
    uint256 public claimed;
    uint256 public claimsPaid;
    uint256 public voidedWithFee;
    uint256 internal relayerStart;
    address public constant SPONSOR = address(0x5905);
    uint256 public sponsored;
    uint256 public renewed;

    constructor() {
        _deploy();
        vm.prank(operator);
        vault.setSponsor(SPONSOR);
        vm.deal(SPONSOR, WALLET);
        relayerStart = relayer.balance;
        TableVault.TableConfig memory a = _cfg();
        a.maxSeats = 4;
        a.minBuyIn = 100;
        a.maxBuyIn = 3000;
        a.handFee = 2;
        TableVault.TableConfig memory b = _cfg();
        b.maxSeats = 3;
        b.smallBlind = 2;
        b.bigBlind = 4;
        b.minBuyIn = 20;
        b.maxBuyIn = 500;
        b.rakeBps = 1000;
        b.rakeCap = 7;
        b.handFee = 1;
        tbl[0] = _table(a);
        tbl[1] = _table(b);
        for (uint256 i = 0; i < PLAYERS; i++) {
            address o = ownerOf(i);
            vm.deal(o, WALLET);
            keyPkOf[o] = keyPk(i);
            vm.prank(o);
            vault.authorizeSessionKey(vm.addr(keyPk(i)), uint64(block.timestamp + 30 days));
        }
        total = (PLAYERS + 1) * WALLET;
    }

    function ledgerAddr() external view returns (HandLedger) {
        return ledger;
    }

    function vaultAddr() external view returns (PlayerVault) {
        return vault;
    }

    function treasuryAddr() external view returns (address) {
        return treasury;
    }

    function idsOfTables() external view returns (uint32, uint32) {
        return (tbl[0], tbl[1]);
    }

    function _t(uint8 x) internal view returns (uint32) {
        return tbl[x % 2];
    }

    // ------------------------------------------------------------ money

    function deposit(uint8 w, uint32 amt) external {
        address o = ownerOf(w % PLAYERS);
        uint256 a = bound(amt, 1, 5000);
        if (o.balance < a) return;
        vm.prank(o);
        try vault.deposit{value: a}() {} catch {}
    }

    /// @dev The session key stays keyPk(i), so table calls keep working. One call in seven is signed by another
    ///      account and must be refused.
    function sponsorDeposit(uint8 w, uint32 amt, uint32 part, bool forged) external {
        uint256 i = w % PLAYERS;
        address o = ownerOf(i);
        uint256 a = bound(amt, 1, 5000);
        if (SPONSOR.balance < a) return;
        address key = vm.addr(keyPk(i));
        uint64 expiry = uint64(block.timestamp + 30 days);
        uint64 dl = uint64(block.timestamp + 1 hours);
        uint256 nonce = ++nonceCounter;
        bool bad = forged && amt % 7 == 0;
        bytes memory sig = _authSig(OWNER_BASE + i + (bad ? 1 : 0), o, key, expiry, nonce, dl, vault.domainSeparator());
        uint256 toWallet = bound(part, 0, a); // `a` itself must be refused
        uint256 before = vault.lobbyBalance(o);
        uint256 wallet = o.balance;
        vm.prank(SPONSOR);
        try vault.sponsorDeposit{value: a}(o, toWallet, key, expiry, nonce, dl, sig) {
            sponsored++;
            if (bad || toWallet == a) violation = 9;
            if (vault.lobbyBalance(o) != before + a - toWallet || o.balance != wallet + toWallet) violation = 12;
        } catch {
            rejected++;
        }
    }

    function authorizeFor(uint8 w, bool forged) external {
        uint256 i = w % PLAYERS;
        address o = ownerOf(i);
        address key = vm.addr(keyPk(i));
        uint64 expiry = uint64(block.timestamp + 30 days);
        uint64 dl = uint64(block.timestamp + 1 hours);
        uint256 nonce = ++nonceCounter;
        bytes memory sig =
            _authSig(forged ? keyPk(i) : OWNER_BASE + i, o, key, expiry, nonce, dl, vault.domainSeparator());
        vm.prank(relayer);
        try vault.authorizeSessionKeyFor(o, key, expiry, nonce, dl, sig) {
            renewed++;
            if (forged) violation = 10;
        } catch {
            rejected++;
            if (!forged) violation = 11;
        }
    }

    function withdraw(uint8 w, uint32 amt) external {
        address o = ownerOf(w % PLAYERS);
        uint256 bal = vault.lobbyBalance(o);
        if (bal == 0) return;
        uint256 a = bound(amt, 1, bal);
        vm.prank(o);
        try vault.withdraw(a) {} catch {}
    }

    function seat(uint8 w, uint8 t, uint8 seatSeed, uint32 amtSeed) external {
        uint256 i = w % PLAYERS;
        address o = ownerOf(i);
        uint32 table = _t(t);
        TableVault.TableConfig memory c = ledger.tableConfig(table);
        uint128 amt = uint128(bound(amtSeed, c.minBuyIn, c.maxBuyIn));
        uint256 bal = vault.lobbyBalance(o);
        if (bal < amt) {
            uint256 need = amt - bal;
            if (o.balance < need) return;
            vm.prank(o);
            try vault.deposit{value: need}() {} catch {
                return;
            }
        }
        uint8 s = uint8(seatSeed % c.maxSeats);
        uint256 nonce = ++nonceCounter;
        uint64 dl = uint64(block.timestamp + 1 hours);
        bytes memory sig = _buyInSig(table, i, s, amt, nonce, dl);
        vm.prank(relayer);
        try ledger.buyIn(o, table, s, amt, nonce, dl, sig) {
            buyIns++;
        } catch {
            rejected++;
        }
    }

    function leave(uint8 w, uint8 t, bool direct) external {
        uint256 i = w % PLAYERS;
        uint32 table = _t(t);
        if (direct) {
            vm.prank(ownerOf(i));
            try ledger.requestLeaveDirect(table) {
                leaves++;
            } catch {
                rejected++;
            }
        } else {
            uint256 nonce = ++nonceCounter;
            uint64 dl = uint64(block.timestamp + 1 hours);
            bytes memory sig = _leaveSig(table, i, nonce, dl);
            vm.prank(relayer);
            try ledger.requestLeave(ownerOf(i), table, nonce, dl, sig) {
                leaves++;
            } catch {
                rejected++;
            }
        }
    }

    function removeSeat(uint8 t, uint8 seatSeed) external {
        uint32 table = _t(t);
        uint8 s = uint8(seatSeed % ledger.tableConfig(table).maxSeats);
        // a seat in the open hand's snapshot must be refused with HandInProgress, and with nothing else
        bool inHand;
        uint64 id = ledger.openHandOf(table);
        if (id != 0) {
            (uint8[] memory seats,) = _seatsOf(id);
            for (uint256 i = 0; i < seats.length; i++) {
                if (seats[i] == s) inHand = true;
            }
        }
        vm.prank(relayer);
        try ledger.removeSeat(table, s) {
            leaves++;
            if (inHand) violation = 7;
        } catch (bytes memory err) {
            rejected++;
            if (inHand && bytes4(err) != TableVault.HandInProgress.selector) violation = 8;
        }
    }

    function setBlinds(uint8 t, uint8 level) external {
        vm.prank(relayer);
        try ledger.setBlindLevel(_t(t), level % 5) {} catch {}
    }

    function sweep(uint8 t) external {
        vm.prank(relayer);
        try ledger.sweepRake(_t(t)) {
            sweeps++;
        } catch {}
    }

    function setPause(bool on, uint8 gate) external {
        vm.prank(operator);
        if (on && gate % 6 == 0) {
            try vault.pause() {} catch {}
        } else {
            try vault.unpause() {} catch {}
        }
    }

    function setFlag(uint8 w, uint8 flags) external {
        vm.prank(complianceSigner);
        reg.setFlags(ownerOf(w % PLAYERS), flags % 16 == 0 ? uint8(1) : uint8(0));
    }

    /// @dev Blocks pass with no time: must never make a timeout allowed.
    /// @dev TEL the relayer has received since setUp; must equal everything claimed.
    function relayerGain() external view returns (uint256) {
        return relayer.balance - relayerStart;
    }

    function roll(uint8 blocks) external {
        vm.roll(block.number + (blocks % 32));
    }

    /// @dev Time passes with no new block: this is what makes timeouts allowed.
    function wait(uint8 secs) external {
        vm.warp(block.timestamp + (secs % 24));
    }

    function claimFees(uint8 t, bool byRelayer) external {
        uint32 table = _t(t);
        uint256 owed = ledger.unclaimedHandFees(table);
        uint256 before = relayer.balance;
        vm.prank(byRelayer ? relayer : ownerOf(0));
        try ledger.claimHandFees(table) {
            claimed += owed;
            if (owed > 0) claimsPaid++;
            if (!byRelayer || relayer.balance != before + owed) violation = 5;
        } catch {
            if (byRelayer && owed > 0) violation = 6;
        }
    }

    // ------------------------------------------------------------ hands

    function advance(uint8 t, uint256 seed) external {
        _advance(t, seed);
    }

    /// @dev Drives one table through up to 40 consecutive steps so that whole hands are reached.
    function playRound(uint8 t, uint256 seed) external {
        for (uint256 k = 0; k < 40; k++) {
            _advance(t, uint256(keccak256(abi.encode(seed, k))));
        }
    }

    function _advance(uint8 t, uint256 seed) internal {
        uint32 table = _t(t);
        uint64 id = cur[table];
        if (id != 0 && _phase(id) >= 6) {
            cur[table] = 0;
            id = 0;
        }
        if (id == 0) {
            _openNew(table);
            return;
        }
        uint8 ph = _phase(id);
        if (ph == 1) {
            (bytes32[] memory seeds, bytes[] memory sigs) = _seedsAndSigs(table, id);
            vm.prank(relayer);
            try ledger.startHand(id, seeds, sigs) {
                started++;
            } catch {
                rejected++;
            }
        } else if (ph == 2) {
            _blindsStep(id);
        } else if (ph == 3) {
            _dealStep(table, id, seed);
        } else if (ph == 4) {
            _actStep(id, seed);
        } else if (ph == 5) {
            _settleStep(table, id, seed);
        }
    }

    function _openNew(uint32 table) internal {
        uint64 id = nextHand++;
        vm.prank(relayer);
        try ledger.openHand(table, id, keccak256(abi.encodePacked(_server(id)))) {
            cur[table] = id;
            opened++;
            (,,,,, uint128[] memory st, uint128[] memory cm,,) = ledger.handView(id);
            uint256 sum;
            for (uint256 i = 0; i < st.length; i++) {
                sum += st[i] + cm[i];
            }
            handTotal[id] = sum;
        } catch {
            rejected++;
        }
    }

    function _blindsStep(uint64 id) internal {
        (uint8[] memory seats, uint8 button) = _seatsOf(id);
        uint256 n = seats.length;
        (,,,,,,,,, uint128[] memory sc) = ledger.handMeta(id);
        bool small = true;
        for (uint256 i = 0; i < n; i++) {
            if (sc[i] != 0) small = false;
        }
        uint256 sb = n == 2 ? button : (button + 1) % n;
        uint8 who = small ? seats[sb] : seats[(sb + 1) % n];
        vm.prank(relayer);
        try ledger.postBlind(id, who) {} catch {
            rejected++;
        }
    }

    function _dealStep(uint32 table, uint64 id, uint256 seed) internal {
        (,,, uint8 ns,,,,,,) = ledger.handMeta(id);
        bytes memory data = _streetData(id, ns);
        if (seed % 16 == 0) {
            if (ns == 0) {
                bytes32[] memory c = abi.decode(data, (bytes32[]));
                c[seed % c.length] = keccak256("forged");
                data = abi.encode(c);
            } else {
                data[0] = bytes1(uint8(data[0]) == 51 ? uint8(0) : uint8(data[0]) + 1);
            }
        }
        table;
        vm.prank(relayer);
        try ledger.dealStreet(id, ns, data) {} catch {
            rejected++;
        }
    }

    function _actStep(uint64 id, uint256 seed) internal {
        uint8 pos = _toAct(id);
        (uint32 t, uint8 seatNo, uint256 pk) = _actor(id);
        (,,, uint128 bet,, uint128[] memory st,,,) = ledger.handView(id);
        (,,,,,,,,, uint128[] memory sc) = ledger.handMeta(id);
        uint128 street = sc[pos];
        uint128 maxTo = street + st[pos];
        uint8 action;
        uint128 amount;
        uint256 pick = seed % 10;
        if (pick < 2) {
            action = 0;
        } else if (pick < 6) {
            action = street < bet ? 2 : 1;
        } else if (pick < 9) {
            action = 3;
            amount = uint128(bound(seed >> 8, uint256(bet) + 1, uint256(maxTo) + (seed % 7 == 0 ? 25 : 0)));
        } else {
            action = uint8((seed >> 3) % 5); // frequently illegal
            amount = uint128((seed >> 11) % 300);
        }
        uint32 seq = _nextSeq(id);
        uint64 dl = uint64(block.timestamp + 1 hours);
        uint256 signer = seed % 13 == 0 ? pk + 1 : pk;
        bytes memory sig = _actSig(id, t, signer, seq, action, amount, dl);
        if (seed % 5 == 0) {
            (address o,,) = ledger.seatOf(t, seatNo);
            vm.prank(o);
            try ledger.actDirect(id, seq, action, amount, dl, sig) returns (bool ok) {
                if (ok) actions++;
            } catch {
                rejected++;
            }
        } else {
            vm.prank(relayer);
            try ledger.act(id, seq, action, amount, dl, sig) returns (bool ok) {
                if (ok) actions++;
            } catch {
                rejected++;
            }
        }
    }

    function _committedSum(uint64 id) internal view returns (uint256 sum) {
        (,,,,,, uint128[] memory cm,,) = ledger.handView(id);
        for (uint256 i = 0; i < cm.length; i++) {
            sum += cm[i];
        }
    }

    function _settleStep(uint32 table, uint64 id, uint256 seed) internal {
        bytes32 serverSeed = seed % 40 == 0 ? keccak256("wrong") : _server(id);
        uint256 committed = _committedSum(id);
        TableVault.TableConfig memory c = ledger.tableConfig(table);
        vm.recordLogs();
        vm.prank(relayer);
        try ledger.settle(id, serverSeed) {
            Vm.Log[] memory logs = vm.getRecordedLogs();
            for (uint256 i = 0; i < logs.length; i++) {
                if (logs[i].topics[0] == HandLedger.HandSettled.selector) {
                    (, uint128 rake, uint128 uncalled, uint128[] memory p) =
                        abi.decode(logs[i].data, (bytes32, uint128, uint128, uint128[]));
                    uint256 paid = rake;
                    for (uint256 k = 0; k < p.length; k++) {
                        paid += p[k];
                    }
                    if (paid != committed) violation = 1;
                    if (rake > c.rakeCap) violation = 2;
                    if (uncalled > committed) violation = 3;
                    if (rake > 0) withRake++;
                    settled++;
                } else if (logs[i].topics[0] == HandLedger.HandVoided.selector) {
                    _checkVoid(logs[i], committed);
                } else if (logs[i].topics[0] == HandLedger.HandFeeRefunded.selector) {
                    voidedWithFee++;
                }
            }
        } catch {
            vm.getRecordedLogs();
            rejected++;
        }
    }

    function _checkVoid(Vm.Log memory log, uint256 committed) internal {
        (, uint128[] memory refunds) = abi.decode(log.data, (uint8, uint128[]));
        uint256 sum;
        for (uint256 k = 0; k < refunds.length; k++) {
            sum += refunds[k];
        }
        if (sum != committed) violation = 4;
        voided++;
    }

    function clock(uint8 t, uint8 op, uint8 who) external {
        uint32 table = _t(t);
        uint64 id = cur[table] == 0 ? ledger.openHandOf(table) : cur[table];
        if (id == 0) return;
        uint256 committed = _committedSum(id);
        vm.recordLogs();
        if (op % 3 == 0) {
            try ledger.timeout(id) {
                timeouts++;
            } catch {
                rejected++;
            }
        } else if (op % 3 == 1) {
            try ledger.voidHand(id) {} catch {
                rejected++;
            }
        } else {
            vm.prank(ownerOf(who % PLAYERS));
            try ledger.forceExit(table) {} catch {
                rejected++;
            }
        }
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics[0] == HandLedger.HandVoided.selector) _checkVoid(logs[i], committed);
            if (logs[i].topics[0] == HandLedger.HandFeeRefunded.selector) voidedWithFee++;
        }
    }
}

contract SliceInvariantTest is StdInvariant, Test {
    SliceHandler internal h;
    HandLedger internal ledger;

    string internal constant CUM = "cache/invariant-cumulative.txt";
    uint256 internal constant MIN_RUNS_BEFORE_COVERAGE_CHECK = 100;

    function setUp() public {
        vm.writeFile(CUM, "0,0,0,0,0");
        h = new SliceHandler();
        ledger = h.ledgerAddr();
        targetContract(address(h));
        bytes4[] memory sel = new bytes4[](23);
        sel[0] = SliceHandler.deposit.selector;
        sel[1] = SliceHandler.withdraw.selector;
        sel[2] = SliceHandler.seat.selector;
        sel[3] = SliceHandler.leave.selector;
        sel[4] = SliceHandler.sweep.selector;
        sel[5] = SliceHandler.setPause.selector;
        sel[6] = SliceHandler.setFlag.selector;
        sel[7] = SliceHandler.roll.selector;
        sel[8] = SliceHandler.advance.selector;
        sel[9] = SliceHandler.clock.selector;
        // the two most useful steps get double weight
        sel[10] = SliceHandler.advance.selector;
        sel[11] = SliceHandler.seat.selector;
        sel[12] = SliceHandler.playRound.selector;
        sel[13] = SliceHandler.playRound.selector;
        sel[14] = SliceHandler.seat.selector;
        sel[15] = SliceHandler.clock.selector;
        sel[16] = SliceHandler.removeSeat.selector;
        sel[17] = SliceHandler.wait.selector;
        sel[18] = SliceHandler.wait.selector;
        sel[19] = SliceHandler.claimFees.selector;
        sel[20] = SliceHandler.setBlinds.selector;
        sel[21] = SliceHandler.sponsorDeposit.selector;
        sel[22] = SliceHandler.authorizeFor.selector;
        targetSelector(FuzzSelector({addr: address(h), selectors: sel}));
    }

    function _owner(uint256 i) internal pure returns (address) {
        return vm.addr(0x1000 + i);
    }

    function _tables() internal view returns (uint32[2] memory t) {
        (t[0], t[1]) = h.idsOfTables();
    }

    function invariant_ledgerBalanceEqualsStacksCommittedAndRake() public view {
        uint32[2] memory ts = _tables();
        uint256 sum;
        for (uint256 k = 0; k < 2; k++) {
            for (uint8 s = 0; s < 9; s++) {
                (, uint128 st,) = ledger.seatOf(ts[k], s);
                sum += st;
            }
            sum += ledger.unsweptRake(ts[k]);
            sum += ledger.unclaimedHandFees(ts[k]);
            uint64 id = ledger.openHandOf(ts[k]);
            if (id != 0) {
                (,,,,,, uint128[] memory cm,,) = ledger.handView(id);
                for (uint256 i = 0; i < cm.length; i++) {
                    sum += cm[i];
                }
                sum += uint256(ledger.handFeeOf(id)) * cm.length; // held hand fees
            }
        }
        assertEq(address(ledger).balance, sum);
    }

    function invariant_vaultBalanceEqualsLobbyBalances() public view {
        uint256 sum;
        for (uint256 i = 0; i < 6; i++) {
            sum += h.vaultAddr().lobbyBalance(_owner(i));
        }
        assertEq(address(h.vaultAddr()).balance, sum);
    }

    function invariant_totalTelIsConstant() public view {
        uint256 sum = address(h.vaultAddr()).balance + address(ledger).balance + h.treasuryAddr().balance
            + address(0x2E1A).balance + h.SPONSOR().balance;
        for (uint256 i = 0; i < 6; i++) {
            sum += _owner(i).balance;
        }
        assertEq(sum, h.total());
    }

    function invariant_chipsConservedWithinEachOpenHand() public view {
        uint32[2] memory ts = _tables();
        for (uint256 k = 0; k < 2; k++) {
            uint64 id = ledger.openHandOf(ts[k]);
            if (id == 0) continue;
            (,,,,, uint128[] memory st, uint128[] memory cm,,) = ledger.handView(id);
            uint256 sum;
            for (uint256 i = 0; i < st.length; i++) {
                sum += st[i] + cm[i];
            }
            sum += uint256(ledger.handFeeOf(id)) * st.length;
            assertEq(sum, h.handTotal(id), "stacks plus committed plus held fee of the snapshot seats");
        }
    }

    function invariant_seatMapsAgree() public view {
        uint32[2] memory ts = _tables();
        for (uint256 k = 0; k < 2; k++) {
            for (uint8 s = 0; s < 9; s++) {
                (address o,,) = ledger.seatOf(ts[k], s);
                if (o == address(0)) continue;
                (bool seated, uint8 back) = ledger.seatOfOwner(ts[k], o);
                assertTrue(seated);
                assertEq(back, s);
            }
        }
    }

    function invariant_noRuleViolationRecorded() public view {
        assertEq(h.violation(), 0, "rake cap, payout conservation or refund exceeded");
    }

    function afterInvariant() public {
        // appends one line per run: opened settled voided withRake actions timeouts buyIns leaves rejected
        vm.writeLine(
            "cache/invariant-stats.txt",
            string.concat(
                vm.toString(h.opened()), " ", vm.toString(h.settled()), " ", vm.toString(h.voided()), " ",
                vm.toString(h.withRake()), " ", vm.toString(h.actions()), " ", vm.toString(h.timeouts()), " ",
                vm.toString(h.buyIns()), " ", vm.toString(h.leaves()), " ", vm.toString(h.rejected()), " ", vm.toString(h.voidedWithFee()), " ",
                vm.toString(h.claimsPaid())
            )
        );
        emit log_named_uint("hands opened", h.opened());
        emit log_named_uint("hands started", h.started());
        emit log_named_uint("hands settled", h.settled());
        emit log_named_uint("hands voided", h.voided());
        emit log_named_uint("settled with rake", h.withRake());
        emit log_named_uint("actions applied", h.actions());
        emit log_named_uint("timeouts", h.timeouts());
        emit log_named_uint("buy-ins", h.buyIns());
        emit log_named_uint("leaves", h.leaves());
        emit log_named_uint("rejected calls", h.rejected());
        _checkCumulativeCoverage();
        emit log_named_uint("voids after a fee was charged", h.voidedWithFee());
        emit log_named_uint("claims that paid out", h.claimsPaid());
        assertEq(h.relayerGain(), h.claimed(), "relayer gained exactly what was claimed");
    }

    /// @dev Each run starts from the same snapshot, so a counter is per run. Totals are kept in a file and,
    ///      once enough runs have finished, both fee paths must have been reached at least once.
    function _checkCumulativeCoverage() internal {
        string[] memory parts = vm.split(vm.readFile(CUM), ",");
        uint256 runs = vm.parseUint(parts[0]) + 1;
        uint256 voids = vm.parseUint(parts[1]) + h.voidedWithFee();
        uint256 claims = vm.parseUint(parts[2]) + h.claimsPaid();
        uint256 sponsored = vm.parseUint(parts[3]) + h.sponsored();
        uint256 renewed = vm.parseUint(parts[4]) + h.renewed();
        vm.writeFile(
            CUM,
            string.concat(
                vm.toString(runs), ",", vm.toString(voids), ",", vm.toString(claims), ",",
                vm.toString(sponsored), ",", vm.toString(renewed)
            )
        );
        emit log_named_uint("cumulative sponsored deposits", sponsored);
        emit log_named_uint("cumulative signed renewals", renewed);
        emit log_named_uint("cumulative runs", runs);
        emit log_named_uint("cumulative voids after a fee was charged", voids);
        emit log_named_uint("cumulative claims that paid out", claims);
        if (runs >= MIN_RUNS_BEFORE_COVERAGE_CHECK) {
            assertGt(voids, 0, "the fuzzer never reached a fee-refunding void");
            assertGt(claims, 0, "the fuzzer never reached a paying claim");
            assertGt(sponsored, 0, "the fuzzer never reached a sponsored deposit");
            assertGt(renewed, 0, "the fuzzer never reached a signed renewal");
        }
    }
}
