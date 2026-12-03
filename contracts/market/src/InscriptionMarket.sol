// SPDX-License-Identifier: AGPL-3.0-only
pragma solidity ^0.8.28;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title InscriptionMarket — escrow marketplace for RTBNXH calldata inscriptions
/// @notice Implements the marketplace settlement rules of the RTBNXH Inscription
///         Protocol Specification v1, §4.3 (contract transfers) and §8 (royalties).
///
/// TRUST MODEL — read this before using the contract:
///
/// * Inscriptions are NOT tokens. There is no inscription contract and no
///   on-chain registry: ownership is derived state that indexers compute by
///   replaying plain transactions (spec §1, §4). This contract therefore
///   cannot "hold an NFT" the way an ERC-721 escrow does. Custody here means:
///   (1) the seller sends a §4.2 transfer transaction — calldata exactly the
///   32-byte inscription ID, addressed to this contract — which makes this
///   contract the inscription's owner in indexer state, and this contract's
///   fallback records who deposited it; and (2) every later movement out of
///   this contract is performed by emitting the §4.3 event
///   `rtbnxh_protocol_Transfer(recipient, inscriptionId)`, which conforming
///   indexers honor because the emitting contract is the current owner.
///   If you do not run (or trust) a conforming indexer, this contract's
///   custody story does not exist. That is a property of the protocol, not
///   a bug in this contract.
///
/// * Royalty enforcement exists ONLY inside this escrow (spec §8.3).
///   A peer-to-peer §4.2 transfer moves an inscription for zero on-chain
///   consideration and cannot be forced to pay anything. Sales settled here
///   pay the declared collection royalty; sales settled anywhere else may
///   not. No stronger claim is made.
///
/// * The royalty terms applied to a sale are the ones the SELLER declares at
///   listing time (collection ID, royalty bps, royalty recipient). This
///   contract caps the rate at the protocol maximum (2500 bps, spec §6.1)
///   but CANNOT verify the declaration against the collection key
///   inscription on-chain — that data lives in indexer state. Indexers and
///   front-ends can and should flag listings whose declared royalty does
///   not match the collection's declaration (spec §8.2).
///
/// * All payouts use the pull-payment pattern: a sale credits balances in
///   `pendingWithdrawals`; sellers, royalty recipients and the treasury
///   withdraw explicitly. `buy` itself makes no external calls at all.
///
/// KNOWN PROTOCOL-LEVEL EDGE: deposit uses this contract's fallback, reached
/// when a transaction's calldata matches no function selector. An inscription
/// ID whose first 4 bytes happen to equal one of this contract's function
/// selectors would dispatch to that function instead of the fallback (and
/// revert on ABI decoding, so the transfer fails cleanly and nothing is
/// deposited). The probability for a given ID is ~2^-32 per function; such
/// an inscription cannot be escrowed here. Documented, not hidden.
contract InscriptionMarket is ReentrancyGuard {
    /// @dev The protocol transfer event, spec §4.3. Signature and indexed
    ///      parameters are normative: indexers match on exactly this.
    event rtbnxh_protocol_Transfer(address indexed recipient, bytes32 indexed inscriptionId);

    event InscriptionDeposited(bytes32 indexed inscriptionId, address indexed depositor);
    event InscriptionReclaimed(bytes32 indexed inscriptionId, address indexed depositor);
    event Listed(
        uint256 indexed listingId,
        bytes32 indexed inscriptionId,
        address indexed seller,
        uint256 price,
        bytes32 collectionId,
        uint16 royaltyBps,
        address royaltyRecipient
    );
    event Sold(
        uint256 indexed listingId,
        bytes32 indexed inscriptionId,
        address indexed buyer,
        address seller,
        uint256 price,
        uint256 royaltyAmount,
        uint256 protocolFeeAmount
    );
    event ListingCancelled(uint256 indexed listingId, bytes32 indexed inscriptionId, address indexed seller);
    event Withdrawn(address indexed account, uint256 amount);

    /// @notice Protocol fee taken on every settled sale, in basis points.
    /// OWNER_DECISION: 200 bps (2%) is a placeholder chosen for v1 testing.
    /// The owner must confirm or change this value before any public launch;
    /// it is a compile-time constant, so changing it means redeploying.
    uint16 public constant PROTOCOL_FEE_BPS = 200;

    /// @notice Hard cap on declared royalties — the protocol maximum from
    /// spec §6.1 / §8.1 (MAX_ROYALTY_BPS = 2500, i.e. 25%).
    uint16 public constant MAX_ROYALTY_BPS = 2500;

    uint16 internal constant BPS_DENOMINATOR = 10_000;

    /// @notice Address that accrues the protocol fee. Set once at deployment.
    /// OWNER_DECISION: must be the RTBNXH treasury address (expected: the
    /// treasury multisig) in any real deployment. Immutable by design.
    address public immutable treasury;

    struct Listing {
        address seller;
        bytes32 inscriptionId;
        uint256 price; // in wei — ETH is the native gas currency of RTBNXH
        bytes32 collectionId; // collection key inscription ID, or bytes32(0) if none declared
        uint16 royaltyBps;
        address royaltyRecipient;
        bool active;
    }

    uint256 public nextListingId = 1;
    mapping(uint256 => Listing) public listings;

    /// @notice Who deposited an inscription this contract currently holds.
    /// Set by the deposit fallback; cleared when the inscription leaves.
    mapping(bytes32 => address) public custodianOf;

    /// @notice Active listing for an inscription, or 0. An inscription can
    /// have at most one active listing.
    mapping(bytes32 => uint256) public activeListingOf;

    /// @notice Pull-payment balances (wei) credited by sales.
    mapping(address => uint256) public pendingWithdrawals;

    constructor(address treasury_) {
        require(treasury_ != address(0), "RTBNXH Market: treasury is zero address");
        treasury = treasury_;
    }

    /// @notice Deposit path. A §4.2 transfer of an inscription to this
    /// contract is a transaction whose calldata is exactly the 32-byte
    /// inscription ID; it matches no function selector, so it lands here.
    /// We record the sender as the inscription's custodian. The transfer
    /// itself is effected by the transaction under spec §4.2 — this
    /// function only keeps the contract's custody ledger.
    fallback() external {
        require(
            msg.data.length == 32,
            "RTBNXH Market: deposit calldata must be exactly one 32-byte inscription ID"
        );
        bytes32 inscriptionId;
        assembly {
            inscriptionId := calldataload(0)
        }
        require(
            custodianOf[inscriptionId] == address(0),
            "RTBNXH Market: inscription already in custody"
        );
        custodianOf[inscriptionId] = msg.sender;
        emit InscriptionDeposited(inscriptionId, msg.sender);
    }

    /// @notice List a deposited inscription for sale at a fixed ETH price.
    /// @param inscriptionId  The inscription (its creating transaction hash).
    /// @param price          Exact price in wei; buyers must pay exactly this.
    /// @param collectionId   The collection key inscription ID whose royalty
    ///                       is being declared, or bytes32(0) for none.
    /// @param royaltyBps     Declared collection royalty, 0..2500 (spec §8.1).
    /// @param royaltyRecipient  Address paid the royalty at settlement.
    function list(
        bytes32 inscriptionId,
        uint256 price,
        bytes32 collectionId,
        uint16 royaltyBps,
        address royaltyRecipient
    ) external nonReentrant returns (uint256 listingId) {
        require(custodianOf[inscriptionId] == msg.sender, "RTBNXH Market: caller is not the custodian");
        require(activeListingOf[inscriptionId] == 0, "RTBNXH Market: inscription already listed");
        require(price > 0, "RTBNXH Market: price must be positive");
        require(royaltyBps <= MAX_ROYALTY_BPS, "RTBNXH Market: royalty exceeds 2500 bps cap");
        require(
            royaltyBps == 0 || royaltyRecipient != address(0),
            "RTBNXH Market: royalty recipient is zero address"
        );

        listingId = nextListingId++;
        listings[listingId] = Listing({
            seller: msg.sender,
            inscriptionId: inscriptionId,
            price: price,
            collectionId: collectionId,
            royaltyBps: royaltyBps,
            royaltyRecipient: royaltyRecipient,
            active: true
        });
        activeListingOf[inscriptionId] = listingId;
        emit Listed(listingId, inscriptionId, msg.sender, price, collectionId, royaltyBps, royaltyRecipient);
    }

    /// @notice Buy a listing, paying exactly its price in ETH. Settlement
    /// follows spec §8.2: royalty = floor(price * royaltyBps / 10000) to the
    /// royalty recipient, protocol fee = floor(price * PROTOCOL_FEE_BPS /
    /// 10000) to the treasury, the remainder to the seller — all credited as
    /// pull payments — and the §4.3 transfer event delivers the inscription
    /// to the buyer in the same transaction.
    function buy(uint256 listingId) external payable nonReentrant {
        Listing memory listing = listings[listingId];
        require(listing.active, "RTBNXH Market: listing is not active");
        require(msg.value == listing.price, "RTBNXH Market: must pay the exact price");

        // Effects first: close the listing and release custody before any
        // interaction. (This function makes no external calls at all.)
        listings[listingId].active = false;
        delete activeListingOf[listing.inscriptionId];
        delete custodianOf[listing.inscriptionId];

        uint256 royaltyAmount = (listing.price * listing.royaltyBps) / BPS_DENOMINATOR;
        uint256 protocolFeeAmount = (listing.price * PROTOCOL_FEE_BPS) / BPS_DENOMINATOR;
        uint256 sellerAmount = listing.price - royaltyAmount - protocolFeeAmount;

        if (royaltyAmount > 0) {
            pendingWithdrawals[listing.royaltyRecipient] += royaltyAmount;
        }
        if (protocolFeeAmount > 0) {
            pendingWithdrawals[treasury] += protocolFeeAmount;
        }
        pendingWithdrawals[listing.seller] += sellerAmount;

        // §4.3 delivery: indexers move the inscription to the buyer because
        // this contract, its current owner, emits the protocol event.
        emit rtbnxh_protocol_Transfer(msg.sender, listing.inscriptionId);
        emit Sold(
            listingId,
            listing.inscriptionId,
            msg.sender,
            listing.seller,
            listing.price,
            royaltyAmount,
            protocolFeeAmount
        );
    }

    /// @notice Cancel an active listing. Only the seller. The inscription is
    /// delivered back to the seller via the §4.3 event in the same tx.
    function cancel(uint256 listingId) external nonReentrant {
        Listing memory listing = listings[listingId];
        require(listing.active, "RTBNXH Market: listing is not active");
        require(listing.seller == msg.sender, "RTBNXH Market: caller is not the seller");

        listings[listingId].active = false;
        delete activeListingOf[listing.inscriptionId];
        delete custodianOf[listing.inscriptionId];

        emit rtbnxh_protocol_Transfer(msg.sender, listing.inscriptionId);
        emit ListingCancelled(listingId, listing.inscriptionId, msg.sender);
    }

    /// @notice Take back a deposited inscription that is not listed.
    function reclaim(bytes32 inscriptionId) external nonReentrant {
        require(custodianOf[inscriptionId] == msg.sender, "RTBNXH Market: caller is not the custodian");
        require(activeListingOf[inscriptionId] == 0, "RTBNXH Market: inscription is listed; cancel first");

        delete custodianOf[inscriptionId];

        emit rtbnxh_protocol_Transfer(msg.sender, inscriptionId);
        emit InscriptionReclaimed(inscriptionId, msg.sender);
    }

    /// @notice Withdraw everything credited to the caller by past sales.
    /// Checks-effects-interactions: the balance is zeroed before the call,
    /// and the function is non-reentrant besides.
    function withdraw() external nonReentrant {
        uint256 amount = pendingWithdrawals[msg.sender];
        require(amount > 0, "RTBNXH Market: nothing to withdraw");
        pendingWithdrawals[msg.sender] = 0;
        (bool ok, ) = msg.sender.call{value: amount}("");
        require(ok, "RTBNXH Market: ETH transfer failed");
        emit Withdrawn(msg.sender, amount);
    }
}
