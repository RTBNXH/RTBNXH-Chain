'use strict';
/**
 * Inscription payload builders and parsers — pure functions, no network.
 *
 * Implements the client side of the RTBNXH Inscription Protocol v1:
 *   §3  creation (data-URI calldata, 65 KB decoded-payload cap, allowlist)
 *   §4.2 transfer calldata (exactly 32 x n bytes of inscription IDs)
 *   §5  in-band metadata parameters (;name= ;parent= ;edition= ;traits=)
 *   §6.1 collection key payloads
 *   §9  rtbnxh-20 ops (deploy with the app-binding rule, mint, transfer note)
 *
 * The parsing half deliberately mirrors the reference indexer's parser
 * (indexer/src/protocol.js) so what you build here is what the indexer sees.
 */
const {
  MAX_PAYLOAD_BYTES,
  MAX_BULK_TRANSFER,
  MAX_NAME_CHARS,
  MAX_ROYALTY_BPS,
  ALLOWED_MIME_TYPES,
  BINARY_MIME_TYPES,
  TICK_PATTERN,
} = require('./constants');

const ID_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;

function fail(msg) { throw new Error(`rtbnxh-sdk: ${msg}`); }

/** True if `id` is a well-formed inscription ID (a bytes32 tx hash). */
function isInscriptionId(id) { return typeof id === 'string' && ID_PATTERN.test(id); }

/**
 * Build the data URI for an inscription.
 *
 * @param {object} args
 * @param {string} args.mime       MIME type (must be on the §3.6 allowlist)
 * @param {Buffer|string} args.content  payload bytes (string = UTF-8 text)
 * @param {object} [args.params]   §5 metadata params, e.g. { name, parent, edition }
 * @param {boolean} [args.base64]  force ;base64 encoding. REQUIRED (and
 *                                 automatic) for non-text MIME types (§3.2).
 * @returns {string} the data URI — this string, as UTF-8, becomes calldata.
 */
function buildDataUri({ mime, content, params = {}, base64 = false }) {
  if (!mime) fail('mime is required');
  const normalized = String(mime).toLowerCase() === 'audio/x-wav' ? 'audio/wav' : String(mime).toLowerCase();
  if (!ALLOWED_MIME_TYPES.has(normalized)) {
    fail(`MIME type "${mime}" is not on the protocol v1 allowlist (§3.6): ${[...ALLOWED_MIME_TYPES].join(', ')}`);
  }
  const payload = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
  if (payload.length > MAX_PAYLOAD_BYTES) {
    fail(`payload is ${payload.length} bytes — over the ${MAX_PAYLOAD_BYTES}-byte cap (§3.5). No exceptions in v1.`);
  }
  const useB64 = base64 || BINARY_MIME_TYPES.has(normalized);
  const paramStr = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `;${k}=${encodeURIComponent(String(v))}`)
    .join('');
  const data = useB64 ? payload.toString('base64') : encodeURIComponent(payload.toString('utf8'));
  return `data:${normalized}${paramStr}${useB64 ? ';base64' : ''},${data}`;
}

/** UTF-8 bytes of a data URI as 0x-hex — the calldata of a creation tx (§3.1). */
function dataUriToCalldata(dataUri) {
  if (typeof dataUri !== 'string' || !dataUri.startsWith('data:')) fail('expected a data: URI string');
  return '0x' + Buffer.from(dataUri, 'utf8').toString('hex');
}

/**
 * Build creation calldata for raw content. Convenience wrapper over
 * buildDataUri + dataUriToCalldata. The inscription's ID will be the hash
 * of the transaction that carries this calldata (§3.3).
 */
function buildInscriptionCalldata(content, opts = {}) {
  return dataUriToCalldata(buildDataUri({ content, ...opts }));
}

/**
 * Parse a data URI (or raw calldata hex) exactly the way the reference
 * indexer does. Returns null if it is not a data URI at all, throws on a
 * malformed one.
 * @returns {{mime:string, kind:string, base64:boolean, params:object,
 *            content:Buffer, jsonOp:object|null}}
 */
function parseDataUri(input) {
  let str = input;
  if (typeof input !== 'string') fail('parseDataUri expects a string');
  if (input.startsWith('0x')) {
    const buf = Buffer.from(input.slice(2), 'hex');
    try { str = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch { fail('calldata is not valid UTF-8 (§3.1 condition 3)'); }
  }
  if (!/^data:/i.test(str)) return null;
  const comma = str.indexOf(',');
  if (comma < 0) fail('data URI has no comma separator');
  const header = str.slice(5, comma);
  const payloadStr = str.slice(comma + 1);
  const segments = header.split(';');
  const mime = segments[0].trim().toLowerCase() || 'text/plain';
  let base64 = false;
  const params = {};
  for (const seg of segments.slice(1)) {
    if (seg.toLowerCase() === 'base64') base64 = true;
    else {
      const eq = seg.indexOf('=');
      if (eq > 0) {
        let v = seg.slice(eq + 1);
        try { v = decodeURIComponent(v); } catch { /* keep raw, like the indexer */ }
        params[seg.slice(0, eq)] = v;
      } else if (seg) params[seg] = '';
    }
  }
  let content;
  if (base64) {
    const cleaned = payloadStr.replace(/[\r\n]/g, '');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned) || cleaned.length % 4 === 1) fail('invalid base64 payload');
    content = Buffer.from(cleaned, 'base64');
  } else {
    content = percentDecodeToBuffer(payloadStr);
  }
  let jsonOp = null;
  if (mime === 'application/json' || content[0] === 0x7b) {
    try {
      const obj = JSON.parse(content.toString('utf8'));
      if (obj && typeof obj === 'object' && typeof obj.p === 'string') jsonOp = obj;
    } catch { /* not JSON — a plain inscription */ }
  }
  const kind = mime === 'text/html' ? 'html'
    : mime === 'application/json' ? 'json'
    : mime.startsWith('image/') ? 'image'
    : mime.startsWith('audio/') ? 'audio'
    : mime.startsWith('text/') ? 'text' : 'other';
  return { mime, kind, base64, params, content, jsonOp };
}

function percentDecodeToBuffer(str) {
  const raw = Buffer.from(str, 'utf8');
  const out = [];
  const isHex = (b) => (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x46) || (b >= 0x61 && b <= 0x66);
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === 0x25 && i + 2 <= raw.length - 1 && isHex(raw[i + 1]) && isHex(raw[i + 2])) {
      out.push(parseInt(raw.subarray(i + 1, i + 3).toString('ascii'), 16));
      i += 2;
    } else out.push(raw[i]);
  }
  return Buffer.from(out);
}

/**
 * §4.2 transfer calldata: exactly the 32-byte inscription ID — or up to
 * MAX_BULK_TRANSFER IDs concatenated for a bulk transfer. Send this as the
 * calldata of a transaction TO the recipient; the indexer moves every ID
 * the sender owns. A transfer addressed to the mint address delivers to
 * the sender (§4.1); a transfer to the burn address burns (§4.4).
 */
function buildTransferCalldata(inscriptionIds) {
  const ids = Array.isArray(inscriptionIds) ? inscriptionIds : [inscriptionIds];
  if (ids.length < 1 || ids.length > MAX_BULK_TRANSFER) {
    fail(`a transfer carries 1..${MAX_BULK_TRANSFER} inscription IDs (§4.2), got ${ids.length}`);
  }
  for (const id of ids) if (!isInscriptionId(id)) fail(`not an inscription ID: ${id}`);
  return '0x' + ids.map((id) => id.slice(2).toLowerCase()).join('');
}

/** §6.1 — the collection key payload. Inscribing it creates the collection;
 *  the collection's ID is this inscription's ID (its creating tx hash). */
function buildCollectionKey({ name, royaltyBps, royaltyRecipient } = {}) {
  if (!name || typeof name !== 'string') fail('collection name is required (§6.1)');
  if (name.length > MAX_NAME_CHARS) fail(`collection name exceeds ${MAX_NAME_CHARS} characters (§6.1)`);
  const json = { p: 'rtbnxh', op: 'collection', name };
  if (royaltyBps !== undefined || royaltyRecipient !== undefined) {
    if (!Number.isInteger(royaltyBps) || royaltyBps < 0 || royaltyBps > MAX_ROYALTY_BPS) {
      fail(`royalty_bps must be an integer 0..${MAX_ROYALTY_BPS} (§6.1)`);
    }
    if (!ADDRESS_PATTERN.test(royaltyRecipient || '')) fail('royalty_recipient must be an address (§6.1)');
    json.royalty_bps = royaltyBps;
    json.royalty_recipient = royaltyRecipient;
  }
  const dataUri = buildDataUri({ mime: 'application/json', content: JSON.stringify(json) });
  return { json, dataUri, calldata: dataUriToCalldata(dataUri) };
}

/** §9.5 — amounts are decimal strings; fractional digits must fit `dec`. */
function assertDecimalAmount(value, dec, field) {
  if (typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value)) {
    fail(`${field} must be a non-negative decimal string (§9.5), got ${JSON.stringify(value)}`);
  }
  const frac = value.includes('.') ? value.split('.')[1].length : 0;
  if (frac > dec) fail(`${field} has ${frac} fractional digits but dec is ${dec} (§9.5)`);
  if (BigInt(value.split('.')[0]) === 0n && frac === 0) fail(`${field} must be > 0`);
}

/**
 * §9.2 — an rtbnxh-20 deploy payload, app-bound. There are no bare tokens
 * on RTBNXH: the deploy JSON names the app inscription in `app`, and the
 * deploy's data URI carries `;parent=<the same app ID>`. This builder
 * always produces both halves of the binding.
 */
function buildDeploy({ tick, max, lim, dec = 18, app } = {}) {
  if (!tick || typeof tick !== 'string') fail('tick is required (§9.2)');
  const canonicalTick = tick.toLowerCase();
  if (!TICK_PATTERN.test(canonicalTick)) {
    fail(`tick "${tick}" is invalid: after lowercasing it must match ${TICK_PATTERN} (§9.1)`);
  }
  if (!Number.isInteger(dec) || dec < 0 || dec > 18) fail('dec must be an integer 0..18 (§9.2)');
  assertDecimalAmount(max, dec, 'max');
  assertDecimalAmount(lim, dec, 'lim');
  if (!isInscriptionId(app)) fail('app must be the inscription ID of the binding application (§9.2)');
  const json = { p: 'rtbnxh-20', op: 'deploy', tick: canonicalTick, max, lim, dec, app: app.toLowerCase() };
  const dataUri = buildDataUri({
    mime: 'application/json',
    content: JSON.stringify(json),
    params: { parent: app.toLowerCase() },
  });
  return { json, dataUri, calldata: dataUriToCalldata(dataUri) };
}

/** §9.3 — a mint op payload. Mints are clipped to lim / remaining supply by indexers. */
function buildMint({ tick, amt } = {}) {
  const canonicalTick = String(tick || '').toLowerCase();
  if (!TICK_PATTERN.test(canonicalTick)) fail(`invalid tick "${tick}" (§9.1)`);
  if (typeof amt !== 'string' || !/^\d+(\.\d+)?$/.test(amt)) fail('amt must be a decimal string (§9.5)');
  const json = { p: 'rtbnxh-20', op: 'mint', tick: canonicalTick, amt };
  const dataUri = buildDataUri({ mime: 'application/json', content: JSON.stringify(json) });
  return { json, dataUri, calldata: dataUriToCalldata(dataUri) };
}

/** §9.4 — a transfer-note payload. Inscribing it locks `amt` from the
 *  creator's available balance; the note's first ownership change spends it. */
function buildTransferNote({ tick, amt } = {}) {
  const canonicalTick = String(tick || '').toLowerCase();
  if (!TICK_PATTERN.test(canonicalTick)) fail(`invalid tick "${tick}" (§9.1)`);
  if (typeof amt !== 'string' || !/^\d+(\.\d+)?$/.test(amt)) fail('amt must be a decimal string (§9.5)');
  const json = { p: 'rtbnxh-20', op: 'transfer', tick: canonicalTick, amt };
  const dataUri = buildDataUri({ mime: 'application/json', content: JSON.stringify(json) });
  return { json, dataUri, calldata: dataUriToCalldata(dataUri) };
}

/**
 * Client-side §9.2 binding validation. Checks everything that can be
 * checked off-chain; the ownership/existence checks need an app record in
 * the indexer API's shape ({ id, mime, owner }) — pass one and they are
 * checked too. NOTE: indexers evaluate validity at the deploy's exact
 * position in canonical order (§11.1); this is a pre-flight check, not a
 * substitute for the indexer's verdict.
 *
 * @param {object} args.deployJson  parsed deploy JSON (or a data URI / calldata to parse)
 * @param {string} [args.parentParam]  the deploy data URI's ;parent= value
 * @param {object} [args.appRecord]    indexer-shaped record of the app inscription
 * @param {string} [args.deployer]     address that will send the deploy tx
 * @returns {{valid:boolean, checks:Array<{rule:string, ok:boolean, detail:string}>}}
 */
function validateDeployBinding({ deployJson, parentParam, appRecord, deployer } = {}) {
  let json = deployJson;
  if (typeof deployJson === 'string') {
    const parsed = parseDataUri(deployJson);
    if (!parsed || !parsed.jsonOp) return { valid: false, checks: [{ rule: 'parse', ok: false, detail: 'input does not parse as a JSON inscription' }] };
    json = parsed.jsonOp;
    if (parentParam === undefined) parentParam = parsed.params.parent;
  }
  const checks = [];
  const add = (rule, ok, detail) => checks.push({ rule, ok, detail });
  add('namespace', json && json.p === 'rtbnxh-20', `p must be "rtbnxh-20", got ${JSON.stringify(json && json.p)}`);
  add('op', json && json.op === 'deploy', `op must be "deploy", got ${JSON.stringify(json && json.op)}`);
  add('tick (§9.1)', !!json && TICK_PATTERN.test(String(json.tick || '').toLowerCase()) && json.tick === String(json.tick).toLowerCase(),
    `tick must be canonical lowercase matching ${TICK_PATTERN}, got ${JSON.stringify(json && json.tick)}`);
  const dec = json && json.dec !== undefined ? json.dec : 18;
  let amountsOk = true; let amountDetail = 'max/lim are valid decimal strings (§9.5)';
  try { assertDecimalAmount(json.max, dec, 'max'); assertDecimalAmount(json.lim, dec, 'lim'); }
  catch (e) { amountsOk = false; amountDetail = e.message; }
  add('amounts (§9.5)', amountsOk, amountDetail);
  add('app field (§9.2)', !!json && isInscriptionId(json.app || ''), `app must be an inscription ID, got ${JSON.stringify(json && json.app)}`);
  add('parent binding (§9.2.4)', !!json && !!parentParam && parentParam.toLowerCase() === String(json.app || '').toLowerCase(),
    `data URI ;parent= must equal the app ID; parent=${JSON.stringify(parentParam)}, app=${JSON.stringify(json && json.app)}`);
  if (appRecord) {
    add('app exists (§9.2.1)', appRecord.id && String(appRecord.id).toLowerCase() === String(json.app || '').toLowerCase(),
      `indexer record ${appRecord.id} vs deploy app ${json.app}`);
    add('app is text/html (§9.2.2)', appRecord.mime === 'text/html', `app MIME is ${appRecord.mime}`);
    if (deployer) {
      add('deployer owns app (§9.2.3)', (appRecord.owner || '').toLowerCase() === deployer.toLowerCase(),
        `app owner ${appRecord.owner} vs deployer ${deployer} (evaluated by indexers at the deploy's canonical position)`);
    }
  }
  return { valid: checks.every((c) => c.ok), checks };
}

module.exports = {
  isInscriptionId,
  buildDataUri,
  dataUriToCalldata,
  buildInscriptionCalldata,
  parseDataUri,
  buildTransferCalldata,
  buildCollectionKey,
  buildDeploy,
  buildMint,
  buildTransferNote,
  validateDeployBinding,
};
