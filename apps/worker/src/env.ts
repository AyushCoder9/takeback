import type { DurableObject } from "cloudflare:workers";
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { Ledger } from "./ledger";

export interface Env {
  LEDGER: DurableObjectNamespace<Ledger>;
  DB: D1Database;
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  /** Where people see the product. Sign-in, cookies and passkeys are tied to it. */
  PUBLIC_ORIGIN: string;
  /** 32 random bytes in hex. Protects every stored detail. */
  MASTER_KEY: string;
  ADMIN_TOKEN?: string;
  /** Only for local tests, which all come from one address. */
  GUESTS_PER_ADDRESS?: string;
  /** Present when Workers AI is switched on. */
  AI?: { run(model: string, input: unknown): Promise<unknown> };
  VAPID_PUBLIC?: string;
  VAPID_PRIVATE?: string;
  /** The GitHub App. Its client ID and secret also sign people in. */
  GITHUB_APP_ID?: string;
  GITHUB_APP_SLUG?: string;
  GITHUB_APP_KEY?: string;
  GITHUB_WEBHOOK_SECRET?: string;
  GITHUB_ID?: string;
  GITHUB_SECRET?: string;
  /** Google's AI-agent client, for Calendar, Gmail and Drive through Google's MCP servers. */
  GOOGLE_AGENT_ID?: string;
  GOOGLE_AGENT_SECRET?: string;
  /** The Slack app, installed with "Add to Slack". */
  SLACK_CLIENT_ID?: string;
  SLACK_CLIENT_SECRET?: string;
  SLACK_SIGNING_SECRET?: string;
  GOOGLE_ID?: string;
  GOOGLE_SECRET?: string;
}

/** The ledger as other code sees it. The platform's own type can't describe free-form JSON. */
export type LedgerApi = Omit<Ledger, keyof DurableObject> & { fetch(request: Request): Promise<Response> };
export const ledgerOf = (env: Env, owner: string) => env.LEDGER.getByName(owner) as unknown as LedgerApi;

/** Counts something for the day. Returns the new total. */
export async function count(db: D1Database, what: string, by = 1): Promise<number> {
  const row = await db.prepare("INSERT INTO usage (day, what, n) VALUES (?1, ?2, ?3) ON CONFLICT (day, what) DO UPDATE SET n = n + ?3 RETURNING n").bind(new Date().toISOString().slice(0, 10), what, by).first<{ n: number }>();
  return row?.n ?? 0;
}
