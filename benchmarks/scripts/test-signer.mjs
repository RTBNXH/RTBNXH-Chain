// Signer self-test: address derivation for Anvil accounts 0/1 + a live signed transfer.
import { privToAddress, signLegacyTx } from './signer.mjs';

const RPC = 'http://127.0.0.1:8549';
const KEYS = [
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
];
const EXPECTED = ['0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266', '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'];
for (let i = 0; i < 2; i++) {
  const a = privToAddress(KEYS[i]);
  console.log(`key${i} -> ${a} ${a === EXPECTED[i] ? 'MATCH' : 'MISMATCH expected ' + EXPECTED[i]}`);
  if (a !== EXPECTED[i]) process.exit(1);
}
async function rpc(method, params) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(method + ': ' + JSON.stringify(j.error));
  return j.result;
}
const nonce = Number(await rpc('eth_getTransactionCount', [EXPECTED[1], 'pending']));
const gasPrice = BigInt(await rpc('eth_gasPrice', []));
const { raw, hash } = signLegacyTx({ privKey: KEYS[1], nonce, gasPrice, gasLimit: 21000, to: EXPECTED[0], value: 12345n, chainId: 31337 });
const sent = await rpc('eth_sendRawTransaction', [raw]);
console.log('sent:', sent, 'locally computed:', hash, sent === hash ? 'HASH MATCH' : 'HASH MISMATCH');
for (let i = 0; i < 40; i++) {
  const rc = await rpc('eth_getTransactionReceipt', [hash]);
  if (rc) { console.log('receipt: block', Number(rc.blockNumber), 'gasUsed', Number(rc.gasUsed), 'status', rc.status); process.exit(0); }
  await new Promise((r) => setTimeout(r, 100));
}
console.log('NO RECEIPT'); process.exit(1);
