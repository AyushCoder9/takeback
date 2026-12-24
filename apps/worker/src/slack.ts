import type { Env } from "./env";
import type { Outside } from "./github";

export const SLACK_SCOPES = ["channels:read", "channels:history", "chat:write", "chat:write.public"];
export const hasSlackApp = (env: Env) => !!(env.SLACK_CLIENT_ID && env.SLACK_CLIENT_SECRET && env.SLACK_SIGNING_SECRET);

/** Slack signs `v0:timestamp:body`. Old timestamps are refused, so a recorded notice can't be replayed. */
export async function signedBySlack(env: Env, body: string, timestamp: string | undefined, signature: string | undefined, now = Date.now()): Promise<boolean> {
  if (!env.SLACK_SIGNING_SECRET || !timestamp || !signature?.startsWith("v0=")) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  const given = signature.slice(3);
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SLACK_SIGNING_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify(
    "HMAC",
    key,
    Uint8Array.from(given.match(/../g)!, (pair) => Number.parseInt(pair, 16)),
    new TextEncoder().encode(`v0:${timestamp}:${body}`),
  );
}

/** A person editing or deleting a message in Slack itself. Bots, including ours, are left out. */
export function describeSlack(event: Record<string, unknown>): Outside | null {
  if (event.type !== "message" || event.bot_id) return null;
  const channel = `<#${String(event.channel ?? "")}>`;
  const at = Date.now();
  if (event.subtype === "message_changed") {
    const message = (event.message ?? {}) as { user?: string; bot_id?: string };
    if (message.bot_id) return null;
    return { app: "slack", what: `edited a message in ${channel}`, by: message.user ?? "someone", at };
  }
  if (event.subtype === "message_deleted") return { app: "slack", what: `deleted a message in ${channel}`, by: "someone", at };
  return null;
}

export async function slackInstall(env: Env, code: string, redirect: string): Promise<{ token: string; team: string }> {
  const response = await fetch("https://slack.com/api/oauth.v2.access", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.SLACK_CLIENT_ID!, client_secret: env.SLACK_CLIENT_SECRET!, code, redirect_uri: redirect }),
  });
  const reply = (await response.json()) as { ok: boolean; access_token?: string; team?: { id: string }; error?: string };
  if (!reply.ok || !reply.access_token || !reply.team) throw new Error(`Slack didn't finish: ${reply.error ?? response.status}`);
  return { token: reply.access_token, team: reply.team.id };
}
