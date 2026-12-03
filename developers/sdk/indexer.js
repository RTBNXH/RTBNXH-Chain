'use strict';
/**
 * IndexerClient — typed wrappers for the RTBNXH reference indexer's API
 * (indexer/src/server.js). The indexer is the protocol's source of truth
 * for derived state: inscription records, ownership, transfer history.
 *
 * Routes (base URL is configurable — the API server serves these at its
 * root; the platform's CHAIN_CONFIG points at a base ending in /api behind
 * its own proxy):
 *   GET /inscriptions?offset=0&limit=50
 *   GET /inscription/:number
 *   GET /address/:address/inscriptions
 *   GET /content/:number          (raw payload bytes, stored MIME type)
 *   GET /stats
 *
 * Errors never fail silently: HTTP and network failures throw IndexerError
 * carrying the status and the server's message.
 */

class IndexerError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.name = 'IndexerError';
    this.status = status;
    this.body = body;
  }
}

class IndexerClient {
  /** @param {string} baseUrl e.g. "http://localhost:8463" or the platform's indexerApiUrl value */
  constructor(baseUrl, { timeoutMs = 10000 } = {}) {
    if (!baseUrl) throw new Error('rtbnxh-sdk: indexer baseUrl is required');
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.timeoutMs = timeoutMs;
  }

  async _fetch(path, { json = true } = {}) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    let res;
    try {
      res = await fetch(this.baseUrl + path, { signal: ctl.signal });
    } catch (e) {
      throw new IndexerError(`indexer unreachable at ${this.baseUrl}${path}: ${e.message}`);
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      let body;
      try { body = await res.json(); } catch { body = undefined; }
      throw new IndexerError(`indexer ${path} returned HTTP ${res.status}${body && body.error ? `: ${body.error}` : ''}`, { status: res.status, body });
    }
    return json ? res.json() : res;
  }

  /** @returns {{total:number, offset:number, limit:number, items:Array}} */
  async listInscriptions({ offset = 0, limit = 50 } = {}) {
    return this._fetch(`/inscriptions?offset=${offset}&limit=${limit}`);
  }

  /** One inscription record plus its full transfer history. */
  async getInscription(number) {
    return this._fetch(`/inscription/${number}`);
  }

  /** Everything an address currently owns: { address, total, items }. */
  async getAddressInscriptions(address) {
    return this._fetch(`/address/${address}/inscriptions`);
  }

  /** Raw payload bytes of an inscription: { content: Buffer, mime, number }. */
  async getContent(number) {
    const res = await this._fetch(`/content/${number}`, { json: false });
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      content: buf,
      mime: res.headers.get('content-type'),
      number: Number(res.headers.get('x-inscription-number') || number),
    };
  }

  async getStats() { return this._fetch('/stats'); }
}

module.exports = { IndexerClient, IndexerError };
