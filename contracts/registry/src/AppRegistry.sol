// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

/// @title AppRegistry — RTBNXH Application Registry (v1)
/// @notice Binds ORDIHOOD app inscriptions (RTBNXH Inscription Protocol v1)
///         to structured on-chain metadata: creator attribution, a content
///         hash, an app type, and an append-only version history.
///
/// WHAT THIS RECORD IS — AND IS NOT
/// An app on RTBNXH is an inscription: its payload lives in the calldata of
/// its creating transaction and is executed by clients (browsers, players),
/// never by this contract. A registry record is an INDEX + INTEGRITY ANCHOR
/// for that inscription — a queryable, event-sourced claim that "address X
/// registered inscription Y with content hash Z as version A.B.C". It is
/// NOT on-chain execution of the app, and registration alone does not prove
/// the claim is true (see CLAIM vs VERIFICATION).
///
/// CLAIM vs VERIFICATION
/// This contract cannot read indexer state, so it cannot know who actually
/// created an inscription or what its payload hashes to. Registration
/// therefore records a CLAIM: `registeredBy` (the registrant), the
/// inscription ID, and the asserted content hash. VERIFICATION is computed
/// off-chain (reference implementation: developers/sdk/registry.js,
/// `verifyApp`) by comparing, against the authoritative sources:
///   (a) the inscription's creator (tx.from of the creating transaction,
///       protocol §3.3) == the registrant,
///   (b) SHA-256 over the inscription's decoded payload (protocol §3.2)
///       == the registered content hash,
///   (c) the registry record itself (this contract's state/events).
/// There is deliberately NO `verified` flag in v1: a flag the registrant
/// could set would be meaningless, and a flag only an indexer could set
/// would require trusting an oracle. A future version may add a verifier
/// role that anchors off-chain verdicts on-chain; v1 leaves verification
/// to the reader, where the evidence lives.
///
/// AUTHORSHIP vs RECORD CUSTODY
/// Two roles are kept distinct:
///   - `registeredBy` — the original registrant; permanent creator
///     attribution. ONLY the original registrant may publish new versions
///     (updateApp): authorship does not transfer.
///   - `recordOwner` — current owner of the registry record; starts as the
///     registrant and may be transferred (transferAppRecord). Transferring
///     the record does NOT transfer the inscription itself — inscription
///     ownership follows protocol transfers (§4) and is tracked by
///     indexers. The two can diverge; tooling (SDK verifyApp) warns when
///     they do.
///
/// VERSION REPRESENTATION
/// Versions are stored as three uint256 components (major, minor, patch),
/// NOT as a single string. Rationale: semantic-version ordering and
/// validation are computable on-chain and by indexers with integers,
/// whereas a free-form string cannot be ordered or validated (anyone
/// could store "banana") and forces every consumer to parse it. The SDK
/// formats the triple as "major.minor.patch" for display.
contract AppRegistry {
    struct VersionRecord {
        bytes32 contentHash;
        uint256 versionMajor;
        uint256 versionMinor;
        uint256 versionPatch;
        uint256 recordedAt; // block.timestamp when this version was recorded
        address recordedBy; // always the original registrant (see updateApp)
    }

    struct AppRecord {
        address registeredBy; // original registrant — never changes
        address recordOwner; // current registry-record owner — transferable
        uint256 registeredAt; // block.timestamp of registration
        string name;
        string appType;
        bool exists;
    }

    mapping(bytes32 => AppRecord) private _apps;
    mapping(bytes32 => VersionRecord[]) private _versions;
    // Creator attribution index: apps ORIGINALLY registered by an address.
    // Append-only; a record transfer does not rewrite attribution.
    mapping(address => bytes32[]) private _appsByCreator;

    event AppRegistered(
        bytes32 indexed inscriptionId,
        address indexed registeredBy,
        bytes32 contentHash,
        string name,
        string appType,
        uint256 versionMajor,
        uint256 versionMinor,
        uint256 versionPatch
    );
    event AppUpdated(
        bytes32 indexed inscriptionId,
        address indexed updatedBy,
        uint256 indexed versionIndex,
        bytes32 contentHash,
        uint256 versionMajor,
        uint256 versionMinor,
        uint256 versionPatch
    );
    event AppRecordTransferred(
        bytes32 indexed inscriptionId,
        address indexed from,
        address indexed to
    );

    error AlreadyRegistered(bytes32 inscriptionId);
    error NotRegistered(bytes32 inscriptionId);
    error NotRegistrant(bytes32 inscriptionId, address caller);
    error NotRecordOwner(bytes32 inscriptionId, address caller);
    error ZeroInscriptionId();
    error ZeroContentHash();
    error EmptyName();
    error ZeroAddress();

    /// @notice Register an app inscription with its metadata CLAIM.
    /// @param inscriptionId The inscription's ID = hash of its creating
    ///        transaction (protocol §3.3).
    /// @param contentHash Asserted SHA-256 over the inscription's decoded
    ///        payload (protocol §3.2). Verified off-chain, not here.
    function registerApp(
        bytes32 inscriptionId,
        bytes32 contentHash,
        string calldata name,
        string calldata appType,
        uint256 versionMajor,
        uint256 versionMinor,
        uint256 versionPatch
    ) external {
        if (inscriptionId == bytes32(0)) revert ZeroInscriptionId();
        if (contentHash == bytes32(0)) revert ZeroContentHash();
        if (bytes(name).length == 0) revert EmptyName();
        if (_apps[inscriptionId].exists) revert AlreadyRegistered(inscriptionId);

        AppRecord storage app = _apps[inscriptionId];
        app.registeredBy = msg.sender;
        app.recordOwner = msg.sender;
        app.registeredAt = block.timestamp;
        app.name = name;
        app.appType = appType;
        app.exists = true;

        _versions[inscriptionId].push(
            VersionRecord({
                contentHash: contentHash,
                versionMajor: versionMajor,
                versionMinor: versionMinor,
                versionPatch: versionPatch,
                recordedAt: block.timestamp,
                recordedBy: msg.sender
            })
        );
        _appsByCreator[msg.sender].push(inscriptionId);

        emit AppRegistered(
            inscriptionId,
            msg.sender,
            contentHash,
            name,
            appType,
            versionMajor,
            versionMinor,
            versionPatch
        );
    }

    /// @notice Append a new version record for a registered app. Only the
    ///         ORIGINAL REGISTRANT may publish versions — authorship does
    ///         not move with record custody. History is append-only: prior
    ///         versions are never modified or removed.
    function updateApp(
        bytes32 inscriptionId,
        bytes32 newContentHash,
        uint256 versionMajor,
        uint256 versionMinor,
        uint256 versionPatch
    ) external {
        AppRecord storage app = _apps[inscriptionId];
        if (!app.exists) revert NotRegistered(inscriptionId);
        if (msg.sender != app.registeredBy) {
            revert NotRegistrant(inscriptionId, msg.sender);
        }
        if (newContentHash == bytes32(0)) revert ZeroContentHash();

        _versions[inscriptionId].push(
            VersionRecord({
                contentHash: newContentHash,
                versionMajor: versionMajor,
                versionMinor: versionMinor,
                versionPatch: versionPatch,
                recordedAt: block.timestamp,
                recordedBy: msg.sender
            })
        );

        emit AppUpdated(
            inscriptionId,
            msg.sender,
            _versions[inscriptionId].length - 1,
            newContentHash,
            versionMajor,
            versionMinor,
            versionPatch
        );
    }

    /// @notice Transfer custody of the registry RECORD to a new owner.
    ///         Only the current record owner may transfer. This moves the
    ///         record only — NOT the inscription (whose ownership follows
    ///         protocol transfers, tracked by indexers) and NOT authorship
    ///         (`registeredBy` and update rights stay with the creator).
    function transferAppRecord(bytes32 inscriptionId, address newOwner) external {
        AppRecord storage app = _apps[inscriptionId];
        if (!app.exists) revert NotRegistered(inscriptionId);
        if (msg.sender != app.recordOwner) {
            revert NotRecordOwner(inscriptionId, msg.sender);
        }
        if (newOwner == address(0)) revert ZeroAddress();

        address from = app.recordOwner;
        app.recordOwner = newOwner;
        emit AppRecordTransferred(inscriptionId, from, newOwner);
    }

    /// @notice The registry record for an inscription. `exists == false`
    ///         (with zeroed fields) when nothing is registered.
    function getApp(bytes32 inscriptionId) external view returns (AppRecord memory) {
        return _apps[inscriptionId];
    }

    function isRegistered(bytes32 inscriptionId) external view returns (bool) {
        return _apps[inscriptionId].exists;
    }

    /// @notice Number of version records (registration is index 0).
    function versionCount(bytes32 inscriptionId) external view returns (uint256) {
        return _versions[inscriptionId].length;
    }

    /// @notice One version record by index (0 = as registered).
    function getVersion(bytes32 inscriptionId, uint256 index)
        external
        view
        returns (VersionRecord memory)
    {
        return _versions[inscriptionId][index];
    }

    /// @notice The most recent version record. Reverts if unregistered.
    function latestVersion(bytes32 inscriptionId)
        external
        view
        returns (VersionRecord memory)
    {
        if (!_apps[inscriptionId].exists) revert NotRegistered(inscriptionId);
        VersionRecord[] storage versions = _versions[inscriptionId];
        return versions[versions.length - 1];
    }

    /// @notice All inscription IDs ORIGINALLY registered by `creator`
    ///         (creator attribution; unaffected by record transfers).
    function appsByCreator(address creator) external view returns (bytes32[] memory) {
        return _appsByCreator[creator];
    }

    function appsByCreatorCount(address creator) external view returns (uint256) {
        return _appsByCreator[creator].length;
    }
}
