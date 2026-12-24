import type { Env } from "./env";

const API = "https://api.github.com";
const HEADERS = { accept: "application/vnd.github+json", "user-agent": "takeback", "x-github-api-version": "2022-11-28" };
const url64 = (data: ArrayBuffer | Uint8Array | string) =>
  btoa(typeof data === "string" ? data : String.fromCharCode(...new Uint8Array(data)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export const hasGithubApp = (env: Env) => !!(env.GITHUB_APP_ID && env.GITHUB_APP_KEY && env.GITHUB_APP_SLUG);

/** A ten-minute pass that proves a request comes from our GitHub App. */
async function appPass(env: Env): Promise<string> {
  const der = Uint8Array.from(atob(env.GITHUB_APP_KEY!.replace(/-----[^-]+-----|\s/g, "")), (char) => char.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  // Issued a minute early, because GitHub's clock and ours can differ.
  const body = `${url64(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${url64(JSON.stringify({ iat: now - 60, exp: now + 540, iss: env.GITHUB_APP_ID }))}`;
  return `${body}.${url64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(body)))}`;
}

async function github<T>(path: string, auth: string, method = "GET"): Promise<T> {
  const response = await fetch(`${API}${path}`, { method, headers: { ...HEADERS, authorization: `Bearer ${auth}` }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path.split("/").slice(0, 3).join("/")}`);
  return (await response.json()) as T;
}

/** A token for one installation. It lasts an hour and only reaches the repositories the person chose. */
export async function installationToken(env: Env, installation: number): Promise<{ token: string; expires: number }> {
  const { token, expires_at } = await github<{ token: string; expires_at: string }>(`/app/installations/${installation}/access_tokens`, await appPass(env), "POST");
  return { token, expires: Date.parse(expires_at) };
}

export async function installationAccount(env: Env, installation: number): Promise<string> {
  const { account } = await github<{ account: { login: string } }>(`/app/installations/${installation}`, await appPass(env));
  return account.login;
}

/** Only true when the person who signed in to GitHub can see this installation, so nobody can claim someone else's. */
export async function canUse(userToken: string, installation: number): Promise<boolean> {
  for (let page = 1; page <= 5; page++) {
    const { installations } = await github<{ installations: { id: number }[] }>(`/user/installations?per_page=100&page=${page}`, userToken);
    if (installations.some((entry) => entry.id === installation)) return true;
    if (installations.length < 100) return false;
  }
  return false;
}

export async function userToken(env: Env, code: string, redirect: string): Promise<string> {
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.GITHUB_ID!, client_secret: env.GITHUB_SECRET!, code, redirect_uri: redirect }),
  });
  const { access_token } = (await response.json()) as { access_token?: string };
  if (!access_token) throw new Error("GitHub didn't finish the sign-in.");
  return access_token;
}

/** Checks GitHub's signature on a change notice, in constant time. */
export async function signedByGithub(env: Env, body: string, signature: string | undefined): Promise<boolean> {
  if (!env.GITHUB_WEBHOOK_SECRET || !signature?.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.GITHUB_WEBHOOK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const given = signature.slice(7);
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  const bytes = Uint8Array.from(given.match(/../g)!, (pair) => Number.parseInt(pair, 16));
  return crypto.subtle.verify("HMAC", key, bytes, new TextEncoder().encode(body));
}

export interface Outside {
  app: string;
  what: string;
  by: string;
  at: number;
  link?: string;
}

const ISSUE_VERBS: Record<string, string> = { opened: "opened", edited: "edited", closed: "closed", reopened: "reopened", labeled: "labelled", unlabeled: "removed a label from", deleted: "deleted", transferred: "moved" };

/** Turns a GitHub notice into one plain line, or nothing when it isn't a change worth showing. */
export function describeNotice(event: string, payload: Record<string, unknown>): Outside | null {
  const repo = (payload.repository as { full_name?: string } | undefined)?.full_name ?? "a repository";
  const by = (payload.sender as { login?: string; type?: string } | undefined) ?? {};
  // Our own changes come back as notices too. They are already in the history.
  if (by.type === "Bot") return null;
  const at = Date.now();
  const who = by.login ?? "someone";
  if (event === "issues") {
    const verb = ISSUE_VERBS[String(payload.action)];
    if (!verb) return null;
    const issue = payload.issue as { number: number; title: string; html_url: string };
    return { app: "github", what: `${verb} issue #${issue.number} "${issue.title}" in ${repo}`, by: who, at, link: issue.html_url };
  }
  if (event === "issue_comment") {
    const issue = payload.issue as { number: number };
    return { app: "github", what: `${payload.action} a comment on #${issue.number} in ${repo}`, by: who, at, link: (payload.comment as { html_url?: string })?.html_url };
  }
  if (event === "push") {
    const commits = (payload.commits as unknown[] | undefined)?.length ?? 0;
    const branch = String(payload.ref ?? "").replace("refs/heads/", "");
    return { app: "github", what: `pushed ${commits} commit${commits === 1 ? "" : "s"} to ${branch} in ${repo}`, by: who, at, link: payload.compare as string | undefined };
  }
  if (event === "create" || event === "delete") return { app: "github", what: `${event === "create" ? "created" : "deleted"} ${payload.ref_type} ${payload.ref} in ${repo}`, by: who, at };
  return null;
}
