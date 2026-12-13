// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Refuses a deployment on any chain other than the expected testnet.
///
/// @dev The deployment scripts read their target from `ARABIX_EXPECTED_CHAIN_ID`, which defaults
///      to Base Sepolia (84532). Base mainnet and Ethereum mainnet are refused even when the
///      environment asks for them, so a mis-set RPC or a copied `.env` cannot turn a testnet run
///      into a mainnet one. The check is on `block.chainid`, which is the chain the node the
///      script talks to actually reports, not a value the operator typed.
library ChainGuard {
    uint256 internal constant BASE_SEPOLIA = 84532;
    uint256 internal constant BASE_MAINNET = 8453;
    uint256 internal constant ETHEREUM_MAINNET = 1;

    error ProductionChain(uint256 chainId);
    error WrongChain(uint256 expected, uint256 actual);

    /// @param expected the chain id the operator declared, Base Sepolia unless overridden
    /// @param actual `block.chainid` of the node the script is connected to
    function requireChain(uint256 expected, uint256 actual) internal pure {
        if (actual == BASE_MAINNET || actual == ETHEREUM_MAINNET) revert ProductionChain(actual);
        if (actual != expected) revert WrongChain(expected, actual);
    }
}
