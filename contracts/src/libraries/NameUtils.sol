// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Name normalization and hashing
/// @notice Canonicalizes a .arabix label before it is hashed into a tokenId.
/// @dev Scope of the skeleton: ASCII only (a-z, 0-9, internal hyphen).
///      Arabic-script and other IDN labels are deliberately NOT accepted yet. They need
///      UTS-46 mapping plus a mixed-script and confusable policy (see docs/threat-model.md);
///      shipping them without that policy would create homograph impersonation risk.
library NameUtils {
    uint256 internal constant MIN_LABEL_LENGTH = 3;
    uint256 internal constant MAX_LABEL_LENGTH = 63;

    error EmptyLabel();
    error InvalidLabelLength(uint256 length);
    error InvalidLabelCharacter(uint8 char);
    error HyphenAtEdge();

    /// @notice Lowercases and validates a label.
    /// @return normalized The canonical label.
    /// @return labelhash keccak256 of the canonical label; this is the ERC-721 tokenId.
    function normalize(string memory label) internal pure returns (string memory normalized, bytes32 labelhash) {
        bytes memory input = bytes(label);
        uint256 length = input.length;
        if (length == 0) revert EmptyLabel();
        if (length < MIN_LABEL_LENGTH || length > MAX_LABEL_LENGTH) revert InvalidLabelLength(length);

        bytes memory output = new bytes(length);
        for (uint256 i = 0; i < length; i++) {
            uint8 c = uint8(input[i]);
            if (c >= 0x41 && c <= 0x5A) {
                c = c + 0x20; // A-Z -> a-z
            }
            bool isLowerAlpha = c >= 0x61 && c <= 0x7A;
            bool isDigit = c >= 0x30 && c <= 0x39;
            bool isHyphen = c == 0x2D;
            if (!isLowerAlpha && !isDigit && !isHyphen) revert InvalidLabelCharacter(c);
            output[i] = bytes1(c);
        }

        if (output[0] == 0x2D || output[length - 1] == 0x2D) revert HyphenAtEdge();

        normalized = string(output);
        labelhash = keccak256(output);
    }
}
