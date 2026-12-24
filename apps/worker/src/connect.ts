import { AuthorizationError, CimdFetchError, type ConsentDescription } from "@cloudflare/workers-oauth-provider";
import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { api, COOKIE } from "./api";
import { createSession, recall, userFor } from "./auth";
import { type Env, ledgerOf } from "./env";
import { hash, token } from "./seal";

const STATE = "__Host-takeback-handoff";
const safe = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const page = (title: string, inner: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safe(title)}</title><style>
:root{color-scheme:light}*{box-sizing:border-box;margin:0}body{min-height:100vh;display:grid;place-items:center;padding:20px;background:#123c36;color:#1a2228;font:17px/1.5 system-ui,sans-serif}
main{width:min(30rem,100%);background:#f6f9fa;border-radius:20px;padding:28px;display:grid;gap:16px}h1{font-size:1.5rem;line-height:1.2;text-wrap:balance}.warn{background:#fbe3ea;padding:12px 14px;border-radius:12px}
form{display:flex;gap:10px;flex-wrap:wrap}button{flex:1 1 9rem;min-height:48px;border-radius:12px;border:2px solid #123c36;background:none;color:#123c36;font:inherit;font-weight:650;cursor:pointer}button.go{background:#123c36;color:#fff}button:focus-visible{outline:3px solid #e2557b;outline-offset:3px}</style></head><body><main>${inner}</main></body></html>`;

function consent(details: ConsentDescription, handle: string, name: string): string {
  const client = safe(details.clientName);
  return page(
    `Connect ${details.clientName}`,
    `<h1>Let ${client} use your apps through Takeback?</h1>
<p>It can see and use the apps you connected. Risky actions still wait for you, and you can disconnect it at any time.</p>
<p>${details.clientDomain ? `Published by <strong>${safe(details.clientDomain)}</strong>.` : "This app registered itself, so its name isn't verified."} Access goes to <strong>${safe(details.redirectHost)}</strong>. You are signed in as <strong>${safe(name)}</strong>.</p>
${details.redirectIsLoopback ? '<p class="warn"><strong>This gives access to a program on your computer.</strong> Continue only if you just started this yourself.</p>' : ""}
<form method="post"><input type="hidden" name="handle" value="${safe(handle)}"><button name="decision" value="deny">Don't allow</button><button class="go" name="decision" value="approve">Allow</button></form>`,
  );
}

/** Everything that isn't the gateway: the API, live updates, and the page that connects an assistant. */
export const site = new Hono<{ Bindings: Env }>();
site.route("/", api);

site.get("/live", async (c) => {
  if (c.req.header("origin") !== c.env.PUBLIC_ORIGIN) return c.text("Not allowed.", 403);
  const { user_id, value } = await recall(c.env, c.req.query("ticket") ?? "").catch(() => ({ user_id: null, value: "" }));
  if (!user_id || value !== "live") return c.text("This ticket has expired.", 403);
  return ledgerOf(c.env, user_id).fetch(c.req.raw);
});

const failed = (error: unknown): Response => {
  if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
  if (error instanceof AuthorizationError || error instanceof CimdFetchError)
    return new Response(page("Couldn't connect", `<h1>This connection couldn't be started</h1><p>${safe(error instanceof AuthorizationError ? error.description : "The assistant's details could not be checked.")} Go back to your assistant and try again.</p>`), {
      status: 400,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  throw error;
};

site.get("/authorize", async (c) => {
  try {
    const oauth = c.env.OAUTH_PROVIDER;
    const request = await oauth.parseAuthRequest(c.req.raw);
    const user = await userFor(c.env, getCookie(c, COOKIE));
    if (!user) {
      // Sign-in lives on the main site. Go there, and come back with a one-time code tied to this browser.
      const state = token();
      setCookie(c, STATE, state, { path: "/", secure: true, httpOnly: true, sameSite: "Lax", maxAge: 900 });
      const url = new URL(c.req.url);
      return c.redirect(`${c.env.PUBLIC_ORIGIN}/app/connect?${new URLSearchParams({ state, back: `${url.origin}/authorize/enter`, next: url.pathname + url.search })}`);
    }
    const details = await oauth.describeConsent(request);
    const { headers, handle } = await oauth.beginConsent(request);
    headers.set("content-type", "text/html; charset=utf-8");
    return new Response(consent(details, handle, user.name), { headers });
  } catch (error) {
    return failed(error);
  }
});

site.get("/authorize/enter", async (c) => {
  const { code = "", next = "/" } = c.req.query();
  const state = getCookie(c, STATE);
  const found = await recall(c.env, code).catch(() => null);
  if (!state || !found?.user_id || hash(found.value) !== hash(`handoff:${state}`) || !next.startsWith("/authorize?")) return c.html(page("Try again", "<h1>That took too long</h1><p>Go back to your assistant and connect again.</p>"), 400);
  setCookie(c, COOKIE, await createSession(c.env, found.user_id), { path: "/", secure: true, httpOnly: true, sameSite: "Lax", maxAge: 86_400 });
  return c.redirect(next);
});

site.post("/authorize", async (c) => {
  try {
    const user = await userFor(c.env, getCookie(c, COOKIE));
    if (!user) return c.html(page("Try again", "<h1>You were signed out</h1><p>Go back to your assistant and connect again.</p>"), 400);
    const oauth = c.env.OAUTH_PROVIDER;
    const form = await c.req.raw.clone().formData();
    const handle = String(form.get("handle"));
    if (form.get("decision") !== "approve") return new Response(null, { status: 302, headers: (await oauth.denyConsent(c.req.raw, handle)).headers });
    const approved = await oauth.approveConsent(c.req.raw, handle);
    const { clientName } = await oauth.describeConsent(approved.request);
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: user.id,
      metadata: { name: clientName },
      scope: approved.request.scope,
      props: { userId: user.id, agent: clientName.slice(0, 60) },
    });
    // The code reads "user:grant:secret". Keeping the grant here lets it be listed and revoked at once.
    const grant = new URL(redirectTo).searchParams.get("code")?.split(":")[1];
    if (grant) await c.env.DB.prepare("INSERT OR IGNORE INTO assistants (grant_id, user_id, name, created) VALUES (?, ?, ?, ?)").bind(grant, user.id, clientName.slice(0, 60), Date.now()).run();
    approved.headers.set("location", redirectTo);
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (error) {
    return failed(error);
  }
});

site.get("/", (c) => c.redirect(c.env.PUBLIC_ORIGIN));
