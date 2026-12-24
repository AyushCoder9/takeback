import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { deleteAccount } from "./api";
import { site } from "./connect";
import type { Env } from "./env";
import { type Grant, gateway } from "./mcp";
import { asSeen } from "./seen";

export { Ledger } from "./ledger";

const IDLE_GUEST = 14 * 86_400_000;
const providers = new Map<string, OAuthProvider<Env>>();

function providerFor(origin: string): OAuthProvider<Env> {
  let provider = providers.get(origin);
  if (!provider) {
    provider = new OAuthProvider<Env>({
      apiRoute: "/mcp",
      apiHandler: { fetch: (request, env, ctx) => gateway(env, (ctx as unknown as { props: Grant }).props).fetch(request) },
      defaultHandler: { fetch: (request, env, ctx) => site.fetch(request, env, ctx) },
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/token",
      clientRegistrationEndpoint: "/register",
      clientIdMetadataDocumentEnabled: true,
      scopesSupported: ["apps", "offline_access"],
      requiredScopes: ["apps"],
      resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin] },
    });
    providers.set(origin, provider);
  }
  return provider;
}

export default {
  fetch(request, env, ctx) {
    const seen = asSeen(request, env);
    return providerFor(new URL(seen.url).origin).fetch(seen, env, ctx);
  },
  /** Once a day: remove guests who never came back, and anything past its date. */
  async scheduled(_event, env, ctx) {
    const now = Date.now();
    const { results } = await env.DB.prepare("SELECT id FROM users WHERE guest = 1 AND seen < ? LIMIT 20")
      .bind(now - IDLE_GUEST)
      .all<{ id: string }>();
    ctx.waitUntil(
      Promise.all([
        ...results.map(({ id }) => deleteAccount(env, id)),
        env.DB.batch(["sessions", "challenges", "invites"].map((table) => env.DB.prepare(`DELETE FROM ${table} WHERE expires < ?`).bind(now))),
        env.DB.prepare("DELETE FROM usage WHERE day < ? OR (what LIKE 'guest:%' AND day < ?)")
          .bind(new Date(now - 90 * 86_400_000).toISOString().slice(0, 10), new Date(now).toISOString().slice(0, 10))
          .run(),
      ]),
    );
  },
} satisfies ExportedHandler<Env>;
