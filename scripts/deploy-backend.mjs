// Puts the backend on Cloudflare. Safe to run again: it creates only what is missing.
//   pnpm deploy:backend <account id>
// A new Cloudflare account needs its workers.dev name first: open Workers in the dashboard once.
import { execFileSync } from "node:child_process";
import { randomBytes, webcrypto } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const worker = path.join(root, "apps/worker");
const siteConfig = path.join(root, "apps/web/vercel.json");
const configFile = path.join(worker, "wrangler.production.jsonc");
const SITE = process.env.PUBLIC_ORIGIN ?? "https://takeback-roan.vercel.app";
const wrangler = (args, input) => execFileSync("npx", ["wrangler", ...args], { cwd: worker, encoding: "utf8", stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, ...(process.argv[2] && { CLOUDFLARE_ACCOUNT_ID: process.argv[2] }), WRANGLER_HIDE_BANNER: "true" }, ...(input && { input }) });
const json = (text) => JSON.parse(text.slice(text.search(/[[{]/)));

const account = (() => {
  try {
    return json(wrangler(["whoami", "--json"]));
  } catch {
    return {};
  }
})();
if (!account.accounts?.length) throw new Error("Sign in first: npx wrangler login");
// Signed in to the wrong account is an easy mistake, so the account is always named, never assumed.
const chosen = account.accounts.find(({ id }) => id === process.argv[2]);
if (!chosen) {
  console.log(`Nothing was changed. Run again with the id of the account to use:\n${account.accounts.map(({ id, name }) => `  pnpm deploy:backend ${id}   (${name})`).join("\n")}`);
  process.exit(1);
}

const databases = () => json(wrangler(["d1", "list", "--json"]));
const find = (list, key) => list.find((entry) => (entry.name ?? entry.title) === key);
if (!find(databases(), "takeback")) wrangler(["d1", "create", "takeback", "--location", "apac"]);
const spaces = () => json(wrangler(["kv", "namespace", "list"]));
if (!find(spaces(), "takeback-oauth")) wrangler(["kv", "namespace", "create", "takeback-oauth"]);

const base = JSON.parse(readFileSync(path.join(worker, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));
const config = {
  ...base,
  account_id: chosen.id,
  vars: { PUBLIC_ORIGIN: SITE },
  ai: { binding: "AI" },
  d1_databases: [{ ...base.d1_databases[0], database_id: find(databases(), "takeback").uuid }],
  kv_namespaces: [{ binding: "OAUTH_KV", id: find(spaces(), "takeback-oauth").id }],
};
writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
const use = ["--config", configFile];
wrangler(["d1", "migrations", "apply", "takeback", "--remote", ...use], "y\n");
const deployed = wrangler(["deploy", ...use]);
const url = /https:\/\/[\w.-]+\.workers\.dev/.exec(deployed)?.[0];
if (!url) throw new Error(`No address in the deploy output:\n${deployed}`);

// Losing MASTER_KEY makes every stored detail unreadable, so a copy stays on this computer.
const safe = path.join(process.env.XDG_CONFIG_HOME ?? path.join(homedir(), ".config"), "takeback-secrets.json");
const secrets = existsSync(safe) ? JSON.parse(readFileSync(safe, "utf8")) : {};
if (!secrets.MASTER_KEY) {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  Object.assign(secrets, {
    MASTER_KEY: randomBytes(32).toString("hex"),
    ADMIN_TOKEN: randomBytes(24).toString("hex"),
    VAPID_PUBLIC: Buffer.from(await webcrypto.subtle.exportKey("raw", pair.publicKey)).toString("base64url"),
    VAPID_PRIVATE: JSON.stringify(await webcrypto.subtle.exportKey("jwk", pair.privateKey)),
  });
  mkdirSync(path.dirname(safe), { recursive: true });
  writeFileSync(safe, JSON.stringify(secrets, null, 2), { mode: 0o600 });
}
const set = json(wrangler(["secret", "list", "--format", "json", ...use])).map((entry) => entry.name);
const missing = Object.fromEntries(Object.entries(secrets).filter(([name]) => !set.includes(name)));
if (set.length && missing.MASTER_KEY) throw new Error("The server has secrets but no MASTER_KEY. Stop and check before continuing.");
if (Object.keys(missing).length) wrangler(["secret", "bulk", ...use], JSON.stringify(missing));

// The site passes /api through to the backend, so the public address never changes.
const web = JSON.parse(readFileSync(siteConfig, "utf8"));
// Everything the backend answers, including the assistant's sign-in and connection, goes through the site's address.
const passed = ["/api/:path*", "/mcp", "/mcp/:path*", "/authorize", "/authorize/:path*", "/token", "/register", "/.well-known/:path*"];
web.rewrites = [...passed.map((source) => ({ source, destination: `${url}${source}` })), ...web.rewrites.filter((rule) => rule.destination === "/app.html")];
const connect = web.headers[0].headers.find((header) => header.key === "Content-Security-Policy");
connect.value = connect.value.replace(/connect-src [^;]*/, `connect-src 'self' ${url.replace("https", "wss")}`);
writeFileSync(siteConfig, `${JSON.stringify(web, null, 2)}\n`);
console.log(`Backend: ${url}\nSecrets are saved in ${safe}. Keep a copy somewhere safe.\nNow commit apps/web/vercel.json and push, so ${SITE} uses it.`);
