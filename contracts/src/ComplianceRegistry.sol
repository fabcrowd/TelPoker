// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

/// @title ComplianceRegistry
/// @notice TESTNET SLICE v0 (PLAN 3.12). Not audited, not for mainnet.
/// @dev Holds the compliance flags the money-in check reads. Flags gate money coming in, never money going out.
contract ComplianceRegistry {
    /// @notice Flag bit: sanctioned address.
    uint8 public constant SANCTIONED = 1;
    /// @notice Flag bit: address in a blocked region.
    uint8 public constant BLOCKED_REGION = 2;
    /// @notice Flag bit: operator or staff address.
    uint8 public constant STAFF = 4;

    /// @notice The compliance signer, the only address that may set flags.
    address public immutable signer;

    mapping(address => uint8) private _flags;

    /// @notice Emitted when the flags of an address change.
    event FlagsSet(address indexed who, uint8 flags, uint8 previous);

    error NotSigner();
    error ZeroAddress();
    error UnknownFlags();

    /// @param signer_ The compliance signer.
    constructor(address signer_) {
        if (signer_ == address(0)) revert ZeroAddress();
        signer = signer_;
    }

    /// @notice Replaces the flags of `who`. Only the compliance signer may call it.
    /// @param who The address to flag.
    /// @param flags Bit set of SANCTIONED (1), BLOCKED_REGION (2) and STAFF (4).
    function setFlags(address who, uint8 flags) external {
        if (msg.sender != signer) revert NotSigner();
        if (who == address(0)) revert ZeroAddress();
        if (flags > 7) revert UnknownFlags();
        uint8 previous = _flags[who];
        _flags[who] = flags;
        emit FlagsSet(who, flags, previous);
    }

    /// @notice The flags of `who` (0 when none).
    function flagsOf(address who) external view returns (uint8) {
        return _flags[who];
    }
}
