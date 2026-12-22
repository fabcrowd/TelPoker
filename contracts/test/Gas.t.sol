// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {Fixture} from "./Fixture.sol";

/// @dev Logs the gas of the hand calls for 2, 5 and 9 seats (run with -vv). Asserts only that a hand completes.
contract GasTest is Fixture {
    function setUp() public {
        _deploy();
    }

    function _measure(uint256 n) internal {
        uint32 table = _table();
        uint64 id = uint64(100 + n);
        for (uint256 i = 0; i < n; i++) {
            _seat(table, i, uint8(i), 1000);
        }
        uint256 g;

        bytes32 sh = keccak256(abi.encodePacked(_server(id)));
        vm.prank(relayer);
        g = gasleft();
        ledger.openHand(table, id, sh);
        uint256 gOpen = g - gasleft();

        (bytes32[] memory seeds, bytes[] memory sigs) = _seedsAndSigs(table, id);
        vm.prank(relayer);
        g = gasleft();
        ledger.startHand(id, seeds, sigs);
        uint256 gStart = g - gasleft();

        (uint8[] memory seats, uint8 button) = _seatsOf(id);
        uint256 sb = n == 2 ? button : (button + 1) % n;
        vm.prank(relayer);
        g = gasleft();
        ledger.postBlind(id, seats[sb]);
        uint256 gBlind = g - gasleft();
        vm.prank(relayer);
        ledger.postBlind(id, seats[(sb + 1) % n]);

        bytes memory hole = _streetData(id, 0);
        vm.prank(relayer);
        g = gasleft();
        ledger.dealStreet(id, 0, hole);
        uint256 gHole = g - gasleft();

        uint256 gAct;
        {
            (uint32 t,, uint256 pk) = _actor(id);
            uint32 seq = _nextSeq(id);
            uint64 dl = uint64(block.timestamp + 1 hours);
            bytes memory sig = _actSig(id, t, pk, seq, 2, 0, dl);
            vm.prank(relayer);
            g = gasleft();
            ledger.act(id, seq, 2, 0, dl, sig);
            gAct = g - gasleft();
        }
        _playOut(id);
        vm.prank(relayer);
        g = gasleft();
        ledger.settle(id, _server(id));
        uint256 gSettle = g - gasleft();

        emit log_named_uint(string.concat("seats ", vm.toString(n), " openHand"), gOpen);
        emit log_named_uint(string.concat("seats ", vm.toString(n), " startHand"), gStart);
        emit log_named_uint(string.concat("seats ", vm.toString(n), " postBlind"), gBlind);
        emit log_named_uint(string.concat("seats ", vm.toString(n), " dealStreet(0)"), gHole);
        emit log_named_uint(string.concat("seats ", vm.toString(n), " act (call)"), gAct);
        emit log_named_uint(string.concat("seats ", vm.toString(n), " settle (showdown)"), gSettle);
        assertEq(_phase(id), 6);
    }

    function test_gasTwoSeats() public {
        _measure(2);
    }

    function test_gasFiveSeats() public {
        _measure(5);
    }

    function test_gasNineSeats() public {
        _measure(9);
    }
}
