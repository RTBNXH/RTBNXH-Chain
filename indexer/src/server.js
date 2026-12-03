// Tiny HTTP API over the indexer DB (node:http, no dependencies).
//   GET /inscriptions?offset=0&limit=50
//   GET /inscription/:n
//   GET /address/:addr/inscriptions
//   GET /stats
//   GET /content/:n        (bonus: raw inscription bytes with stored MIME)

import { createServer } from 'node:http';
import { computeStats } from './stats.js';

const shape = (r) => ({
  number: r.number,
  id: r.id,
  sha256: r.sha256,
  block: r.block,
  tx_index: r.tx_index,
  creator: r.creator,
  initial_owner: r.initial_owner,
  owner: r.owner,
  mime: r.mime,
  kind: r.kind,
  base64: !!r.base64,
  size: r.calldata_bytes, // calldata bytes — matches Ordihood's API "size"
  content_size: r.content_bytes,
  name: r.name,
  parent: r.parent,
  traits: r.traits,
  params_raw: r.params_raw,
  transfers: r.transfer_count,
  json_op: r.json_op ? JSON.parse(r.json_op) : null,
});

// F-03 containment for inscribed content: inscriptions are arbitrary
// user bytes (HTML apps, SVG, …) served under their inscribed MIME type
// from this API's origin. The sandbox CSP makes the response inert as a
// document on this origin (no scripts, no forms, no navigation of the
// top page), nosniff stops MIME confusion, and the referrer policy
// keeps API URLs out of outbound referers. The inscribed MIME type
// itself is preserved — clients (and the platform's sandboxed iframes,
// which load the bytes as data: URIs) need it.
export const CONTENT_SECURITY_HEADERS = {
  'content-security-policy': "default-src 'none'; sandbox",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

export function serve(db, port, meta = null) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (code, obj, type = 'application/json') => {
      res.writeHead(code, { 'content-type': type, 'x-content-type-options': 'nosniff' });
      res.end(type === 'application/json' ? JSON.stringify(obj) : obj);
    };
    try {
      if (url.pathname === '/inscriptions') {
        const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0);
        const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get('limit') || '50', 10) || 50));
        const total = db.prepare('SELECT COUNT(*) AS n FROM inscriptions').get().n;
        const items = db
          .prepare('SELECT * FROM inscriptions ORDER BY number LIMIT ? OFFSET ?')
          .all(limit, offset)
          .map(shape);
        return send(200, { total, offset, limit, items });
      }
      let m;
      if ((m = url.pathname.match(/^\/inscription\/(\d+)$/))) {
        const row = db.prepare('SELECT * FROM inscriptions WHERE number = ?').get(+m[1]);
        if (!row) return send(404, { error: 'no such inscription' });
        const transfers = db
          .prepare('SELECT from_addr, to_addr, block, tx_index, log_index, tx_hash, via FROM transfers WHERE number = ? ORDER BY block, tx_index, COALESCE(log_index, -1)')
          .all(+m[1]);
        return send(200, { ...shape(row), transfers });
      }
      if ((m = url.pathname.match(/^\/address\/(0x[0-9a-fA-F]{40})\/inscriptions$/))) {
        const addr = m[1].toLowerCase();
        const items = db
          .prepare('SELECT * FROM inscriptions WHERE owner = ? ORDER BY number')
          .all(addr)
          .map(shape);
        return send(200, { address: addr, total: items.length, items });
      }
      if ((m = url.pathname.match(/^\/content\/(\d+)$/))) {
        const row = db.prepare('SELECT * FROM inscriptions WHERE number = ?').get(+m[1]);
        const content = db.prepare('SELECT data FROM content WHERE number = ?').get(+m[1]);
        if (!row || !content) return send(404, { error: 'no such inscription' });
        res.writeHead(200, {
          'content-type': row.mime || 'application/octet-stream',
          'x-inscription-number': String(row.number),
          ...CONTENT_SECURITY_HEADERS,
        });
        return res.end(content.data);
      }
      if (url.pathname === '/stats') return send(200, computeStats(db));
      return send(404, { error: 'not found', routes: ['/inscriptions', '/inscription/:n', '/address/:addr/inscriptions', '/content/:n', '/stats'] });
    } catch (e) {
      return send(500, { error: String(e?.message || e) });
    }
  });
  server.listen(port, () =>
    console.log(
      `indexer API listening on :${port}` +
        (meta?.chainId ? ` (chain ${meta.chainId}, ${meta.namespace} rules)` : '')
    )
  );
  return server;
}
