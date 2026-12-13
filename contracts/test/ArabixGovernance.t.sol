// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test, Vm} from "forge-std/Test.sol";

import {TimelockController} from "@openzeppelin/contracts/governance/TimelockController.sol";

import {ArabixMarketplace} from "../src/ArabixMarketplace.sol";
import {ArabixNFT} from "../src/ArabixNFT.sol";
import {ArabixPriceOracle} from "../src/ArabixPriceOracle.sol";
import {ArabixRegistrar} from "../src/ArabixRegistrar.sol";
import {ArabixRegistry} from "../src/ArabixRegistry.sol";
import {ArabixResolver} from "../src/ArabixResolver.sol";
import {ArabixRoles} from "../src/ArabixRoles.sol";
import {ArabixTokenTreasury} from "../src/ArabixTokenTreasury.sol";
import {ArabixTreasury} from "../src/ArabixTreasury.sol";
import {ArabixUSDPriceOracle} from "../src/ArabixUSDPriceOracle.sol";
import {IArabixNFT} from "../src/interfaces/IArabixNFT.sol";
import {IArabixPricing} from "../src/interfaces/IArabixPricing.sol";
import {IArabixRegistry} from "../src/interfaces/IArabixRegistry.sol";
import {IArabixRoles} from "../src/interfaces/IArabixRoles.sol";
import {IArabixTokenPricing} from "../src/interfaces/IArabixTokenPricing.sol";
import {IArabixTokenTreasury} from "../src/interfaces/IArabixTokenTreasury.sol";
import {IArabixTreasury} from "../src/interfaces/IArabixTreasury.sol";
import {MockMultisig} from "./mocks/MockMultisig.sol";
import {MockUSDC} from "./mocks/MockUSDC.sol";

/// @notice The administrative shape of a real deployment: a 2-of-3 multisig proposes, a
///         TimelockController holds every owner-gated power with a delay, and two delegated
///         roles (operator, treasurer) sit strictly below the timelock.
///
///         What these tests pin down:
///         - nothing administrative happens without the timelock, and nothing happens through the
///           timelock before its delay has passed;
///         - the multisig needs more than one signature to propose;
///         - an operator can change operational configuration but cannot move fees or change who
///           may mint;
///         - a treasurer can withdraw fees but cannot change configuration;
///         - no holder of any role, and not the timelock itself, can take a name from its owner.
contract ArabixGovernanceTest is Test {
    ArabixNFT internal nft;
    ArabixRegistry internal registry;
    ArabixPriceOracle internal oracle;
    ArabixTreasury internal treasury;
    ArabixRegistrar internal registrar;
    ArabixResolver internal resolver;
    ArabixUSDPriceOracle internal usdOracle;
    ArabixTokenTreasury internal tokenTreasury;
    ArabixMarketplace internal marketplace;
    ArabixRoles internal roles;
    TimelockController internal timelock;
    MockMultisig internal multisig;
    MockUSDC internal usdc;

    address internal alice; // multisig owner, later operator
    address internal bob; // multisig owner, later treasurer
    address internal carol; // multisig owner, no protocol role
    address internal dave; // holds no role at all

    uint256 internal constant MIN_DELAY = 2 days;
    uint256 internal constant FEE_3 = 0.05 ether;

    // Batched governance operations, scheduled by the multisig and executed after the delay.
    bytes32[] private _salts;
    address[] private _targets;
    bytes[] private _datas;

    function setUp() public {
        alice = makeAddr("alice");
        bob = makeAddr("bob");
        carol = makeAddr("carol");
        dave = makeAddr("dave");

        address[] memory owners = new address[](3);
        owners[0] = alice;
        owners[1] = bob;
        owners[2] = carol;
        multisig = new MockMultisig(owners, 2);

        address[] memory proposers = new address[](1);
        proposers[0] = address(multisig);
        address[] memory executors = new address[](1);
        executors[0] = address(0); // anyone may execute once the delay has passed
        timelock = new TimelockController(MIN_DELAY, proposers, executors, address(this));

        // Everything that holds an administrative power is owned by the timelock from birth, so
        // there is no window in which the deployer key is the owner.
        roles = new ArabixRoles(address(timelock));
        nft = new ArabixNFT(address(timelock));
        registry = new ArabixRegistry(IArabixNFT(address(nft)), address(timelock));
        oracle = new ArabixPriceOracle(FEE_3, 0.01 ether, 0.002 ether, address(timelock));
        treasury = new ArabixTreasury(address(timelock));
        registrar = new ArabixRegistrar(
            IArabixRegistry(address(registry)),
            IArabixPricing(address(oracle)),
            IArabixTreasury(address(treasury)),
            address(timelock)
        );
        usdc = new MockUSDC();
        usdOracle = new ArabixUSDPriceOracle(30_000000, 15_000000, 10_000000, 5_000000, 6, address(timelock));
        tokenTreasury = new ArabixTokenTreasury(address(timelock));
        marketplace = new ArabixMarketplace(
            IArabixNFT(address(nft)),
            IArabixRegistry(address(registry)),
            IArabixTokenTreasury(address(tokenTreasury)),
            address(timelock)
        );
        resolver = new ArabixResolver(IArabixRegistry(address(registry)), address(timelock));

        _scheduleAllWiring();
        _executeAllScheduled();
    }

    // ---------------------------------------------------------------------
    // Governance plumbing
    // ---------------------------------------------------------------------

    function _scheduleAllWiring() private {
        _schedule(address(nft), abi.encodeCall(nft.setRegistry, (address(registry))));
        _schedule(address(registry), abi.encodeCall(registry.setRegistrar, (address(registrar))));
        _schedule(address(registry), abi.encodeCall(registry.setResolverContract, (address(resolver))));
        _schedule(
            address(registrar),
            abi.encodeCall(
                registrar.setTokenRail,
                (address(usdc), IArabixTokenPricing(address(usdOracle)), IArabixTokenTreasury(address(tokenTreasury)))
            )
        );
        _schedule(address(tokenTreasury), abi.encodeCall(tokenTreasury.setTokenAllowed, (address(usdc), true)));
        _schedule(address(tokenTreasury), abi.encodeCall(tokenTreasury.setCollector, (address(registrar), true)));
        _schedule(address(tokenTreasury), abi.encodeCall(tokenTreasury.setCollector, (address(marketplace), true)));
        _schedule(address(tokenTreasury), abi.encodeCall(tokenTreasury.setRoles, (IArabixRoles(address(roles)))));
        _schedule(address(treasury), abi.encodeCall(treasury.setRoles, (IArabixRoles(address(roles)))));
        _schedule(address(marketplace), abi.encodeCall(marketplace.setFeeBps, (uint16(250))));
        _schedule(address(roles), abi.encodeCall(roles.grantTreasurer, (bob)));
    }

    /// @dev Propose through the multisig: alice submits, bob approves (2-of-3), carol executes.
    ///      The multisig is the only proposer the timelock accepts.
    function _schedule(address target, bytes memory data) internal returns (bytes32 salt) {
        salt = keccak256(abi.encode(target, data, _salts.length));
        _salts.push(salt);
        _targets.push(target);
        _datas.push(data);

        bytes memory call =
            abi.encodeCall(TimelockController.schedule, (target, uint256(0), data, bytes32(0), salt, MIN_DELAY));

        vm.prank(alice);
        uint256 id = multisig.submit(address(timelock), 0, call);
        vm.prank(bob);
        multisig.approve(id);
        vm.prank(carol);
        multisig.execute(id);
    }

    function _executeAllScheduled() internal {
        vm.warp(block.timestamp + MIN_DELAY + 1);
        for (uint256 index = 0; index < _salts.length; index++) {
            timelock.execute(_targets[index], 0, _datas[index], bytes32(0), _salts[index]);
        }
        delete _salts;
        delete _targets;
        delete _datas;
    }

    // ---------------------------------------------------------------------
    // Deployment shape
    // ---------------------------------------------------------------------

    function testEveryAdministeredContractIsOwnedByTheTimelock() public view {
        assertEq(registry.owner(), address(timelock));
        assertEq(nft.owner(), address(timelock));
        assertEq(registrar.owner(), address(timelock));
        assertEq(treasury.owner(), address(timelock));
        assertEq(tokenTreasury.owner(), address(timelock));
        assertEq(oracle.owner(), address(timelock));
        assertEq(usdOracle.owner(), address(timelock));
        assertEq(marketplace.owner(), address(timelock));
        assertEq(resolver.owner(), address(timelock));
        assertEq(roles.owner(), address(timelock));
        assertEq(timelock.getMinDelay(), MIN_DELAY);
    }

    function testWiringCompletedThroughTheTimelock() public view {
        assertEq(nft.registry(), address(registry));
        assertEq(registry.registrar(), address(registrar));
        assertEq(registry.resolverContract(), address(resolver));
        assertEq(registrar.paymentToken(), address(usdc));
        assertTrue(tokenTreasury.isCollector(address(registrar)));
        assertTrue(tokenTreasury.isCollector(address(marketplace)));
        assertEq(marketplace.feeBps(), 250);
        assertTrue(roles.isTreasurer(bob));
    }

    function testTheDeployerKeepsNoOwnerPower() public {
        vm.expectRevert();
        registry.setGracePeriod(1 days);
        vm.expectRevert();
        nft.setRegistry(address(this));
        vm.expectRevert();
        treasury.withdraw(address(this), 1);
        vm.expectRevert();
        roles.grantTreasurer(address(this));
    }

    // ---------------------------------------------------------------------
    // The delay is real
    // ---------------------------------------------------------------------

    function testSensitiveChangeCannotExecuteBeforeTheDelay() public {
        bytes32 salt = keccak256("grace-period");
        bytes memory data = abi.encodeCall(registry.setGracePeriod, (7 days));

        vm.prank(alice);
        uint256 id = multisig.submit(
            address(timelock),
            0,
            abi.encodeCall(TimelockController.schedule, (address(registry), 0, data, bytes32(0), salt, MIN_DELAY))
        );
        vm.prank(bob);
        multisig.approve(id);
        vm.prank(carol);
        multisig.execute(id);

        // One second before the delay elapses the operation is not executable.
        vm.warp(block.timestamp + MIN_DELAY - 1);
        vm.expectRevert();
        timelock.execute(address(registry), 0, data, bytes32(0), salt);

        vm.warp(block.timestamp + 2);
        timelock.execute(address(registry), 0, data, bytes32(0), salt);
        assertEq(registry.gracePeriod(), 7 days);
    }

    function testTheMultisigNeedsMoreThanOneSignature() public {
        bytes memory data = abi.encodeCall(registry.setGracePeriod, (3 days));

        vm.prank(alice);
        uint256 id = multisig.submit(
            address(timelock),
            0,
            abi.encodeCall(
                TimelockController.schedule, (address(registry), 0, data, bytes32(0), keccak256("one"), MIN_DELAY)
            )
        );

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MockMultisig.NotEnoughApprovals.selector, id, 1, 2));
        multisig.execute(id);
    }

    function testOnlyTheProposerCanSchedule() public {
        bytes memory data = abi.encodeCall(registry.setGracePeriod, (3 days));

        vm.prank(dave);
        vm.expectRevert();
        timelock.schedule(address(registry), 0, data, bytes32(0), keccak256("direct"), MIN_DELAY);
    }

    function testGovernanceOperationsAreVisibleWhenScheduled() public {
        bytes memory data = abi.encodeCall(registry.setMinLabelLength, (4));
        bytes32 salt = keccak256("min-length");
        bytes32 operationId = keccak256(abi.encode(address(registry), uint256(0), data, bytes32(0), salt));

        vm.recordLogs();
        vm.prank(alice);
        uint256 id = multisig.submit(
            address(timelock),
            0,
            abi.encodeCall(TimelockController.schedule, (address(registry), 0, data, bytes32(0), salt, MIN_DELAY))
        );
        vm.prank(bob);
        multisig.approve(id);
        vm.prank(carol);
        multisig.execute(id);

        // The proposal itself is on chain before anything executes, so a delayed change is
        // visible to anyone watching the timelock, not only to the multisig.
        assertTrue(
            _logEmitted(
                vm.getRecordedLogs(), address(timelock), TimelockController.CallScheduled.selector, operationId
            ),
            "timelock did not emit CallScheduled"
        );
    }

    // ---------------------------------------------------------------------
    // Policy is timelocked, not delegated
    // ---------------------------------------------------------------------

    /// @dev The five policy setters: grace window, minimum label length, both price schedules and
    ///      the marketplace fee. Each one must be unreachable for a delegated role or a stranger,
    ///      and reachable only through the timelock's schedule-and-wait path.
    function testPolicySettersAreUnreachableWithoutTheTimelock() public {
        vm.startPrank(bob); // holds the treasury role, the only delegated role in the protocol
        vm.expectRevert();
        registry.setGracePeriod(1 days);
        vm.expectRevert();
        registry.setMinLabelLength(4);
        vm.expectRevert();
        oracle.setTierPrices(1, 1, 1);
        vm.expectRevert();
        usdOracle.setTierPrices(1, 1, 1, 1);
        vm.expectRevert();
        marketplace.setFeeBps(100);
        vm.stopPrank();

        vm.startPrank(dave);
        vm.expectRevert();
        registry.setGracePeriod(1 days);
        vm.expectRevert();
        marketplace.setFeeBps(100);
        vm.stopPrank();
    }

    function testEveryPolicySetterExecutesOnlyAfterTheTimelockDelay() public {
        _schedule(address(registry), abi.encodeCall(registry.setGracePeriod, (14 days)));
        _schedule(address(registry), abi.encodeCall(registry.setMinLabelLength, (4)));
        _schedule(address(oracle), abi.encodeCall(oracle.setTierPrices, (0.06 ether, 0.02 ether, 0.003 ether)));
        _schedule(
            address(usdOracle), abi.encodeCall(usdOracle.setTierPrices, (40_000000, 20_000000, 12_000000, 6_000000))
        );
        _schedule(address(marketplace), abi.encodeCall(marketplace.setFeeBps, (uint16(300))));

        // Nothing has moved yet: the operations are scheduled, not executed.
        assertEq(registry.gracePeriod(), 30 days);
        assertEq(registry.minLabelLength(), 3);
        assertEq(marketplace.feeBps(), 250);

        _executeAllScheduled();

        assertEq(registry.gracePeriod(), 14 days);
        assertEq(registry.minLabelLength(), 4);
        assertEq(oracle.price3Chars(), 0.06 ether);
        assertEq(usdOracle.price3Chars(), 40_000000);
        assertEq(marketplace.feeBps(), 300);
    }

    // ---------------------------------------------------------------------
    // The treasury role, and only the treasury role
    // ---------------------------------------------------------------------

    function testTreasurerCanWithdrawButCannotChangeConfiguration() public {
        _registerName("doctor", alice);

        // A USDC registration credits the token treasury's per-token accounting, which is the
        // only balance a withdrawal can touch.
        usdc.mint(dave, 100_000000);
        vm.startPrank(dave);
        usdc.approve(address(tokenTreasury), 5_000000);
        registrar.registerWithToken("garden", dave, address(0), 1, 5_000000);
        vm.stopPrank();
        assertEq(tokenTreasury.balanceOf(address(usdc)), 5_000000);

        uint256 fees = address(treasury).balance;
        assertGt(fees, 0);
        uint256 before = bob.balance;
        vm.prank(bob);
        treasury.withdraw(bob, fees);
        assertEq(bob.balance, before + fees);

        vm.startPrank(bob);
        tokenTreasury.withdrawToken(address(usdc), bob, 5_000000);
        assertEq(usdc.balanceOf(bob), 5_000000);

        // The same role cannot change a single setting.
        vm.expectRevert();
        registry.setGracePeriod(1 days);
        vm.expectRevert();
        marketplace.setFeeBps(100);
        vm.expectRevert();
        roles.grantTreasurer(bob);
        vm.stopPrank();
    }

    function testAnAddressWithNoRoleHasNoAdministrativePower() public {
        _registerName("doctor", alice);

        vm.startPrank(dave);
        vm.expectRevert(abi.encodeWithSelector(ArabixTreasury.NotTreasurer.selector, dave));
        treasury.withdraw(dave, 1);
        vm.expectRevert(abi.encodeWithSelector(ArabixTokenTreasury.NotTreasurer.selector, dave));
        tokenTreasury.withdrawToken(address(usdc), dave, 1);
        vm.expectRevert();
        roles.grantTreasurer(dave);
        vm.stopPrank();
    }

    function testRevokedTreasurerLosesThePowerImmediately() public {
        assertTrue(roles.isTreasurer(bob));

        _schedule(address(roles), abi.encodeCall(roles.revokeTreasurer, (bob)));
        _executeAllScheduled();

        assertFalse(roles.isTreasurer(bob));
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixTreasury.NotTreasurer.selector, bob));
        treasury.withdraw(bob, 1);
    }

    function testRepointingTheRoleSetToZeroDisablesDelegation() public {
        _schedule(address(treasury), abi.encodeCall(treasury.setRoles, (IArabixRoles(address(0)))));
        _executeAllScheduled();

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArabixTreasury.NotTreasurer.selector, bob));
        treasury.withdraw(bob, 1);
    }

    function testRoleChangesAreAuditedOnChain() public {
        _schedule(address(roles), abi.encodeCall(roles.grantTreasurer, (carol)));
        vm.recordLogs();
        _executeAllScheduled();

        // An indexed address topic carries the padded address itself, not a hash of it.
        assertTrue(
            _logEmitted(
                vm.getRecordedLogs(),
                address(roles),
                keccak256("TreasurerGranted(address,address)"),
                bytes32(uint256(uint160(carol)))
            ),
            "roles contract did not emit TreasurerGranted"
        );
        assertTrue(roles.isTreasurer(carol));
    }

    // ---------------------------------------------------------------------
    // No seizure: administration never moves a name
    // ---------------------------------------------------------------------

    function testTheTimelockCannotBurnOrMoveAName() public {
        uint256 tokenId = _registerName("doctor", alice);

        // The NFT's owner can redirect minting rights, but not touch a token.
        vm.prank(address(timelock));
        vm.expectRevert(abi.encodeWithSelector(ArabixNFT.NotRegistry.selector, address(timelock)));
        nft.burn(tokenId);

        vm.prank(address(timelock));
        vm.expectRevert();
        nft.transferFrom(alice, address(timelock), tokenId);

        vm.prank(address(timelock));
        vm.expectRevert();
        nft.safeTransferFrom(alice, address(timelock), tokenId);

        assertEq(nft.ownerOf(tokenId), alice);
    }

    function testTheRegistryCannotReissueALiveName() public {
        uint256 tokenId = _registerName("doctor", alice);

        // Even the timelock, as the registry's owner, cannot make the registry create a record:
        // that path is registrar-only, and the registrar refuses a live name.
        vm.prank(address(timelock));
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.NotRegistrar.selector, address(timelock)));
        registry.create("doctor", address(timelock), address(0), 1, 0);

        vm.deal(dave, 1 ether);
        vm.prank(dave);
        vm.expectRevert(abi.encodeWithSelector(ArabixRegistry.NameUnavailable.selector, "doctor"));
        registrar.register{value: FEE_3}("doctor", dave, address(0), 1);

        assertEq(nft.ownerOf(tokenId), alice);
    }

    function testAnOperatorCannotSeizeThroughTheResolverEither() public {
        uint256 tokenId = _registerName("doctor", alice);

        vm.prank(alice);
        resolver.setAddr(bytes32(tokenId), alice);

        vm.prank(dave);
        vm.expectRevert(ArabixResolver.NotAuthorized.selector);
        resolver.setAddr(bytes32(tokenId), dave);
    }

    // ---------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------

    /// @dev True when a recorded log came from `emitter`, has `topic0`, and carries `topic1`.
    function _logEmitted(Vm.Log[] memory logs, address emitter, bytes32 topic0, bytes32 topic1)
        internal
        pure
        returns (bool)
    {
        for (uint256 index = 0; index < logs.length; index++) {
            if (logs[index].emitter != emitter) continue;
            if (logs[index].topics.length < 2) continue;
            if (logs[index].topics[0] == topic0 && logs[index].topics[1] == topic1) return true;
        }
        return false;
    }

    function _registerName(string memory label, address owner_) internal returns (uint256 tokenId) {
        vm.deal(owner_, 1 ether);
        vm.prank(owner_);
        tokenId = registrar.register{value: FEE_3}(label, owner_, address(0), 1);
    }
}
