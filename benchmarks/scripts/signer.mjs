// Pure-JS secp256k1 ECDSA signer (BigInt, Jacobian coordinates) + RLP +
// EIP-155 legacy transaction signing. Zero dependencies except Keccak-256,
// imported read-only from the reference indexer's own module.
// Purpose: benchmark client-side signing cost honestly (no native libs).
import { createHmac } from 'node:crypto';
import { keccak256 } from '../../indexer/src/keccak.js';

const P = (1n << 256n) - (1n << 32n) - 977n;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const GX = 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n;
const GY = 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n;

const mod = (a, m = P) => ((a % m) + m) % m;
function modPow(base, exp, m) {
  let r = 1n; base = mod(base, m);
  while (exp > 0n) { if (exp & 1n) r = (r * base) % m; base = (base * base) % m; exp >>= 1n; }
  return r;
}
const modInv = (a, m = P) => modPow(a, m - 2n, m);

// Jacobian point ops (a=0 curve)
function jacDouble([X, Y, Z]) {
  if (Z === 0n || Y === 0n) return [0n, 1n, 0n];
  const Y2 = mod(Y * Y), S = mod(4n * X * Y2), M = mod(3n * X * X);
  const X3 = mod(M * M - 2n * S);
  const Y3 = mod(M * (S - X3) - 8n * Y2 * Y2);
  const Z3 = mod(2n * Y * Z);
  return [X3, Y3, Z3];
}
function jacAdd([X1, Y1, Z1], [X2, Y2, Z2]) {
  if (Z1 === 0n) return [X2, Y2, Z2];
  if (Z2 === 0n) return [X1, Y1, Z1];
  const Z1Z1 = mod(Z1 * Z1), Z2Z2 = mod(Z2 * Z2);
  const U1 = mod(X1 * Z2Z2), U2 = mod(X2 * Z1Z1);
  const S1 = mod(Y1 * Z2 * Z2Z2), S2 = mod(Y2 * Z1 * Z1Z1);
  if (U1 === U2) return S1 === S2 ? jacDouble([X1, Y1, Z1]) : [0n, 1n, 0n];
  const H = mod(U2 - U1), R = mod(S2 - S1);
  const H2 = mod(H * H), H3 = mod(H * H2), U1H2 = mod(U1 * H2);
  const X3 = mod(R * R - H3 - 2n * U1H2);
  const Y3 = mod(R * (U1H2 - X3) - S1 * H3);
  const Z3 = mod(H * Z1 * Z2);
  return [X3, Y3, Z3];
}
function jacMul(k, point = [GX, GY, 1n]) {
  let r = [0n, 1n, 0n], add = point;
  k = mod(k, N);
  while (k > 0n) { if (k & 1n) r = jacAdd(r, add); add = jacDouble(add); k >>= 1n; }
  return r;
}
function toAffine([X, Y, Z]) {
  if (Z === 0n) return null;
  const zi = modInv(Z), zi2 = mod(zi * zi);
  return [mod(X * zi2), mod(Y * zi2 * zi)];
}
export function privToAddress(privHex) {
  const d = BigInt(privHex);
  const [x, y] = toAffine(jacMul(d));
  const pub = Buffer.concat([Buffer.from(x.toString(16).padStart(64, '0'), 'hex'), Buffer.from(y.toString(16).padStart(64, '0'), 'hex')]);
  const h = keccak256(pub);
  return '0x' + Buffer.from(h.slice(-20)).toString('hex');
}
function hmac(key, data) { return createHmac('sha256', key).update(data).digest(); }
// RFC 6979 deterministic k
function signHash(hashBuf, privHex) {
  const d = BigInt(privHex);
  const z = mod(BigInt('0x' + hashBuf.toString('hex')), N);
  const bx = Buffer.from(d.toString(16).padStart(64, '0'), 'hex');
  const bh = Buffer.from(mod(BigInt('0x' + hashBuf.toString('hex')), N).toString(16).padStart(64, '0'), 'hex');
  let V = Buffer.alloc(32, 1), K = Buffer.alloc(32, 0);
  K = hmac(K, Buffer.concat([V, Buffer.from([0]), bx, bh]));
  V = hmac(K, V);
  K = hmac(K, Buffer.concat([V, Buffer.from([1]), bx, bh]));
  V = hmac(K, V);
  while (true) {
    V = hmac(K, V);
    const k = BigInt('0x' + V.toString('hex'));
    if (k >= 1n && k < N) {
      const [Rx, Ry] = toAffine(jacMul(k));
      const r = mod(Rx, N);
      if (r !== 0n) {
        const s0 = mod(modInv(k, N) * mod(z + r * d, N), N);
        if (s0 !== 0n) {
          let s = s0, parity = Number(Ry & 1n);
          if (s > N / 2n) { s = N - s; parity ^= 1; } // low-s (EIP-2)
          return { r, s, parity };
        }
      }
    }
    K = hmac(K, Buffer.concat([V, Buffer.from([0])]));
    V = hmac(K, V);
  }
}
// RLP
function rlpEncode(item) {
  if (Array.isArray(item)) {
    const payload = Buffer.concat(item.map(rlpEncode));
    return Buffer.concat([rlpLen(payload.length, 0xc0), payload]);
  }
  const buf = Buffer.isBuffer(item) ? item : Buffer.from(item.replace(/^0x/, ''), 'hex');
  if (buf.length === 1 && buf[0] < 0x80) return buf;
  return Buffer.concat([rlpLen(buf.length, 0x80), buf]);
}
function rlpLen(len, offset) {
  if (len < 56) return Buffer.from([offset + len]);
  const lb = [];
  let l = len; while (l > 0) { lb.unshift(l & 0xff); l >>= 8; }
  return Buffer.from([offset + 55 + lb.length, ...lb]);
}
const bigToBuf = (v) => { if (v === 0n) return Buffer.alloc(0); let h = v.toString(16); if (h.length % 2) h = '0' + h; return Buffer.from(h, 'hex'); };
const addrBuf = (a) => Buffer.from(a.replace(/^0x/, ''), 'hex');
const dataBuf = (d) => Buffer.isBuffer(d) ? d : Buffer.from(d.replace(/^0x/, ''), 'hex');

export function signLegacyTx({ privKey, nonce, gasPrice, gasLimit, to, value = 0n, data = '0x', chainId }) {
  const fields = [bigToBuf(BigInt(nonce)), bigToBuf(BigInt(gasPrice)), bigToBuf(BigInt(gasLimit)), addrBuf(to), bigToBuf(BigInt(value)), dataBuf(data), bigToBuf(BigInt(chainId)), Buffer.alloc(0), Buffer.alloc(0)];
  const hash = keccak256(rlpEncode(fields));
  const { r, s, parity } = signHash(hash, privKey);
  const v = BigInt(chainId) * 2n + 35n + BigInt(parity);
  const signed = [...fields.slice(0, 6), bigToBuf(v), bigToBuf(r), bigToBuf(s)];
  const raw = rlpEncode(signed);
  const txHash = keccak256(raw);
  return { raw: '0x' + raw.toString('hex'), hash: '0x' + Buffer.from(txHash).toString('hex') };
}
export { keccak256 };
