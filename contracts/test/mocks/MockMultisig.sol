// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Mock multisig
/// @notice A minimal N-of-M approver, used only in tests and in the local development chain to
///         prove that the protocol's owners accept a contract account and that a proposal needs
///         more than one signature.
/// @dev This is a test fixture, not a wallet. It has no signature verification, no replay
///      protection, no key rotation and no spending limits; a real deployment uses an audited
///      multisig such as Safe, whose address is all the protocol ever needs. The point here is
///      the *shape*: calls reach the protocol from a contract that only acts when enough of its
///      owners agreed, which is exactly how a Safe sits in front of a timelock.
contract MockMultisig {
    struct Transaction {
        address to;
        uint256 value;
        bytes data;
        uint256 approvals;
        bool executed;
        mapping(address owner => bool) approved;
    }

    address[] public owners;
    mapping(address account => bool) public isOwner;
    uint256 public threshold;

    Transaction[] private _transactions;

    error NotOwner(address caller);
    error InvalidThreshold(uint256 threshold, uint256 owners);
    error ZeroAddress();
    error DuplicateOwner(address owner);
    error UnknownTransaction(uint256 id);
    error AlreadyApproved(uint256 id, address owner);
    error NotEnoughApprovals(uint256 id, uint256 approvals, uint256 threshold);
    error AlreadyExecuted(uint256 id);
    error CallFailed(uint256 id, bytes reason);

    event Submitted(uint256 indexed id, address indexed proposer, address indexed to, uint256 value, bytes data);
    event Approved(uint256 indexed id, address indexed owner, uint256 approvals);
    event Executed(uint256 indexed id, address indexed to, uint256 value);

    constructor(address[] memory owners_, uint256 threshold_) {
        if (threshold_ == 0 || threshold_ > owners_.length) revert InvalidThreshold(threshold_, owners_.length);
        for (uint256 index = 0; index < owners_.length; index++) {
            address owner_ = owners_[index];
            if (owner_ == address(0)) revert ZeroAddress();
            if (isOwner[owner_]) revert DuplicateOwner(owner_);
            isOwner[owner_] = true;
            owners.push(owner_);
        }
        threshold = threshold_;
    }

    modifier onlyOwner() {
        if (!isOwner[msg.sender]) revert NotOwner(msg.sender);
        _;
    }

    /// @notice Propose a call. The proposer's approval counts, so a 1-of-1 can act in one step.
    function submit(address to, uint256 value, bytes calldata data) external onlyOwner returns (uint256 id) {
        id = _transactions.length;
        Transaction storage transaction = _transactions.push();
        transaction.to = to;
        transaction.value = value;
        transaction.data = data;
        transaction.approvals = 1;
        transaction.approved[msg.sender] = true;

        emit Submitted(id, msg.sender, to, value, data);
        emit Approved(id, msg.sender, 1);
    }

    /// @notice Add an approval to a pending proposal.
    function approve(uint256 id) external onlyOwner {
        if (id >= _transactions.length) revert UnknownTransaction(id);
        Transaction storage transaction = _transactions[id];
        if (transaction.executed) revert AlreadyExecuted(id);
        if (transaction.approved[msg.sender]) revert AlreadyApproved(id, msg.sender);

        transaction.approved[msg.sender] = true;
        transaction.approvals += 1;

        emit Approved(id, msg.sender, transaction.approvals);
    }

    /// @notice Execute once the threshold is met.
    function execute(uint256 id) external onlyOwner {
        if (id >= _transactions.length) revert UnknownTransaction(id);
        Transaction storage transaction = _transactions[id];
        if (transaction.executed) revert AlreadyExecuted(id);
        if (transaction.approvals < threshold) {
            revert NotEnoughApprovals(id, transaction.approvals, threshold);
        }

        transaction.executed = true;
        (bool ok, bytes memory reason) = transaction.to.call{value: transaction.value}(transaction.data);
        if (!ok) revert CallFailed(id, reason);

        emit Executed(id, transaction.to, transaction.value);
    }

    function transactionCount() external view returns (uint256) {
        return _transactions.length;
    }

    function transactionAt(uint256 id)
        external
        view
        returns (address to, uint256 value, bytes memory data, uint256 approvals, bool executed)
    {
        Transaction storage transaction = _transactions[id];
        return (transaction.to, transaction.value, transaction.data, transaction.approvals, transaction.executed);
    }

    function hasApproved(uint256 id, address owner_) external view returns (bool) {
        return _transactions[id].approved[owner_];
    }

    receive() external payable {}
}
