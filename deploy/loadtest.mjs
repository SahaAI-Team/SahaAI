/**
 * Tiny free load test (no k6 needed): N concurrent clients hit the stack through nginx and
 * we report latency percentiles, errors and how requests were spread across replicas.
 *
 *   node deploy/loadtest.mjs                         # 2000 requests, 50 concurrent, health endpoint
 *   node deploy/loadtest.mjs --url=http://localhost:8080/api/v1/workers --n=1000 --c=25
 */
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=") ?? d;
const url = arg("url", "http://localhost:8080/api/v1/healthcheck");
const total = Number(arg("n", 2000));
const conc = Number(arg("c", 50));

const lat = [];
const byReplica = new Map();
const statuses = new Map();
let sent = 0;
const t0 = performance.now();
const worker = async () => {
  while (sent < total) {
    sent++;
    const s = performance.now();
    try {
      const r = await fetch(url);
      const body = await r.json().catch(() => null);
      lat.push(performance.now() - s);
      statuses.set(r.status, (statuses.get(r.status) ?? 0) + 1);
      const who = body?.data?.instance ?? r.headers.get("x-served-by") ?? "?";
      byReplica.set(who, (byReplica.get(who) ?? 0) + 1);
    } catch {
      statuses.set("network-error", (statuses.get("network-error") ?? 0) + 1);
    }
  }
};
await Promise.all(Array.from({ length: conc }, worker));
const secs = (performance.now() - t0) / 1000;
lat.sort((a, b) => a - b);
const p = (q) => lat[Math.min(lat.length - 1, Math.floor(q * lat.length))]?.toFixed(1);
console.log(`${total} requests, ${conc} concurrent, ${secs.toFixed(1)} s -> ${(total / secs).toFixed(0)} req/s`);
console.log(`latency ms: p50 ${p(0.5)}  p95 ${p(0.95)}  p99 ${p(0.99)}`);
console.log("status codes:", Object.fromEntries(statuses));
console.log("served by:", Object.fromEntries(byReplica));
