// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

/// @title AdminPass
/// @notice TESTNET SLICE v0 (PLAN 3.12). Not audited, not for mainnet.
/// @notice An ERC-721 that marks the wallets allowed into the admin dashboard. One account, the issuer,
/// issues and revokes passes. A holder cannot move its pass.
/// @dev Self-contained: the repo carries no token library. No upgrade, pause or way to receive value.
contract AdminPass {
    /// @notice The account that may issue and revoke passes.
    address public issuer;
    /// @notice The account that has been offered the issuer role and not yet taken it (zero when none).
    address public pendingIssuer;

    // Ids start at 1 so that 0 can mean "no pass", and are never reused so that an old id cannot come back to life.
    uint256 private _lastId;
    mapping(uint256 => address) private _ownerOf;
    mapping(address => uint256) private _passOf;
    address[] private _holders;
    mapping(address => uint256) private _indexOf;

    /// @notice ERC-721: emitted on issue (from the zero address) and on revoke (to the zero address).
    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    /// @notice Part of the ERC-721 interface. Never emitted: approvals are refused.
    event Approval(address indexed owner, address indexed approved, uint256 indexed tokenId);
    /// @notice Part of the ERC-721 interface. Never emitted: approvals are refused.
    event ApprovalForAll(address indexed owner, address indexed operator, bool approved);
    /// @notice A pass was issued.
    event Issued(address indexed to, uint256 indexed id);
    /// @notice A pass was revoked.
    event Revoked(address indexed holder, uint256 indexed id);
    /// @notice The issuer offered the role to another account.
    event IssuerTransferStarted(address indexed from, address indexed to);
    /// @notice The offered account took the role.
    event IssuerTransferred(address indexed from, address indexed to);

    error NotIssuer();
    error NotPendingIssuer();
    error NotTransferable();
    error ZeroAddress();
    error AlreadyHolds(address who);
    error NotHolder(address who);
    error NoSuchPass(uint256 id);
    error IndexOutOfRange(uint256 index);

    modifier onlyIssuer() {
        if (msg.sender != issuer) revert NotIssuer();
        _;
    }

    /// @param issuer_ The first issuer, who also gets pass number 1 so the dashboard is usable at once.
    constructor(address issuer_) {
        if (issuer_ == address(0)) revert ZeroAddress();
        issuer = issuer_;
        _mint(issuer_);
    }

    // ---- issuer ----

    /// @notice Gives `to` a new pass. Only the issuer.
    /// @dev No receiver callback: it would let a contract run code inside the issue.
    /// @param to The wallet, which must not hold a pass already.
    /// @return id The id of the new pass.
    function issue(address to) external onlyIssuer returns (uint256 id) {
        if (to == address(0)) revert ZeroAddress();
        if (_passOf[to] != 0) revert AlreadyHolds(to);
        return _mint(to);
    }

    /// @notice Burns the pass of `holder`. Only the issuer, whose own pass may be revoked too.
    /// @param holder The wallet that loses its pass.
    function revoke(address holder) external onlyIssuer {
        uint256 id = _passOf[holder];
        if (id == 0) revert NotHolder(holder);

        // Swap with the last and pop keeps the list dense; the moved holder's index has to follow it.
        uint256 index = _indexOf[holder];
        address last = _holders[_holders.length - 1];
        _holders[index] = last;
        _indexOf[last] = index;
        _holders.pop();

        delete _indexOf[holder];
        delete _passOf[holder];
        delete _ownerOf[id];

        emit Transfer(holder, address(0), id);
        emit Revoked(holder, id);
    }

    /// @notice Offers the issuer role to `next`. A later call replaces the offer.
    /// @dev Two steps, so a mistyped address cannot take the role away from everyone.
    /// @param next The account that may then call `acceptIssuer`.
    function transferIssuer(address next) external onlyIssuer {
        if (next == address(0)) revert ZeroAddress();
        pendingIssuer = next;
        emit IssuerTransferStarted(msg.sender, next);
    }

    /// @notice Takes the offered issuer role. Passes already issued stay as they are.
    function acceptIssuer() external {
        if (msg.sender != pendingIssuer) revert NotPendingIssuer();
        address previous = issuer;
        issuer = msg.sender;
        delete pendingIssuer;
        emit IssuerTransferred(previous, msg.sender);
    }

    // ---- reads ----

    /// @notice The collection name.
    function name() external pure returns (string memory) {
        return "TelcoinPoker Admin Pass";
    }

    /// @notice The collection symbol.
    function symbol() external pure returns (string memory) {
        return "TPADMIN";
    }

    /// @notice 1 when `owner` holds a pass, else 0. Reverts for the zero address, as ERC-721 requires.
    function balanceOf(address owner) external view returns (uint256) {
        if (owner == address(0)) revert ZeroAddress();
        return _passOf[owner] == 0 ? 0 : 1;
    }

    /// @notice The holder of pass `tokenId`. Reverts when there is no such pass.
    function ownerOf(uint256 tokenId) public view returns (address owner) {
        owner = _ownerOf[tokenId];
        if (owner == address(0)) revert NoSuchPass(tokenId);
    }

    /// @notice Metadata of pass `tokenId`, built on chain so that no server has to stay up for it.
    /// @dev "No." and not "#": in a data URI a "#" starts the fragment, which cuts the JSON off.
    function tokenURI(uint256 tokenId) external view returns (string memory) {
        ownerOf(tokenId);
        return string.concat(
            'data:application/json;utf8,{"name":"TelcoinPoker Admin Pass No. ',
            _decimal(tokenId),
            '","description":"Gives the wallet that holds it access to the TelcoinPoker admin dashboard and cannot be transferred."}'
        );
    }

    /// @notice ERC-165: true for ERC-165, ERC-721 and ERC-721 Metadata.
    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x01ffc9a7 || interfaceId == 0x80ac58cd || interfaceId == 0x5b5e139f;
    }

    /// @notice The id of the pass `who` holds, or 0 when none.
    function passOf(address who) external view returns (uint256) {
        return _passOf[who];
    }

    /// @notice How many passes are held now.
    function totalSupply() external view returns (uint256) {
        return _holders.length;
    }

    /// @notice The holder at position `index`. Positions change when a pass is revoked.
    function holderAt(uint256 index) external view returns (address) {
        if (index >= _holders.length) revert IndexOutOfRange(index);
        return _holders[index];
    }

    /// @notice Every wallet that holds a pass, in no fixed order.
    function holders() external view returns (address[] memory) {
        return _holders;
    }

    // ---- not transferable ----

    /// @notice Always reverts: a pass moves only by revoke and issue.
    function transferFrom(address, address, uint256) external pure {
        revert NotTransferable();
    }

    /// @notice Always reverts: a pass moves only by revoke and issue.
    function safeTransferFrom(address, address, uint256) external pure {
        revert NotTransferable();
    }

    /// @notice Always reverts: a pass moves only by revoke and issue.
    function safeTransferFrom(address, address, uint256, bytes calldata) external pure {
        revert NotTransferable();
    }

    /// @notice Always reverts: there is nothing to approve.
    function approve(address, uint256) external pure {
        revert NotTransferable();
    }

    /// @notice Always reverts: there is nothing to approve.
    function setApprovalForAll(address, bool) external pure {
        revert NotTransferable();
    }

    /// @notice Always the zero address for an existing pass. Reverts when there is no such pass.
    function getApproved(uint256 tokenId) external view returns (address) {
        ownerOf(tokenId);
        return address(0);
    }

    /// @notice Always false.
    function isApprovedForAll(address, address) external pure returns (bool) {
        return false;
    }

    // ---- internal ----

    function _mint(address to) private returns (uint256 id) {
        id = ++_lastId;
        _ownerOf[id] = to;
        _passOf[to] = id;
        _indexOf[to] = _holders.length;
        _holders.push(to);
        emit Transfer(address(0), to, id);
        emit Issued(to, id);
    }

    function _decimal(uint256 value) private pure returns (string memory) {
        uint256 length = 1;
        for (uint256 v = value; v >= 10; v /= 10) {
            length++;
        }
        bytes memory out = new bytes(length);
        while (length > 0) {
            out[--length] = bytes1(uint8(48 + value % 10));
            value /= 10;
        }
        return string(out);
    }
}
