'use strict';
/**
 * RegistryClient — wrappers for the AppRegistry contract
 * (contracts/registry/src/AppRegistry.sol; Phase 6 WS3).
 *
 * The registry binds an ORDIHOOD app inscription to structured metadata.
 * The on-chain record is an INDEX + INTEGRITY ANCHOR — it is NOT on-chain
 * execution of the app (apps execute in clients, from inscription calldata).
 *
 * CLAIM vs VERIFICATION — the model this client implements:
 *   registerApp records a CLAIM: registrant address + inscription ID +
 *   asserted content hash. The contract cannot read indexer state, so it
 *   cannot know the claim is true, and v1 has no `verified` flag.
 *   verifyApp() computes the verdict OFF-chain from authoritative sources:
 *     (a) creator match — the inscription's creator (tx.from of the
 *         creating transaction, protocol §3.3) == the registrant;
 *     (b) content-hash match — SHA-256 over the inscription's decoded
 *         payload (§3.2) == the registered content hash (latest version);
 *     (c) registry record match — the on-chain record exists and its
 *         events/state agree with the claim;
 *     (d) indexer record (when an IndexerClient is supplied) — the
 *         indexer's reconstruction of the same inscription agrees.
 *   Each check is reported individually with status pass / fail / skipped.
 *   A skipped check (e.g. no indexer reachable) is never silently a pass.
 *
 * DIVERGENCE WARNING: transferring the registry RECORD does not move the
 * inscription, and transferring the inscription does not move the record.
 * When the indexer leg runs, verifyApp warns if the record owner and the
 * inscription's current owner differ.
 */
const crypto = require('crypto');
const { ethers } = require('ethers');
const inscriptions = require('./inscriptions');
const { getTransactionCountLatest } = require('./rpc');
const registryArtifact = require('./abi/AppRegistry.json');

/** "1.2.3" ⇄ { major, minor, patch }. Accepts either form. */
function parseVersion(version) {
  if (version == null) throw new Error('rtbnxh-sdk: a version is required ({major,minor,patch} or "1.2.3")');
  if (typeof version === 'string') {
    const m = version.trim().match(/^(\d+)\.(\d+)\.(\d+)$/);
    if (!m) throw new Error(`rtbnxh-sdk: version string must be "major.minor.patch", got ${JSON.stringify(version)}`);
    return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
  }
  const { major, minor, patch } = version;
  for (const [k, v] of Object.entries({ major, minor, patch })) {
    if (!Number.isInteger(v) || v < 0) throw new Error(`rtbnxh-sdk: version.${k} must be a non-negative integer, got ${v}`);
  }
  return { major, minor, patch };
}

function formatVersion(v) { return `${v.major}.${v.minor}.${v.patch}`; }

/** SHA-256 over payload bytes, as a 0x-prefixed lowercase hex string. */
function sha256Hex(bytes) {
  return '0x' + crypto.createHash('sha256').update(bytes).digest('hex');
}

class RegistryClient {
  /**
   * @param {object} opts
   * @param {ethers.Provider|ethers.Signer} opts.runner  provider (read) or signer (write)
   * @param {string} opts.address  deployed AppRegistry address
   */
  constructor({ runner, address } = {}) {
    if (!runner) throw new Error('rtbnxh-sdk: RegistryClient needs a provider or signer (runner)');
    if (!address) throw new Error('rtbnxh-sdk: RegistryClient needs the registry contract address');
    this.address = address;
    this.contract = new ethers.Contract(address, registryArtifact.abi, runner);
  }

  /** Deploy a fresh registry (local/test networks). Returns { address, contract }. */
  static async deploy(runner) {
    const factory = new ethers.ContractFactory(registryArtifact.abi, registryArtifact.bytecode, runner);
    let overrides = {};
    if (runner && typeof runner.getAddress === 'function' && runner.provider) {
      overrides = { nonce: await getTransactionCountLatest(runner.provider, await runner.getAddress()) };
    }
    const contract = await factory.deploy(overrides);
    await contract.waitForDeployment();
    return { address: await contract.getAddress(), contract };
  }

  /** Explicit next nonce for the runner — see MarketClient._overrides. */
  async _overrides(extra = {}) {
    const runner = this.contract.runner;
    if (runner && typeof runner.getAddress === 'function' && runner.provider) {
      const nonce = await getTransactionCountLatest(runner.provider, await runner.getAddress());
      return { nonce, ...extra };
    }
    return extra;
  }

  _provider() {
    const runner = this.contract.runner;
    if (!runner) return null;
    return runner.provider || runner; // signer → its provider; provider → itself
  }

  /**
   * Register an app inscription (records the CLAIM — see header).
   * @param {object} args
   * @param {string} args.inscriptionId  creating tx hash of the app inscription (§3.3)
   * @param {string} args.contentHash    SHA-256 over the decoded payload (§3.2), 0x-hex
   * @param {string} args.name
   * @param {string} args.appType        e.g. the payload MIME type, "text/html"
   * @param {object|string} args.version {major,minor,patch} or "1.0.0"
   */
  async registerApp({ inscriptionId, contentHash, name, appType, version }) {
    if (!inscriptions.isInscriptionId(inscriptionId)) throw new Error(`rtbnxh-sdk: not an inscription ID: ${inscriptionId}`);
    const v = parseVersion(version);
    const tx = await this.contract.registerApp(inscriptionId, contentHash, name, appType, v.major, v.minor, v.patch, await this._overrides());
    const receipt = await tx.wait();
    if (receipt.status !== 1) throw new Error(`rtbnxh-sdk: registerApp tx ${tx.hash} failed (status 0)`);
    return { hash: tx.hash, receipt };
  }

  /** Append a new version. Only the ORIGINAL REGISTRANT's signer succeeds on-chain. */
  async updateApp({ inscriptionId, contentHash, version }) {
    const v = parseVersion(version);
    const tx = await this.contract.updateApp(inscriptionId, contentHash, v.major, v.minor, v.patch, await this._overrides());
    const receipt = await tx.wait();
    if (receipt.status !== 1) throw new Error(`rtbnxh-sdk: updateApp tx ${tx.hash} failed (status 0)`);
    return { hash: tx.hash, receipt };
  }

  /**
   * Transfer custody of the registry RECORD (only the current record owner
   * succeeds on-chain). Does NOT move the inscription itself and does NOT
   * move authorship/update rights — see the header's divergence warning.
   */
  async transferAppRecord(inscriptionId, newOwner) {
    const tx = await this.contract.transferAppRecord(inscriptionId, newOwner, await this._overrides());
    const receipt = await tx.wait();
    if (receipt.status !== 1) throw new Error(`rtbnxh-sdk: transferAppRecord tx ${tx.hash} failed (status 0)`);
    return { hash: tx.hash, receipt };
  }

  /** Structured record, or null when nothing is registered for the ID. */
  async getApp(inscriptionId) {
    const a = await this.contract.getApp(inscriptionId);
    if (!a.exists) return null;
    const count = Number(await this.contract.versionCount(inscriptionId));
    const latest = count > 0 ? await this.getVersion(inscriptionId, count - 1) : null;
    return {
      inscriptionId,
      registeredBy: a.registeredBy,
      recordOwner: a.recordOwner,
      registeredAt: Number(a.registeredAt),
      name: a.name,
      appType: a.appType,
      versionCount: count,
      latestVersion: latest,
    };
  }

  async isRegistered(inscriptionId) { return this.contract.isRegistered(inscriptionId); }
  async versionCount(inscriptionId) { return Number(await this.contract.versionCount(inscriptionId)); }

  async getVersion(inscriptionId, index) {
    const v = await this.contract.getVersion(inscriptionId, index);
    const out = {
      index,
      contentHash: v.contentHash,
      major: Number(v.versionMajor),
      minor: Number(v.versionMinor),
      patch: Number(v.versionPatch),
      recordedAt: Number(v.recordedAt),
      recordedBy: v.recordedBy,
    };
    out.version = formatVersion(out);
    return out;
  }

  /** Full version history, oldest first (index 0 = as registered). */
  async getVersionHistory(inscriptionId) {
    const count = await this.versionCount(inscriptionId);
    const out = [];
    for (let i = 0; i < count; i++) out.push(await this.getVersion(inscriptionId, i));
    return out;
  }

  /** Inscription IDs ORIGINALLY registered by `creator` (attribution index). */
  async appsByCreator(creator) { return this.contract.appsByCreator(creator); }

  /**
   * Off-chain verification of a registry record against the authoritative
   * sources. See the file header for the model.
   *
   * @param {string} inscriptionId
   * @param {import('./indexer').IndexerClient|null} [indexerClient]
   *        When null, the indexer check is reported SKIPPED (never passed).
   * @returns {Promise<{inscriptionId:string, verified:boolean,
   *          checks:Array<{name:string, status:'pass'|'fail'|'skipped', detail:string}>,
   *          warnings:string[], record:object|null}>}
   */
  async verifyApp(inscriptionId, indexerClient = null) {
    const checks = [];
    const warnings = [];
    const add = (name, status, detail) => checks.push({ name, status, detail });

    // (c) Registry record — the claim itself.
    let record = null;
    try {
      record = await this.getApp(inscriptionId);
    } catch (e) {
      add('registry-record', 'fail', `registry read failed: ${e.message}`);
    }
    if (!record) {
      if (!checks.length) add('registry-record', 'fail', 'no AppRegistry record exists for this inscription ID');
      return { inscriptionId, verified: false, checks, warnings, record: null };
    }
    add('registry-record', 'pass',
      `record exists: "${record.name}" (${record.appType}), registered by ${record.registeredBy}, ` +
      `${record.versionCount} version(s), latest ${record.latestVersion.version} with content hash ${record.latestVersion.contentHash}`);

    // (a)+(b) The creating transaction — the chain is authoritative for who
    // created the inscription and what its payload is.
    const provider = this._provider();
    let tx = null;
    if (!provider || typeof provider.getTransaction !== 'function') {
      add('creator-match', 'skipped', 'no provider available to fetch the creating transaction');
      add('content-hash-match', 'skipped', 'no provider available to fetch the creating transaction');
    } else {
      try { tx = await provider.getTransaction(inscriptionId); } catch (e) {
        add('creator-match', 'fail', `fetching the creating transaction failed: ${e.message}`);
        add('content-hash-match', 'fail', `fetching the creating transaction failed: ${e.message}`);
      }
      if (tx !== null && tx !== undefined) {
        if (!tx) {
          add('creator-match', 'fail', `no transaction with hash ${inscriptionId} on this chain — the ID is not an inscription here`);
          add('content-hash-match', 'fail', 'no creating transaction, so no payload to hash');
        } else {
          const creatorOk = tx.from.toLowerCase() === record.registeredBy.toLowerCase();
          add('creator-match', creatorOk ? 'pass' : 'fail',
            `inscription creator (tx.from, §3.3) is ${tx.from}; registrant is ${record.registeredBy}` +
            (creatorOk ? '' : ' — MISMATCH: the registrant did not create this inscription'));

          let parsed = null;
          try { parsed = inscriptions.parseDataUri(tx.data); } catch (e) { parsed = null; }
          if (!parsed) {
            add('content-hash-match', 'fail', 'the creating transaction\'s calldata does not parse as a data URI (§3.2) — not an inscription payload');
          } else {
            const actual = sha256Hex(parsed.content);
            const claimedLatest = record.latestVersion.contentHash;
            const claimedInitial = (await this.getVersion(inscriptionId, 0)).contentHash;
            const ok = actual.toLowerCase() === claimedLatest.toLowerCase();
            add('content-hash-match', ok ? 'pass' : 'fail',
              `SHA-256 over the decoded payload (${parsed.content.length} bytes, ${parsed.mime}) is ${actual}; ` +
              `latest registered hash is ${claimedLatest}` +
              (claimedInitial.toLowerCase() !== claimedLatest.toLowerCase()
                ? `; originally registered hash was ${claimedInitial}` : '') +
              (ok ? '' : ' — MISMATCH'));
          }
        }
      }
    }

    // (d) Indexer record — the indexer's independent reconstruction.
    if (!indexerClient) {
      add('indexer-record', 'skipped', 'no indexer client supplied — no indexer verdict included (a skip is not a pass)');
    } else {
      try {
        const found = await this._findIndexerRecord(indexerClient, inscriptionId);
        if (!found) {
          add('indexer-record', 'fail', 'the indexer has no record of this inscription ID');
        } else {
          const details = [];
          let ok = true;
          const idxCreator = found.creator || found.from || null;
          if (idxCreator) {
            const cOk = idxCreator.toLowerCase() === record.registeredBy.toLowerCase();
            ok = ok && cOk;
            details.push(`indexer creator ${idxCreator} ${cOk ? 'matches' : 'does NOT match'} registrant`);
          }
          if (found.number != null && typeof indexerClient.getContent === 'function') {
            const { content } = await indexerClient.getContent(found.number);
            const idxHash = sha256Hex(content);
            const hOk = idxHash.toLowerCase() === record.latestVersion.contentHash.toLowerCase();
            ok = ok && hOk;
            details.push(`indexer content hash ${idxHash} ${hOk ? 'matches' : 'does NOT match'} the registered hash`);
          }
          add('indexer-record', ok ? 'pass' : 'fail', details.join('; ') || 'indexer record found (no comparable fields exposed)');
          const idxOwner = found.owner || null;
          if (idxOwner && idxOwner.toLowerCase() !== record.recordOwner.toLowerCase()) {
            warnings.push(
              `registry record owner (${record.recordOwner}) differs from the inscription's current owner per the indexer (${idxOwner}) — ` +
              'the record and the inscription have diverged: record transfers do not move inscriptions, and inscription transfers do not move records.');
          }
        }
      } catch (e) {
        add('indexer-record', 'skipped', `indexer check could not run: ${e.message} (reported as skipped, not passed)`);
      }
    }

    const verified = checks.every((c) => c.status !== 'fail')
      && checks.some((c) => c.name === 'creator-match' && c.status === 'pass')
      && checks.some((c) => c.name === 'content-hash-match' && c.status === 'pass');
    return { inscriptionId, verified, checks, warnings, record };
  }

  /** Page the indexer's list endpoint looking for a record by inscription ID. */
  async _findIndexerRecord(indexerClient, inscriptionId) {
    const target = inscriptionId.toLowerCase();
    const pageSize = 100;
    for (let offset = 0; offset < 10000; offset += pageSize) {
      const page = await indexerClient.listInscriptions({ offset, limit: pageSize });
      const items = page.items || [];
      const hit = items.find((it) => (it.id || '').toLowerCase() === target);
      if (hit) return hit;
      if (items.length < pageSize || offset + items.length >= (page.total ?? 0)) break;
    }
    return null;
  }
}

module.exports = { RegistryClient, registryArtifact, parseVersion, formatVersion, sha256Hex };
