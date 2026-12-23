// Local only. Many people at once: each signs in, gives a job, and reads their account.
const base = process.env.BASE ?? "http://localhost:5173";
if (!base.includes("localhost")) throw new Error("Run this only against your own computer.");
const PEOPLE = Number(process.argv[2] ?? 100);
const times = {};
let failed = 0;
async function call(name, method, path, cookie, body) {
  const start = performance.now();
  const response = await fetch(`${base}/api${path}`, { method, headers: { origin: base, "content-type": "application/json", cookie }, ...(body && { body: JSON.stringify(body) }) });
  await response.arrayBuffer();
  (times[name] ??= []).push(performance.now() - start);
  if (!response.ok) {
    failed++;
    (globalThis.why ??= {})[`${name} ${response.status}`] = (globalThis.why[`${name} ${response.status}`] ?? 0) + 1;
  }
  return response;
}
const start = performance.now();
await Promise.all(
  Array.from({ length: PEOPLE }, async () => {
    const cookie = (await call("sign in", "POST", "/guest", "", {})).headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; ");
    await call("40-event job", "POST", "/assistant", cookie, { request: "Clean up my calendar" });
    for (let i = 0; i < 5; i++) await call("read account", "GET", "/view", cookie);
  }),
);
console.log(globalThis.why ?? "");
const at = (list, share) => list.sort((a, b) => a - b)[Math.floor(list.length * share)].toFixed(0);
console.log(`${PEOPLE} people, ${Object.values(times).flat().length} requests, ${failed} failed, ${((performance.now() - start) / 1000).toFixed(1)} s`);
for (const [name, list] of Object.entries(times)) console.log(`${name.padEnd(14)} middle ${at(list, 0.5)} ms   slowest 5% over ${at(list, 0.95)} ms`);
