// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {HandLedger} from "../src/HandLedger.sol";

/// @dev TEST ONLY. Sets the stored previous button so a hand can be replayed from a given button history.
///      Production code has no such hook.
contract HarnessLedger is HandLedger {
    constructor(address operator_, address vault_, address treasury_) HandLedger(operator_, vault_, treasury_) {}

    function setPrevButton(uint32 table, uint8 seat) external {
        tables[table].lastButtonPlus1 = seat + 1;
    }
}
