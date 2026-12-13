/**
 * ABIs for the contracts the admin panel reads: the role record, the timelock and the multisig
 * that proposes to it.
 *
 * These are transcriptions of `contracts/src/ArabixRoles.sol`, OpenZeppelin's
 * `TimelockController` (5.x) and the test-fixture multisig used by the local chain. The multisig
 * entry points are read behind a fallback, because a real deployment points at a Safe, whose
 * getters are `getOwners()` and `getThreshold()`; the fixture exposes `owners(uint256)` and
 * `threshold()`. A panel that only understood one of them would misreport the other as "no
 * governance", which is exactly the kind of quiet wrong answer this panel exists to avoid.
 */

import { parseAbi, parseAbiItem } from "viem";

/** ArabixRoles: who holds the two delegated roles, and who changed that. */
export const rolesAbi = parseAbi([
  "function isOperator(address account) view returns (bool)",
  "function isTreasurer(address account) view returns (bool)",
  "function rolesOf(address account) view returns (bool operator_, bool treasurer_)",
  "function operators() view returns (address[])",
  "function treasurers() view returns (address[])",
  "function operatorCount() view returns (uint256)",
  "function treasurerCount() view returns (uint256)",
  "function MAX_ROLE_HOLDERS() view returns (uint256)",
  "function owner() view returns (address)",
  "event OperatorGranted(address indexed account, address indexed grantedBy)",
  "event OperatorRevoked(address indexed account, address indexed revokedBy)",
  "event TreasurerGranted(address indexed account, address indexed grantedBy)",
  "event TreasurerRevoked(address indexed account, address indexed revokedBy)",
]);

/** TimelockController: the delay, the schedule and the record of what was executed. */
export const timelockAbi = parseAbi([
  "function getMinDelay() view returns (uint256)",
  "function getTimestamp(bytes32 id) view returns (uint256)",
  "function isOperation(bytes32 id) view returns (bool)",
  "function isOperationPending(bytes32 id) view returns (bool)",
  "function isOperationReady(bytes32 id) view returns (bool)",
  "function isOperationDone(bytes32 id) view returns (bool)",
  "function hasRole(bytes32 role, address account) view returns (bool)",
  "function PROPOSER_ROLE() view returns (bytes32)",
  "event CallScheduled(bytes32 indexed id, uint256 indexed index, address target, uint256 value, bytes data, bytes32 predecessor, uint256 delay)",
  "event CallExecuted(bytes32 indexed id, uint256 indexed index, address target, uint256 value, bytes data)",
  "event Cancelled(bytes32 indexed id)",
  "event MinDelayChange(uint256 oldDuration, uint256 newDuration)",
]);

/** The multisig that proposes to the timelock. Read-only; the panel never signs for it. */
export const multisigAbi = parseAbi([
  "function threshold() view returns (uint256)",
  "function getThreshold() view returns (uint256)",
  "function isOwner(address account) view returns (bool)",
  "function owners(uint256 index) view returns (address)",
  "function getOwners() view returns (address[])",
]);

export const timelockCallScheduled = parseAbiItem(
  "event CallScheduled(bytes32 indexed id, uint256 indexed index, address target, uint256 value, bytes data, bytes32 predecessor, uint256 delay)",
);
export const timelockCallExecuted = parseAbiItem(
  "event CallExecuted(bytes32 indexed id, uint256 indexed index, address target, uint256 value, bytes data)",
);
export const timelockCancelled = parseAbiItem("event Cancelled(bytes32 indexed id)");

/** Treasury movement events, used only to count activity in the event monitor. */
export const treasuryDeposited = parseAbiItem("event Deposited(address indexed from, uint256 amount)");
export const tokenTreasuryDeposited = parseAbiItem(
  "event TokenDeposited(address indexed token, address indexed from, uint256 amount)",
);
