// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {AdminPass} from "../src/AdminPass.sol";

/// @dev Fails the test if a pass is ever offered to it through the ERC-721 receiver hook.
contract RefusingReceiver {
    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        revert("called");
    }

    fallback() external {
        revert("called");
    }
}

contract AdminPassTest is Test {
    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Issued(address indexed to, uint256 indexed id);
    event Revoked(address indexed holder, uint256 indexed id);
    event IssuerTransferStarted(address indexed from, address indexed to);
    event IssuerTransferred(address indexed from, address indexed to);

    AdminPass internal pass;
    address internal issuer = makeAddr("issuer");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal stranger = makeAddr("stranger");

    function setUp() public {
        pass = new AdminPass(issuer);
    }

    function _issue(address to) internal returns (uint256) {
        vm.prank(issuer);
        return pass.issue(to);
    }

    function _revoke(address holder) internal {
        vm.prank(issuer);
        pass.revoke(holder);
    }

    // ---- constructor and metadata ----

    function test_constructorIssuesFirstPassToIssuer() public {
        vm.expectEmit();
        emit Transfer(address(0), alice, 1);
        vm.expectEmit();
        emit Issued(alice, 1);
        AdminPass p = new AdminPass(alice);
        assertEq(p.issuer(), alice);
        assertEq(p.pendingIssuer(), address(0));
        assertEq(p.ownerOf(1), alice);
        assertEq(p.passOf(alice), 1);
        assertEq(p.balanceOf(alice), 1);
        assertEq(p.totalSupply(), 1);
        assertEq(p.holderAt(0), alice);
    }

    function test_constructorRejectsZeroIssuer() public {
        vm.expectRevert(AdminPass.ZeroAddress.selector);
        new AdminPass(address(0));
    }

    function test_nameAndSymbol() public view {
        assertEq(pass.name(), "TelcoinPoker Admin Pass");
        assertEq(pass.symbol(), "TPADMIN");
    }

    function test_supportsInterface() public view {
        assertTrue(pass.supportsInterface(0x01ffc9a7));
        assertTrue(pass.supportsInterface(0x80ac58cd));
        assertTrue(pass.supportsInterface(0x5b5e139f));
        assertFalse(pass.supportsInterface(0xffffffff));
    }

    function test_tokenUriText() public {
        assertEq(
            pass.tokenURI(1),
            'data:application/json;utf8,{"name":"TelcoinPoker Admin Pass No. 1","description":"Gives the wallet that holds it access to the TelcoinPoker admin dashboard and cannot be transferred."}'
        );
        for (uint160 i = 0; i < 9; i++) {
            _issue(address(0x1000 + i));
        }
        assertEq(
            pass.tokenURI(10),
            'data:application/json;utf8,{"name":"TelcoinPoker Admin Pass No. 10","description":"Gives the wallet that holds it access to the TelcoinPoker admin dashboard and cannot be transferred."}'
        );
    }

    function test_readsOfAMissingPassRevert() public {
        uint256[2] memory missing = [uint256(0), 2];
        for (uint256 i = 0; i < missing.length; i++) {
            bytes memory err = abi.encodeWithSelector(AdminPass.NoSuchPass.selector, missing[i]);
            vm.expectRevert(err);
            pass.ownerOf(missing[i]);
            vm.expectRevert(err);
            pass.tokenURI(missing[i]);
            vm.expectRevert(err);
            pass.getApproved(missing[i]);
        }
    }

    function test_balanceOfZeroAddressReverts() public {
        vm.expectRevert(AdminPass.ZeroAddress.selector);
        pass.balanceOf(address(0));
    }

    function test_addressWithoutPass() public view {
        assertEq(pass.balanceOf(stranger), 0);
        assertEq(pass.passOf(stranger), 0);
    }

    // ---- issue ----

    function test_issue() public {
        vm.expectEmit(address(pass));
        emit Transfer(address(0), alice, 2);
        vm.expectEmit(address(pass));
        emit Issued(alice, 2);
        assertEq(_issue(alice), 2);
        assertEq(pass.ownerOf(2), alice);
        assertEq(pass.passOf(alice), 2);
        assertEq(pass.balanceOf(alice), 1);
        assertEq(pass.totalSupply(), 2);
        assertEq(pass.holderAt(1), alice);
    }

    function test_issueOnlyIssuer() public {
        vm.prank(stranger);
        vm.expectRevert(AdminPass.NotIssuer.selector);
        pass.issue(stranger);
    }

    function test_holderCannotIssue() public {
        _issue(alice);
        vm.prank(alice);
        vm.expectRevert(AdminPass.NotIssuer.selector);
        pass.issue(bob);
    }

    function test_issueRejectsZeroAddress() public {
        vm.prank(issuer);
        vm.expectRevert(AdminPass.ZeroAddress.selector);
        pass.issue(address(0));
    }

    function test_issueRejectsSecondPass() public {
        vm.prank(issuer);
        vm.expectRevert(abi.encodeWithSelector(AdminPass.AlreadyHolds.selector, issuer));
        pass.issue(issuer);
    }

    function test_issueNeverCallsTheReceiver() public {
        address r = address(new RefusingReceiver());
        _issue(r);
        assertEq(pass.balanceOf(r), 1);
    }

    // ---- revoke ----

    function test_revoke() public {
        uint256 id = _issue(alice);
        vm.expectEmit(address(pass));
        emit Transfer(alice, address(0), id);
        vm.expectEmit(address(pass));
        emit Revoked(alice, id);
        _revoke(alice);
        assertEq(pass.balanceOf(alice), 0);
        assertEq(pass.passOf(alice), 0);
        assertEq(pass.totalSupply(), 1);
        vm.expectRevert(abi.encodeWithSelector(AdminPass.NoSuchPass.selector, id));
        pass.ownerOf(id);
    }

    function test_revokeOnlyIssuer() public {
        _issue(alice);
        vm.prank(stranger);
        vm.expectRevert(AdminPass.NotIssuer.selector);
        pass.revoke(alice);
        vm.prank(alice);
        vm.expectRevert(AdminPass.NotIssuer.selector);
        pass.revoke(alice);
    }

    function test_revokeRejectsNonHolder() public {
        vm.prank(issuer);
        vm.expectRevert(abi.encodeWithSelector(AdminPass.NotHolder.selector, stranger));
        pass.revoke(stranger);
    }

    function test_issuerMayRevokeItsOwnPassAndStaysIssuer() public {
        _revoke(issuer);
        assertEq(pass.totalSupply(), 0);
        assertEq(pass.holders().length, 0);
        assertEq(pass.issuer(), issuer);
        assertEq(_issue(issuer), 2);
    }

    function test_reissueGivesANewId() public {
        assertEq(_issue(alice), 2);
        _revoke(alice);
        assertEq(_issue(alice), 3);
        assertEq(pass.ownerOf(3), alice);
        vm.expectRevert(abi.encodeWithSelector(AdminPass.NoSuchPass.selector, 2));
        pass.ownerOf(2);
    }

    // ---- holder list ----

    function test_removingAHolderKeepsTheListDense() public {
        _issue(alice);
        _issue(bob);
        _issue(carol);
        _revoke(alice); // middle: carol moves into the gap
        address[] memory h = pass.holders();
        assertEq(h.length, 3);
        assertEq(h[0], issuer);
        assertEq(h[1], carol);
        assertEq(h[2], bob);
        // The moved holder's index must have moved with it, or this removes the wrong entry.
        _revoke(carol);
        h = pass.holders();
        assertEq(h.length, 2);
        assertEq(h[0], issuer);
        assertEq(h[1], bob);
        _revoke(bob); // last
        _revoke(issuer);
        assertEq(pass.holders().length, 0);
    }

    function test_holderAtOutOfRangeReverts() public {
        vm.expectRevert(abi.encodeWithSelector(AdminPass.IndexOutOfRange.selector, 1));
        pass.holderAt(1);
    }

    // ---- issuer handover ----

    function test_handoverTakesTwoSteps() public {
        _issue(alice);
        vm.expectEmit(address(pass));
        emit IssuerTransferStarted(issuer, bob);
        vm.prank(issuer);
        pass.transferIssuer(bob);
        assertEq(pass.issuer(), issuer);
        assertEq(pass.pendingIssuer(), bob);

        // An offer gives no power until it is accepted.
        vm.prank(bob);
        vm.expectRevert(AdminPass.NotIssuer.selector);
        pass.issue(carol);
        vm.prank(bob);
        vm.expectRevert(AdminPass.NotIssuer.selector);
        pass.revoke(alice);
        vm.prank(bob);
        vm.expectRevert(AdminPass.NotIssuer.selector);
        pass.transferIssuer(carol);

        vm.expectEmit(address(pass));
        emit IssuerTransferred(issuer, bob);
        vm.prank(bob);
        pass.acceptIssuer();
        assertEq(pass.issuer(), bob);
        assertEq(pass.pendingIssuer(), address(0));

        vm.prank(issuer);
        vm.expectRevert(AdminPass.NotIssuer.selector);
        pass.issue(carol);
        vm.prank(issuer);
        vm.expectRevert(AdminPass.NotIssuer.selector);
        pass.revoke(alice);
        vm.prank(issuer);
        vm.expectRevert(AdminPass.NotIssuer.selector);
        pass.transferIssuer(issuer);

        // Passes issued before the handover stay valid; the role and the passes are separate.
        assertEq(pass.ownerOf(1), issuer);
        assertEq(pass.ownerOf(2), alice);
        assertEq(pass.balanceOf(bob), 0);
        vm.prank(bob);
        assertEq(pass.issue(carol), 3);
    }

    function test_transferIssuerOnlyIssuer() public {
        vm.prank(stranger);
        vm.expectRevert(AdminPass.NotIssuer.selector);
        pass.transferIssuer(stranger);
    }

    function test_transferIssuerRejectsZeroAddress() public {
        vm.prank(issuer);
        vm.expectRevert(AdminPass.ZeroAddress.selector);
        pass.transferIssuer(address(0));
    }

    function test_acceptIssuerOnlyPending() public {
        vm.prank(stranger);
        vm.expectRevert(AdminPass.NotPendingIssuer.selector);
        pass.acceptIssuer();
        vm.prank(issuer);
        pass.transferIssuer(bob);
        vm.prank(issuer);
        vm.expectRevert(AdminPass.NotPendingIssuer.selector);
        pass.acceptIssuer();
    }

    function test_aLaterTransferReplacesThePendingIssuer() public {
        vm.startPrank(issuer);
        pass.transferIssuer(bob);
        pass.transferIssuer(carol);
        vm.stopPrank();
        vm.prank(bob);
        vm.expectRevert(AdminPass.NotPendingIssuer.selector);
        pass.acceptIssuer();
    }

    // ---- not transferable ----

    function test_everyTransferAndApprovalPathReverts() public {
        _issue(alice);
        address[3] memory callers = [alice, issuer, stranger];
        for (uint256 i = 0; i < callers.length; i++) {
            vm.startPrank(callers[i]);
            vm.expectRevert(AdminPass.NotTransferable.selector);
            pass.transferFrom(alice, bob, 2);
            vm.expectRevert(AdminPass.NotTransferable.selector);
            pass.safeTransferFrom(alice, bob, 2);
            vm.expectRevert(AdminPass.NotTransferable.selector);
            pass.safeTransferFrom(alice, bob, 2, "x");
            vm.expectRevert(AdminPass.NotTransferable.selector);
            pass.approve(bob, 2);
            vm.expectRevert(AdminPass.NotTransferable.selector);
            pass.setApprovalForAll(bob, true);
            vm.stopPrank();
        }
        assertEq(pass.ownerOf(2), alice);
        assertEq(pass.getApproved(2), address(0));
        assertFalse(pass.isApprovedForAll(alice, bob));
    }

    function test_takesNoValue() public {
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(pass).call{value: 1}("");
        assertFalse(ok);
        (ok,) = address(pass).call{value: 1}(abi.encodeCall(AdminPass.totalSupply, ()));
        assertFalse(ok);
    }
}

/// @dev Drives issue and revoke over a few addresses and keeps its own model of who holds what.
/// Mismatches are recorded, not asserted: the invariant runner swallows a revert inside a handler.
contract AdminPassHandler is Test {
    AdminPass public immutable pass;
    address[5] public actors;

    mapping(address => bool) public held;
    uint256 public lastId = 1;
    uint256 public count = 1;
    bool public broken;

    constructor(AdminPass pass_, address issuer_) {
        pass = pass_;
        actors = [issuer_, address(0xA1), address(0xA2), address(0xA3), address(0xA4)];
        held[issuer_] = true;
    }

    function issue(uint256 seed) external {
        address who = actors[seed % actors.length];
        vm.prank(actors[0]);
        try pass.issue(who) returns (uint256 id) {
            if (held[who] || id != lastId + 1) broken = true;
            held[who] = true;
            lastId = id;
            count++;
        } catch {
            if (!held[who]) broken = true;
        }
    }

    function revoke(uint256 seed) external {
        address who = actors[seed % actors.length];
        vm.prank(actors[0]);
        try pass.revoke(who) {
            if (!held[who]) broken = true;
            held[who] = false;
            count--;
        } catch {
            if (held[who]) broken = true;
        }
    }
}

contract AdminPassInvariantTest is Test {
    AdminPass internal pass;
    AdminPassHandler internal handler;

    function setUp() public {
        address issuer = makeAddr("issuer");
        pass = new AdminPass(issuer);
        handler = new AdminPassHandler(pass, issuer);
        targetContract(address(handler));
    }

    function invariant_holderListMatchesPasses() public view {
        assertFalse(handler.broken());
        address[] memory h = pass.holders();
        assertEq(pass.totalSupply(), h.length);
        assertEq(h.length, handler.count());
        for (uint256 i = 0; i < h.length; i++) {
            assertEq(pass.holderAt(i), h[i]);
            assertEq(pass.ownerOf(pass.passOf(h[i])), h[i]);
            for (uint256 j = i + 1; j < h.length; j++) {
                assertTrue(h[i] != h[j]);
            }
        }
        for (uint256 a = 0; a < 5; a++) {
            address who = handler.actors(a);
            bool listed;
            for (uint256 i = 0; i < h.length; i++) {
                if (h[i] == who) listed = true;
            }
            assertEq(listed, handler.held(who));
            assertEq(pass.balanceOf(who), listed ? 1 : 0);
            if (!listed) assertEq(pass.passOf(who), 0);
        }
    }
}
