// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {SigLib} from "./SigLib.sol";

/// @notice Read side of the compliance registry used by the money-in check.
interface IComplianceRegistry {
    /// @notice The flags of an address (0 when none).
    function flagsOf(address who) external view returns (uint8);
}

/// @title PlayerVault
/// @notice TESTNET SLICE v0 (PLAN 3.12). Not audited, not for mainnet.
/// @dev Non-custodial lobby balance. Only the owner can withdraw, and only to its own address. The one table
///      contract (set once by the operator) may move a lobby balance into a table and credit exits back, and
///      may burn unordered nonces for relayed calls. No receive or fallback: plain TEL sent here reverts.
///      Fee-free start: one sponsor (set by the operator) may add its own TEL to another account's lobby balance,
///      and an owner may set a session key by signature, so a new player needs to send no transaction.
contract PlayerVault {
    struct SessionKey {
        address key;
        uint64 expiry;
    }

    bytes32 private constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant AUTHORIZE_TYPEHASH =
        keccak256("AuthorizeSessionKey(address owner,address key,uint64 expiry,uint256 nonce,uint64 deadline)");
    // the same name and version as TableVault's domain
    bytes32 private constant NAME_HASH = keccak256("TelcoinPoker");
    bytes32 private constant VERSION_HASH = keccak256("slice-0");

    /// @notice Gas given to the wallet part of a sponsored deposit (the owner may carry delegated code).
    uint256 public constant TO_WALLET_GAS = 30_000;

    /// @notice The operator: sets the table contract once, pauses and unpauses, sets the sponsor.
    address public immutable operator;
    /// @notice The compliance registry read by the money-in check.
    IComplianceRegistry public immutable registry;
    /// @notice The only contract allowed to move lobby balances; zero until set.
    address public tableVault;

    bool private _paused;
    uint256 private _lock = 1;
    mapping(address => uint256) private _lobby;
    mapping(address => SessionKey) private _keys;
    mapping(address => mapping(uint256 => uint256)) private _nonceWords;
    /// @notice The only account that may call `sponsorDeposit`; zero means sponsoring is off.
    address public sponsor;

    /// @notice TEL deposited into a lobby balance.
    event Deposited(address indexed owner, uint256 amount);
    /// @notice TEL withdrawn from a lobby balance to its owner.
    event Withdrawn(address indexed owner, uint256 amount);
    /// @notice A session key was set (replacing any earlier one).
    event SessionKeyAuthorized(address indexed owner, address indexed key, uint64 expiry);
    /// @notice A session key was revoked.
    event SessionKeyRevoked(address indexed owner, address indexed key);
    /// @notice The table contract moved lobby TEL into a table.
    event DebitedToTable(address indexed owner, uint256 amount);
    /// @notice The table contract credited an exit to a lobby balance.
    event CreditedFromTable(address indexed owner, uint256 amount);
    /// @notice An unordered nonce was consumed by the table contract or by a signed session key authorization.
    event NonceUsed(address indexed owner, uint256 nonce);
    /// @notice An owner cancelled an unordered nonce.
    event NonceCancelled(address indexed owner, uint256 nonce);
    /// @notice The table contract was set (once).
    event TableVaultSet(address indexed tableVault);
    /// @notice Money-in was paused.
    event Paused();
    /// @notice Money-in was unpaused.
    event Unpaused();
    /// @notice The sponsor was set or changed; zero switches sponsoring off.
    event SponsorSet(address indexed sponsor);
    /// @notice The part of a sponsored deposit that was sent to the owner's own wallet.
    event SponsoredToWallet(address indexed owner, uint256 amount);

    error NotOperator();
    error NotSponsor();
    error WalletPartTooLarge();
    error Expired();
    error BadSigner();
    error NotTableVault();
    error TableVaultAlreadySet();
    error TableVaultNotSet();
    error ZeroAddress();
    error ZeroAmount();
    error PausedError();
    error Flagged();
    error InsufficientBalance();
    error TransferFailed();
    error Reentrancy();
    error BadExpiry();
    error NonceAlreadyUsed();
    error AlreadyPaused();
    error NotPaused();

    modifier onlyOperator() {
        if (msg.sender != operator) revert NotOperator();
        _;
    }

    modifier onlyTable() {
        if (msg.sender != tableVault || msg.sender == address(0)) revert NotTableVault();
        _;
    }

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    /// @param operator_ The operator address.
    /// @param registry_ The compliance registry.
    constructor(address operator_, address registry_) {
        if (operator_ == address(0) || registry_ == address(0)) revert ZeroAddress();
        operator = operator_;
        registry = IComplianceRegistry(registry_);
    }

    // ------------------------------------------------------------------ operator

    /// @notice Sets the table contract. Operator only, once. Deposits are refused until it is set.
    function setTableVault(address table) external onlyOperator {
        if (tableVault != address(0)) revert TableVaultAlreadySet();
        if (table == address(0)) revert ZeroAddress();
        tableVault = table;
        emit TableVaultSet(table);
    }

    /// @notice Stops money coming in (deposits and buy-ins). Never blocks withdrawals or leaving.
    function pause() external onlyOperator {
        if (_paused) revert AlreadyPaused();
        _paused = true;
        emit Paused();
    }

    /// @notice Lets money come in again.
    function unpause() external onlyOperator {
        if (!_paused) revert NotPaused();
        _paused = false;
        emit Unpaused();
    }

    /// @notice Sets or changes the sponsor. Operator only; zero switches sponsoring off.
    function setSponsor(address sponsor_) external onlyOperator {
        sponsor = sponsor_;
        emit SponsorSet(sponsor_);
    }

    // ------------------------------------------------------------------ sponsor and signed calls

    /// @notice Adds `msg.value - toWallet` to the lobby balance of `owner`, sets the session key `owner` signed
    ///         for and sends `toWallet` to `owner` (so it can pay the gas of its own `withdraw`). Sponsor only.
    ///         Runs the money-in check on `owner`. If the send fails, that part goes to the lobby balance too.
    /// @dev Safe against the receiver calling back: the send comes after the signature check, the nonce and every
    ///      state write. `nonReentrant` blocks `withdraw`; `debitToTable`, `creditFromTable` and this function
    ///      need the table or the sponsor. `deposit` only adds the caller's own TEL, and the session key calls
    ///      move no TEL and cannot reuse the nonce. The one write after the send happens only when the send
    ///      failed, which undoes all the receiver did, and it adds to the stored balance, not to a cached one.
    /// @param owner The account credited; it must have signed `sig`.
    /// @param toWallet The part of `msg.value` sent to `owner`; less than `msg.value`. Not signed: it can only
    ///        give to the owner.
    /// @param key The session key (replaces any earlier one).
    /// @param expiry Unix time after which the key is no longer valid.
    /// @param nonce Unordered one-shot nonce of `owner`, shared with table calls.
    /// @param deadline Unix time after which the signature is void.
    /// @param sig The owner's EIP-712 `AuthorizeSessionKey` signature.
    function sponsorDeposit(
        address owner,
        uint256 toWallet,
        address key,
        uint64 expiry,
        uint256 nonce,
        uint64 deadline,
        bytes calldata sig
    ) external payable nonReentrant {
        if (msg.sender != sponsor) revert NotSponsor();
        if (toWallet != 0 && toWallet >= msg.value) revert WalletPartTooLarge();
        _deposit(owner, msg.value - toWallet);
        _authorizeSigned(owner, key, expiry, nonce, deadline, sig);
        if (toWallet == 0) return;
        (bool ok,) = owner.call{value: toWallet, gas: TO_WALLET_GAS}("");
        if (ok) {
            emit SponsoredToWallet(owner, toWallet);
        } else {
            _lobby[owner] += toWallet;
            emit Deposited(owner, toWallet);
        }
    }

    /// @notice Sets the session key of `owner` from its signature. Anyone may relay it.
    /// @dev Same parameters as `sponsorDeposit`. Like `authorizeSessionKey`, not gated by pause or flags.
    function authorizeSessionKeyFor(
        address owner,
        address key,
        uint64 expiry,
        uint256 nonce,
        uint64 deadline,
        bytes calldata sig
    ) external {
        _authorizeSigned(owner, key, expiry, nonce, deadline, sig);
    }

    // ------------------------------------------------------------------ owner

    /// @notice Adds `msg.value` to the caller's lobby balance. Runs the money-in check.
    function deposit() external payable {
        _deposit(msg.sender, msg.value);
    }

    /// @notice Deposits and authorizes a session key in one call.
    /// @param key The session key (replaces any earlier one).
    /// @param expiry Unix time after which the key is no longer valid.
    function depositAndAuthorize(address key, uint64 expiry) external payable {
        _deposit(msg.sender, msg.value);
        _authorize(msg.sender, key, expiry);
    }

    /// @notice Sets the caller's session key, replacing the old one. It can sign table actions only.
    function authorizeSessionKey(address key, uint64 expiry) external {
        _authorize(msg.sender, key, expiry);
    }

    /// @notice Removes the caller's session key.
    function revokeSessionKey() external {
        address old = _keys[msg.sender].key;
        delete _keys[msg.sender];
        emit SessionKeyRevoked(msg.sender, old);
    }

    /// @notice Sends `amount` of the caller's lobby balance to the caller. Never gated by pause or flags.
    function withdraw(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 bal = _lobby[msg.sender];
        if (amount > bal) revert InsufficientBalance();
        _lobby[msg.sender] = bal - amount;
        emit Withdrawn(msg.sender, amount);
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    /// @notice Burns an unordered nonce of the caller so a signed relayed call using it can never run.
    function cancelNonce(uint256 nonce) external {
        _nonceWords[msg.sender][nonce >> 8] |= uint256(1) << (nonce & 0xff);
        emit NonceCancelled(msg.sender, nonce);
    }

    // ------------------------------------------------------------------ table only

    /// @notice Moves lobby TEL of `owner` into the table contract. Runs the money-in check on the owner.
    function debitToTable(address owner, uint256 amount) external onlyTable nonReentrant {
        if (amount == 0) revert ZeroAmount();
        _moneyInCheck(owner);
        uint256 bal = _lobby[owner];
        if (amount > bal) revert InsufficientBalance();
        _lobby[owner] = bal - amount;
        emit DebitedToTable(owner, amount);
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    /// @notice Credits an exit from a table to the lobby balance of `owner`. Never gated.
    function creditFromTable(address owner) external payable onlyTable {
        _lobby[owner] += msg.value;
        emit CreditedFromTable(owner, msg.value);
    }

    /// @notice Consumes an unordered one-shot nonce of `owner`; reverts when it was used or cancelled.
    function useNonce(address owner, uint256 nonce) external onlyTable {
        _useNonce(owner, nonce);
    }

    function _useNonce(address owner, uint256 nonce) private {
        uint256 word = _nonceWords[owner][nonce >> 8];
        uint256 bit = uint256(1) << (nonce & 0xff);
        if (word & bit != 0) revert NonceAlreadyUsed();
        _nonceWords[owner][nonce >> 8] = word | bit;
        emit NonceUsed(owner, nonce);
    }

    // ------------------------------------------------------------------ views

    /// @notice The EIP-712 domain separator of `AuthorizeSessionKey`, with this vault as verifying contract.
    function domainSeparator() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPEHASH, NAME_HASH, VERSION_HASH, block.chainid, address(this)));
    }

    /// @notice Lobby balance of `owner`.
    function lobbyBalance(address owner) external view returns (uint256) {
        return _lobby[owner];
    }

    /// @notice Current session key and its expiry (zero when none).
    function sessionKeyOf(address owner) external view returns (address key, uint64 expiry) {
        SessionKey storage k = _keys[owner];
        return (k.key, k.expiry);
    }

    /// @notice Whether `nonce` was used or cancelled by `owner`.
    function isNonceUsed(address owner, uint256 nonce) external view returns (bool) {
        return _nonceWords[owner][nonce >> 8] & (uint256(1) << (nonce & 0xff)) != 0;
    }

    /// @notice Whether money-in is paused.
    function paused() external view returns (bool) {
        return _paused;
    }

    // ------------------------------------------------------------------ internal

    /// @dev The one money-in check: not paused and no compliance flag on the owner.
    function _moneyInCheck(address who) private view {
        if (_paused) revert PausedError();
        if (registry.flagsOf(who) != 0) revert Flagged();
    }

    function _deposit(address who, uint256 amount) private {
        if (tableVault == address(0)) revert TableVaultNotSet();
        if (amount == 0) revert ZeroAmount();
        _moneyInCheck(who);
        _lobby[who] += amount;
        emit Deposited(who, amount);
    }

    function _authorize(address owner, address key, uint64 expiry) private {
        if (key == address(0)) revert ZeroAddress();
        if (expiry <= block.timestamp) revert BadExpiry();
        _keys[owner] = SessionKey(key, expiry);
        emit SessionKeyAuthorized(owner, key, expiry);
    }

    /// @dev The signer must be `owner` itself (no session key, no ERC-1271). Consumes the nonce.
    function _authorizeSigned(
        address owner,
        address key,
        uint64 expiry,
        uint256 nonce,
        uint64 deadline,
        bytes calldata sig
    ) private {
        if (block.timestamp > deadline) revert Expired();
        bytes32 structHash = keccak256(abi.encode(AUTHORIZE_TYPEHASH, owner, key, expiry, nonce, deadline));
        bytes32 digest = keccak256(abi.encodePacked(hex"1901", domainSeparator(), structHash));
        if (SigLib.recover(digest, sig) != owner) revert BadSigner();
        _useNonce(owner, nonce);
        _authorize(owner, key, expiry);
    }
}
