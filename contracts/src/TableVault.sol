// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {PlayerVault} from "./PlayerVault.sol";
import {SigLib} from "./SigLib.sol";

/// @title TableVault
/// @notice TESTNET SLICE v0 (PLAN 3.12). Not audited, not for mainnet.
/// @dev Tables, seats and the TEL escrow behind them. Invariant: address(this).balance equals the sum of all seat
///      stacks, all committed chips of open hands, all unswept rake, the hand fees held for open hands and all
///      unclaimed hand fees (TEL forced in by selfdestruct or as a block reward would add to the balance, and is
///      not counted). Every exit credits the owner's lobby balance
///      in PlayerVault; this contract never pushes TEL to a player wallet.
abstract contract TableVault {
    /// @notice Table parameters, fixed at creation except the blinds, which only `setBlindLevel` moves. `actTimeout`, `seedTimeout` and `settleTimeout` are in seconds
    ///         of `block.timestamp` (Adiri makes no block while no transaction waits). `handFee` is in wei, debited
    ///         from every seat dealt into a hand and paid to the table's relayer (zero allowed, at most the big blind).
    struct TableConfig {
        uint128 smallBlind;
        uint128 bigBlind;
        uint128 minBuyIn;
        uint128 maxBuyIn;
        uint8 maxSeats;
        uint16 rakeBps;
        uint128 rakeCap;
        uint32 actTimeout;
        uint32 seedTimeout;
        uint32 settleTimeout;
        address relayer;
        uint256 handFee;
    }

    struct Seat {
        address owner;
        bool leaving;
        uint128 stack;
    }

    struct Table {
        TableConfig cfg;
        uint64 openHand;
        uint16 snapMask;
        uint8 lastButtonPlus1;
        uint128 unswept;
        uint256 unclaimedFees;
        uint8 blindLevel;
        mapping(uint8 => Seat) seats;
        mapping(address => uint8) seatPlusOne;
    }

    bytes32 internal constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 internal constant RELAYED_TYPEHASH =
        keccak256("RelayedCall(address player,bytes4 call,bytes args,uint256 nonce,uint64 deadline)");
    bytes32 private constant NAME_HASH = keccak256("TelcoinPoker");
    bytes32 private constant VERSION_HASH = keccak256("slice-0");

    /// @notice Raised blinds always leave the table's largest buy-in worth at least this many big blinds.
    uint256 internal constant MIN_BIG_BLINDS = 20;
    uint8 internal constant MAX_BLIND_LEVEL = 16;

    /// @notice The operator: creates tables.
    address public immutable operator;
    /// @notice The player vault that funds buy-ins and receives exits.
    PlayerVault public immutable vault;
    /// @notice Receives swept rake.
    address public immutable treasury;
    /// @notice Number of tables created; table ids start at 1.
    uint32 public tableCount;

    mapping(uint32 => Table) internal tables;
    uint256 private _lock = 1;

    /// @notice A table was created.
    event TableCreated(uint32 indexed table, TableConfig config);
    /// @notice A player took a seat.
    event BoughtIn(uint32 indexed table, uint8 seat, address indexed owner, uint128 amount);
    /// @notice A player asked to leave; `immediate` is true when the seat was paid in the same transaction.
    event LeaveRequested(uint32 indexed table, uint8 seat, address indexed owner, bool immediate);
    /// @notice A seat was freed and `amount` credited to the owner's lobby balance (amount may be zero).
    event SeatPaid(uint32 indexed table, uint8 seat, address indexed owner, uint128 amount);
    /// @notice Unswept rake was sent to the treasury.
    event RakeSwept(uint32 indexed table, address indexed treasury, uint128 amount);
    /// @notice The table's blinds changed; `level` 0 is the blinds of creation and each level above doubles them.
    event BlindsChanged(uint32 indexed table, uint8 level, uint128 smallBlind, uint128 bigBlind);
    /// @notice The table's relayer claimed the hand fees of settled hands.
    event HandFeesClaimed(uint32 indexed table, address indexed relayer, uint256 amount);

    error NotOperator();
    error NotRelayer();
    error ZeroAddress();
    error BadConfig();
    error UnknownTable();
    error BadSeat();
    error SeatTaken();
    error AlreadySeated();
    error BadAmount();
    error StaffAddress();
    error NotSeated();
    error AlreadyLeaving();
    error Expired();
    error BadSigner();
    error HandInProgress();
    error NothingToSweep();
    error NothingToClaim();
    error ClaimFailed();
    error SweepFailed();
    error Reentrancy();
    error UnexpectedTransfer();

    modifier onlyRelayer(uint32 table) {
        _checkRelayer(table);
        _;
    }

    /// @dev One copy for every function with the modifier: HandLedger is close to the 24,576-byte code limit (EIP-170).
    function _checkRelayer(uint32 table) internal view {
        if (msg.sender != tables[table].cfg.relayer) revert NotRelayer();
    }

    modifier nonReentrant() {
        _enter();
        _;
        _lock = 1;
    }

    function _enter() private {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
    }

    /// @param operator_ The operator address.
    /// @param vault_ The player vault.
    /// @param treasury_ The rake treasury.
    constructor(address operator_, address vault_, address treasury_) {
        if (operator_ == address(0) || vault_ == address(0) || treasury_ == address(0)) revert ZeroAddress();
        operator = operator_;
        vault = PlayerVault(vault_);
        treasury = treasury_;
    }

    /// @dev Accepts TEL from the player vault only (buy-ins).
    receive() external payable {
        if (msg.sender != address(vault)) revert UnexpectedTransfer();
    }

    // ------------------------------------------------------------------ operator

    /// @notice Creates a table. Operator only.
    /// @param cfg The table parameters.
    /// @return table The new table id.
    function createTable(TableConfig calldata cfg) external returns (uint32 table) {
        if (msg.sender != operator) revert NotOperator();
        if (
            cfg.smallBlind == 0 || cfg.bigBlind < cfg.smallBlind || cfg.minBuyIn == 0 || cfg.minBuyIn > cfg.maxBuyIn
                || cfg.maxSeats < 2 || cfg.maxSeats > 9 || cfg.rakeBps > 1000 || cfg.actTimeout == 0
                || cfg.seedTimeout == 0 || cfg.settleTimeout == 0 || cfg.relayer == address(0)
                || cfg.handFee > cfg.bigBlind
        ) revert BadConfig();
        table = ++tableCount;
        tables[table].cfg = cfg;
        emit TableCreated(table, cfg);
    }

    // ------------------------------------------------------------------ relayed player calls

    /// @notice Seats `player` with `amount` of lobby TEL. Relayer of the table only; signed by the player's session key.
    /// @param player The owner of the lobby balance.
    /// @param table The table id.
    /// @param seat The table seat number (0-based).
    /// @param amount The buy-in, within the table's range.
    /// @param nonce Unordered one-shot nonce kept in PlayerVault.
    /// @param deadline Unix time after which the signature is void.
    /// @param sig EIP-712 RelayedCall signature by the player's current session key.
    function buyIn(
        address player,
        uint32 table,
        uint8 seat,
        uint128 amount,
        uint256 nonce,
        uint64 deadline,
        bytes calldata sig
    ) external onlyRelayer(table) {
        Table storage t = tables[table];
        if (seat >= t.cfg.maxSeats) revert BadSeat();
        if (t.seats[seat].owner != address(0)) revert SeatTaken();
        if (t.seatPlusOne[player] != 0) revert AlreadySeated();
        if (amount < t.cfg.minBuyIn || amount > t.cfg.maxBuyIn) revert BadAmount();
        if (player == operator || player == treasury || player == t.cfg.relayer) revert StaffAddress();
        _verifyRelayed(player, this.buyIn.selector, abi.encode(table, seat, amount), nonce, deadline, sig);
        t.seats[seat] = Seat(player, false, amount);
        t.seatPlusOne[player] = seat + 1;
        emit BoughtIn(table, seat, player, amount);
        vault.debitToTable(player, amount);
    }

    /// @notice Asks to leave `table` for `player`. Relayer of the table only; signed by the player's session key.
    /// @dev Never blocked by pause or flags.
    function requestLeave(address player, uint32 table, uint256 nonce, uint64 deadline, bytes calldata sig)
        external
        onlyRelayer(table)
    {
        _verifyRelayed(player, this.requestLeave.selector, abi.encode(table), nonce, deadline, sig);
        _leave(table, player);
    }

    /// @notice The seat owner's own leave request. Works with a dead relayer and is never blocked.
    function requestLeaveDirect(uint32 table) external {
        _leave(table, msg.sender);
    }

    /// @notice Drops a seat that is not in an open hand, on the relayer's initiative, and pays it at once.
    /// @dev Lets the relayer clear a seat that stalls the seed round, once that hand is voided. Never reads pause or
    ///      flags; the stack always goes to the owner's lobby balance. Reverts for an empty seat, and with
    ///      `HandInProgress` for a seat in the open hand's snapshot, so the relayer cannot mark a seat on its own: a
    ///      seat in a hand is marked only by a leave request its owner signed or sent.
    function removeSeat(uint32 table, uint8 seat) external onlyRelayer(table) {
        Table storage t = tables[table];
        if (seat >= t.cfg.maxSeats) revert BadSeat();
        // A seat in the hand is only ever marked by its owner: a marked seat loses its action clock.
        if (t.snapMask & (uint16(1) << seat) != 0) revert HandInProgress();
        _leaveSeat(table, seat);
    }

    // ------------------------------------------------------------------ blinds

    /// @notice Sets the table's blinds to those of creation times 2^`level`. Relayer of the table only, between hands only.
    /// @dev Never touches a stack, the buy-in range, the rake or the hand fee, and never blocks an exit. The players' vote
    ///      behind a raise is counted off chain; the contract only bounds what the relayer can do with it.
    function setBlindLevel(uint32 table, uint8 level) external onlyRelayer(table) {
        Table storage t = tables[table];
        TableConfig storage c = t.cfg;
        if (t.openHand != 0) revert HandInProgress();
        uint8 current = t.blindLevel;
        uint256 small = (uint256(c.smallBlind) >> current) << level;
        uint256 big = (uint256(c.bigBlind) >> current) << level;
        // A raise is bounded by maxBuyIn and a lower level only shrinks the blinds, so both always fit their type.
        if (level == current || level > MAX_BLIND_LEVEL || (level > current && big * MIN_BIG_BLINDS > c.maxBuyIn)) {
            revert BadConfig();
        }
        t.blindLevel = level;
        c.smallBlind = uint128(small);
        c.bigBlind = uint128(big);
        emit BlindsChanged(table, level, uint128(small), uint128(big));
    }

    // ------------------------------------------------------------------ rake

    /// @notice Sends the table's unswept rake to the treasury. Relayer of the table only.
    function sweepRake(uint32 table) external onlyRelayer(table) nonReentrant {
        Table storage t = tables[table];
        uint128 amount = t.unswept;
        if (amount == 0) revert NothingToSweep();
        t.unswept = 0;
        emit RakeSwept(table, treasury, amount);
        (bool ok,) = treasury.call{value: amount}("");
        if (!ok) revert SweepFailed();
    }

    /// @notice Pays the table's settled hand fees to its relayer. Relayer of the table only.
    /// @dev Pull payment. Touches only the table's own `unclaimedFees` balance, never a stack or a lobby balance.
    ///      Not affected by pause or compliance flags.
    function claimHandFees(uint32 table) external onlyRelayer(table) nonReentrant {
        Table storage t = tables[table];
        uint256 amount = t.unclaimedFees;
        if (amount == 0) revert NothingToClaim();
        t.unclaimedFees = 0;
        emit HandFeesClaimed(table, msg.sender, amount);
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert ClaimFailed();
    }

    // ------------------------------------------------------------------ views

    /// @notice Settled hand fees of the table that its relayer has not claimed yet.
    function unclaimedHandFees(uint32 table) external view returns (uint256) {
        return tables[table].unclaimedFees;
    }

    /// @notice Owner, stack and leave flag of a seat.
    function seatOf(uint32 table, uint8 seat) external view returns (address owner, uint128 stack, bool leaving) {
        Seat storage s = tables[table].seats[seat];
        return (s.owner, s.stack, s.leaving);
    }

    /// @notice The seat number held by `owner` at `table`, if any.
    function seatOfOwner(uint32 table, address owner) external view returns (bool seated, uint8 seat) {
        uint8 sp = tables[table].seatPlusOne[owner];
        return (sp != 0, sp == 0 ? 0 : sp - 1);
    }

    /// @notice How many times the blinds of creation are doubled now.
    function blindLevelOf(uint32 table) external view returns (uint8) {
        return tables[table].blindLevel;
    }

    /// @notice The parameters of a table, with the blinds of its current level.
    function tableConfig(uint32 table) external view returns (TableConfig memory) {
        return tables[table].cfg;
    }

    /// @notice Rake kept in the contract and not yet swept to the treasury.
    function unsweptRake(uint32 table) external view returns (uint128) {
        return tables[table].unswept;
    }

    /// @notice The hand id of the table's open hand, or 0 when none.
    function openHandOf(uint32 table) external view returns (uint64) {
        return tables[table].openHand;
    }

    /// @notice The EIP-712 domain separator for every signed message of the slice.
    function domainSeparator() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, block.chainid, address(this)));
    }

    // ------------------------------------------------------------------ internal

    function _digest(bytes32 structHash) internal view returns (bytes32) {
        return keccak256(abi.encodePacked(hex"1901", domainSeparator(), structHash));
    }

    function _verifyRelayed(
        address player,
        bytes4 selector,
        bytes memory args,
        uint256 nonce,
        uint64 deadline,
        bytes calldata sig
    ) private {
        if (block.timestamp > deadline) revert Expired();
        (address key, uint64 expiry) = vault.sessionKeyOf(player);
        if (key == address(0) || block.timestamp >= expiry) revert BadSigner();
        bytes32 structHash = keccak256(abi.encode(RELAYED_TYPEHASH, player, selector, keccak256(args), nonce, deadline));
        if (SigLib.recover(_digest(structHash), sig) != key) revert BadSigner();
        vault.useNonce(player, nonce);
    }

    /// @dev A snapshot seat of the open hand is only marked; any other seat is paid and freed at once.
    function _leave(uint32 table, address player) private {
        uint8 sp = tables[table].seatPlusOne[player];
        if (sp == 0) revert NotSeated();
        _leaveSeat(table, sp - 1);
    }

    function _leaveSeat(uint32 table, uint8 seat) private {
        Table storage t = tables[table];
        Seat storage s = t.seats[seat];
        address player = s.owner;
        if (player == address(0)) revert NotSeated();
        if (s.leaving) revert AlreadyLeaving();
        if (t.snapMask & (uint16(1) << seat) != 0) {
            s.leaving = true;
            emit LeaveRequested(table, seat, player, false);
        } else {
            emit LeaveRequested(table, seat, player, true);
            _release(table, seat);
        }
    }

    /// @dev Frees the seat and credits its stack to the owner's lobby balance.
    function _release(uint32 table, uint8 seat) internal {
        Table storage t = tables[table];
        Seat storage s = t.seats[seat];
        address owner = s.owner;
        uint128 stack = s.stack;
        delete t.seats[seat];
        delete t.seatPlusOne[owner];
        emit SeatPaid(table, seat, owner, stack);
        if (stack > 0) vault.creditFromTable{value: stack}(owner);
    }

    /// @dev At hand end: pays and frees seats that asked to leave, and frees seats with no chips left.
    function _releaseIfDue(uint32 table, uint8 seat) internal {
        Seat storage s = tables[table].seats[seat];
        if (s.leaving || s.stack == 0) _release(table, seat);
    }
}
