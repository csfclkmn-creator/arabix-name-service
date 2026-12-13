// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ArabixRegistrar} from "../src/ArabixRegistrar.sol";
import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {ArabixTestBase} from "./ArabixTestBase.sol";

/// @notice Registration races and duplicate registration, tested at the level the contracts can
///         actually enforce.
///
/// @dev What this suite can and cannot say. The registry serialises writes: within one block,
///      and across blocks, exactly one `create` for a label can succeed while it is unavailable,
///      and a second one reverts with `NameUnavailable` without taking payment. What no contract
///      here can prevent is a searcher copying a pending `register` transaction and paying more
///      for the same label before it lands; that is front-running, it needs commit-reveal or a
///      private mempool, and it is recorded as T-01 in docs/threat-model.md. The tests below
///      therefore prove the *outcome* of a race is a clean revert with no lost fee, not that the
///      race cannot happen.
contract ArabixRaceTest is ArabixTestBase {
    uint64 internal constant TERM = 1;

    function setUp() public override {
        super.setUp();
        vm.warp(1_800_000_000);
    }

    /// @dev Two registrations of one label in the same block: the second cannot also mint.
    function testTwoRegistrationsInTheSameBlockCannotBothWin() public {
        uint256 price = oracle.priceOf("doctor", TERM);

        _register("doctor", alice, TERM);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.NameUnavailable.selector, "doctor"));
        registrar.register{value: price}("doctor", bob, address(resolver), TERM);

        assertEq(nft.ownerOf(_id("doctor")), alice, "the first writer keeps the name");
        assertEq(nft.balanceOf(bob), 0, "the loser holds no token");
    }

    /// @dev The losing side of a race pays nothing: the revert rolls back the whole transfer.
    function testTheLoserOfARacePaysNoFee() public {
        uint256 price = oracle.priceOf("doctor", TERM);
        _register("doctor", alice, TERM);

        uint256 before = bob.balance;
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.NameUnavailable.selector, "doctor"));
        registrar.register{value: price}("doctor", bob, address(resolver), TERM);

        assertEq(bob.balance, before, "no fee leaves the losing account");
        assertEq(treasury.balance(), price, "the treasury holds exactly the winner's fee");
    }

    /// @dev A front-runner who pays far above the quote still loses to the writer who lands first.
    function testOverpayingDoesNotWinAnAlreadyRegisteredName() public {
        uint256 price = oracle.priceOf("doctor", TERM);
        _register("doctor", alice, TERM);

        uint256 before = bob.balance;
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.NameUnavailable.selector, "doctor"));
        registrar.register{value: price * 10}("doctor", bob, address(resolver), TERM);

        assertEq(bob.balance, before, "the overpaying loser is refunded by the revert");
        assertEq(nft.ownerOf(_id("doctor")), alice);
    }

    /// @dev A different label in the same block is not blocked by the first one.
    function testTwoDifferentLabelsInOneBlockBothSucceed() public {
        _register("doctor", alice, TERM);
        _register("shop", bob, TERM);

        assertEq(nft.ownerOf(_id("doctor")), alice);
        assertEq(nft.ownerOf(_id("shop")), bob);
    }

    /// @dev The reclaim race: at exactly `expiry + grace` the name is still unavailable, and one
    ///      second later the first reclaim wins and the second in the same block reverts.
    function testReclaimRaceAtTheExactGraceBoundary() public {
        _register("doctor", alice, TERM);
        uint256 tokenId = _id("doctor");
        uint64 expiry = registry.record(tokenId).expiry;
        uint256 graceEnd = uint256(expiry) + registry.gracePeriod();

        vm.warp(graceEnd);
        assertFalse(registry.available("doctor"), "the boundary second is still inside grace");

        uint256 price = oracle.priceOf("doctor", TERM);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.NameUnavailable.selector, "doctor"));
        registrar.register{value: price}("doctor", bob, address(resolver), TERM);

        vm.warp(graceEnd + 1);
        assertTrue(registry.available("doctor"), "one second later the name is reclaimable");

        _register("doctor", bob, TERM);
        assertEq(nft.ownerOf(tokenId), bob, "the reclaim mints to the new owner");

        // The same block, after the reclaim landed: the name is taken again.
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.NameUnavailable.selector, "doctor"));
        registrar.register{value: price}("doctor", alice, address(resolver), TERM);
    }

    /// @dev A reclaim by the previous owner is allowed, and it does not inherit their old records.
    function testThePreviousOwnerCanReclaimTheirOwnLapsedNameWithCleanRecords() public {
        _register("doctor", alice, TERM);
        uint256 tokenId = _id("doctor");

        vm.startPrank(alice);
        resolver.setAddr(bytes32(tokenId), alice);
        resolver.setText(bytes32(tokenId), "url", "https://alice.example");
        vm.stopPrank();

        vm.warp(uint256(registry.record(tokenId).expiry) + registry.gracePeriod() + 1);
        _register("doctor", alice, TERM);

        assertEq(nft.ownerOf(tokenId), alice);
        assertEq(resolver.addr(bytes32(tokenId)), address(0), "the old address record is cleared");
        assertEq(resolver.text(bytes32(tokenId), "url"), "", "the old text record is cleared");
    }

    /// @dev A transfer moves the right to renew and to write records with it, in the same block.
    function testTransferMovesRenewalRightsImmediately() public {
        _register("doctor", alice, TERM);
        uint256 tokenId = _id("doctor");

        vm.prank(alice);
        nft.transferFrom(alice, bob, tokenId);

        uint256 price = oracle.priceOf("doctor", TERM);
        vm.deal(alice, price);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.NotAuthorizedToRenew.selector, tokenId));
        registrar.renew{value: price}("doctor", TERM);

        vm.prank(bob);
        registrar.renew{value: price}("doctor", TERM);
        assertGt(registry.record(tokenId).expiry, uint64(block.timestamp) + 300 days);
    }

    /// @dev Renewal is refused from the first second past expiry plus grace, and registration is
    ///      the only way back in.
    function testRenewalAndRegistrationSwapAtTheGraceBoundary() public {
        _register("doctor", alice, TERM);
        _register("shop", alice, TERM);
        uint256 tokenId = _id("doctor");
        uint256 shopId = _id("shop");
        uint256 graceEnd = uint256(registry.record(tokenId).expiry) + registry.gracePeriod();
        uint256 price = oracle.priceOf("doctor", TERM);

        // The last second of grace: renewal still works, and it restarts the term from now.
        vm.warp(graceEnd);
        vm.prank(alice);
        registrar.renew{value: price}("doctor", TERM);
        assertEq(registry.record(tokenId).expiry, graceEnd + 365 days);

        // One second past grace: renewal is closed, and only registration can bring the name back.
        vm.warp(graceEnd + 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistrar.NameExpired.selector, shopId));
        registrar.renew{value: price}("shop", TERM);

        _register("shop", bob, TERM);
        assertEq(nft.ownerOf(shopId), bob, "registration is the only way back after grace");
    }

    /// @dev The token rail has the same race outcome: a losing registration pulls no tokens.
    function testATokenRailRacePullsNoTokensFromTheLoser() public {
        _registerWithToken("doctor", alice, TERM);

        uint256 price = usdOracle.priceOf("doctor", TERM);
        _approveToken(bob, price);
        uint256 before = usdc.balanceOf(bob);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.NameUnavailable.selector, "doctor"));
        registrar.registerWithToken("doctor", bob, address(resolver), TERM, price);

        assertEq(usdc.balanceOf(bob), before, "the losing buyer keeps every token");
        assertEq(tokenTreasury.balanceOf(address(usdc)), price, "only the winner's fee is credited");
    }
}
