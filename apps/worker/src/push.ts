import type { Env } from "./env";

const url64 = (data: ArrayBuffer | Uint8Array | string) =>
  btoa(typeof data === "string" ? data : String.fromCharCode(...new Uint8Array(data as ArrayBuffer)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

async function vapid(env: Env, endpoint: string): Promise<string> {
  const key = await crypto.subtle.importKey("jwk", JSON.parse(env.VAPID_PRIVATE!) as JsonWebKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.PUBLIC_ORIGIN };
  const body = `${url64(JSON.stringify({ typ: "JWT", alg: "ES256" }))}.${url64(JSON.stringify(claims))}`;
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(body));
  return `vapid t=${body}.${url64(signature)}, k=${env.VAPID_PUBLIC}`;
}

/** Real push services only, so a subscription can't be used to make us call other servers. */
export const isPushService = (endpoint: string) => {
  try {
    const { protocol, hostname } = new URL(endpoint);
    return protocol === "https:" && /(^|\.)(googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/.test(hostname);
  } catch {
    return false;
  }
};

/**
 * Nudges every device of one person. The message is empty on purpose: the device then asks us what
 * is waiting, so no detail ever passes through the push service.
 */
export async function sendPush(env: Env, userId: string): Promise<void> {
  if (!env.VAPID_PRIVATE || !env.VAPID_PUBLIC) return;
  const { results } = await env.DB.prepare("SELECT endpoint FROM push_subscriptions WHERE user_id = ?").bind(userId).all<{ endpoint: string }>();
  await Promise.allSettled(
    results.map(async ({ endpoint }) => {
      const response = await fetch(endpoint, { method: "POST", headers: { authorization: await vapid(env, endpoint), ttl: "3600", urgency: "high", topic: "waiting" }, signal: AbortSignal.timeout(10_000) });
      if (response.status === 404 || response.status === 410) await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).run();
    }),
  );
}
