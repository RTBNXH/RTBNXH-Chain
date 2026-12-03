// WebSocket check: subscribe to newHeads on the local RTBNXH instance and
// record at least 3 block numbers, then exit. Node >= 22 global WebSocket.
const url = process.env.WS_URL || "ws://127.0.0.1:8547";
const ws = new WebSocket(url);
const blocks = [];
const timer = setTimeout(() => { console.error("TIMEOUT waiting for 3 blocks"); process.exit(1); }, 20000);
ws.addEventListener("open", () => {
  ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_subscribe", params: ["newHeads"] }));
});
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id === 1) { console.log("subscription id:", msg.result); return; }
  if (msg.method === "eth_subscription") {
    const n = parseInt(msg.params.result.number, 16);
    blocks.push(n);
    console.log("newHead block:", n);
    if (blocks.length >= 3) {
      clearTimeout(timer);
      console.log("WS_BLOCKS=" + blocks.join(","));
      ws.close();
      process.exit(0);
    }
  }
});
ws.addEventListener("error", (e) => { console.error("WS error", e.message || e); process.exit(1); });
