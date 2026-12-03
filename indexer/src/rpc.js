// Minimal JSON-RPC client for the Robinhood Chain public RPC.
// Batch-first: block scans are issued as batched eth_getBlockByNumber calls,
// with bounded concurrency, retries and exponential backoff (the public
// endpoint is rate-limited; be polite).

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Rpc {
  constructor(url, { batchSize = 100, concurrency = 4, maxRetries = 6 } = {}) {
    this.url = url;
    this.batchSize = batchSize;
    this.concurrency = concurrency;
    this.maxRetries = maxRetries;
    this._id = 0;
  }

  async _post(body) {
    let lastErr;
    for (let attempt = 0; attempt < this.maxRetries; attempt++) {
      try {
        const res = await fetch(this.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(60_000),
        });
        if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        return json;
      } catch (e) {
        lastErr = e;
        await sleep(Math.min(500 * 2 ** attempt, 8000) + Math.random() * 250);
      }
    }
    throw new Error(`RPC POST failed after ${this.maxRetries} attempts: ${lastErr?.message}`);
  }

  // calls: [[method, params], ...] -> array of {result} | {error}, request order.
  async batch(calls) {
    const body = calls.map(([method, params]) => ({
      jsonrpc: '2.0',
      id: ++this._id,
      method,
      params,
    }));
    const json = await this._post(body);
    if (!Array.isArray(json)) {
      // Some endpoints answer a batch with a single error object; retry as singles.
      if (calls.length === 1) return [{ error: json?.error ?? json }];
      const out = [];
      for (const c of calls) out.push(...(await this.batch([c])));
      return out;
    }
    const byId = new Map(json.map((x) => [x.id, x]));
    return body.map((b) => {
      const r = byId.get(b.id);
      if (!r) return { error: { message: 'missing response item' } };
      return r.error ? { error: r.error } : { result: r.result };
    });
  }

  async call(method, params) {
    const [r] = await this.batch([[method, params]]);
    if (r.error) throw new Error(`${method}: ${JSON.stringify(r.error).slice(0, 300)}`);
    return r.result;
  }

  // Fetch one chunk of calls; if the endpoint rejects the batch as too
  // large (JSON-RPC -32003, seen on this chain when a 100-block batch
  // contains very large inscription calldata), split and retry recursively.
  async _fetchChunk(calls) {
    const res = await this.batch(calls);
    const tooLarge = res.some(
      (r) => r.error && (r.error.code === -32003 || /too large/i.test(r.error.message || ''))
    );
    if (tooLarge && calls.length > 1) {
      const mid = Math.floor(calls.length / 2);
      const left = await this._fetchChunk(calls.slice(0, mid));
      const right = await this._fetchChunk(calls.slice(mid));
      return [...left, ...right];
    }
    return res;
  }

  // Yields blocks in ascending order for [from, to], fetched in concurrent
  // windows of batchSize*concurrency blocks.
  async *blocks(from, to) {
    const window = this.batchSize * this.concurrency;
    for (let w = from; w <= to; w += window) {
      const wEnd = Math.min(w + window - 1, to);
      const chunks = [];
      for (let c = w; c <= wEnd; c += this.batchSize) {
        const cEnd = Math.min(c + this.batchSize - 1, wEnd);
        const calls = [];
        for (let b = c; b <= cEnd; b++)
          calls.push(['eth_getBlockByNumber', ['0x' + b.toString(16), true]]);
        chunks.push(this._fetchChunk(calls));
      }
      const results = await Promise.all(chunks);
      for (const chunk of results)
        for (const r of chunk) {
          if (r.error) throw new Error(`getBlockByNumber: ${JSON.stringify(r.error).slice(0, 200)}`);
          yield r.result;
        }
    }
  }

  // Receipts for a list of tx hashes -> Map hash -> receipt|null
  async receipts(hashes) {
    const map = new Map();
    for (let i = 0; i < hashes.length; i += this.batchSize) {
      const slice = hashes.slice(i, i + this.batchSize);
      const res = await this.batch(
        slice.map((h) => ['eth_getTransactionReceipt', [h]])
      );
      slice.forEach((h, j) => map.set(h, res[j].result ?? null));
    }
    return map;
  }

  // All logs matching topic0 in [from, to]; chunked, halving on range errors.
  async logs(from, to, topic0, chunkSize = 2000) {
    const out = [];
    for (let s = from; s <= to; s += chunkSize) {
      const e = Math.min(s + chunkSize - 1, to);
      try {
        const res = await this.call('eth_getLogs', [
          {
            fromBlock: '0x' + s.toString(16),
            toBlock: '0x' + e.toString(16),
            topics: [topic0],
          },
        ]);
        out.push(...res);
      } catch (err) {
        if (chunkSize <= 100) throw err;
        out.push(...(await this.logs(s, e, topic0, Math.floor(chunkSize / 2))));
      }
    }
    return out;
  }
}
