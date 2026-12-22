// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

/// @title SigLib
/// @notice TESTNET SLICE v0 (PLAN 3.12). Not audited, not for mainnet.
/// @dev ECDSA recovery that rejects malleable (high-s) signatures and the zero address, as the bench probe does.
library SigLib {
    error BadSignature();

    uint256 private constant HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    /// @notice Recovers the signer of `digest` from a 65-byte r,s,v signature.
    /// @dev Reverts on a wrong length, a high-s value, a v other than 27 or 28, or a zero recovered address.
    function recover(bytes32 digest, bytes calldata sig) internal pure returns (address signer) {
        if (sig.length != 65) revert BadSignature();
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly ("memory-safe") {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        if (uint256(s) > HALF_N || (v != 27 && v != 28)) revert BadSignature();
        signer = ecrecover(digest, v, r, s);
        if (signer == address(0)) revert BadSignature();
    }
}
