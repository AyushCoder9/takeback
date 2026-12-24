import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import type { Rule, SavedTest } from "@takeback/core";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import * as z from "zod";
import { AuthError, createSession, createUser, endSession, finishPasskey, finishProvider, finishSignIn, newRecoveryCode, providers, recall, remember, startPasskey, startProvider, startSignIn, type User, useRecoveryCode, userFor } from "./auth";
import { count, type Env, ledgerOf } from "./env";
import { canUse, describeNotice, hasGithubApp, signedByGithub, userToken } from "./github";
import type { Answer } from "./ledger";
import { isPushService } from "./push";
import { hash, token } from "./seal";
import { describeSlack, hasSlackApp, SLACK_SCOPES, signedBySlack, slackInstall } from "./slack";

type App = { Bindings: Env; Variables: { user: User } };
type C = Context<App>;
export const COOKIE = "__Host-takeback";
const NEW_ACCOUNTS_A_DAY = 3_000;
/** Generous, because whole mobile networks can share one address. */
const NEW_ACCOUNTS_EACH = 60;

class Problem extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 429 | 502,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
const STATUS: Record<string, 400 | 403 | 404 | 409 | 502> = { not_found: 404, changed: 409, not_allowed: 403, invalid: 400, wrong_state: 409, app_error: 502 };
async function give<T>(answer: Promise<Answer<T>>): Promise<T> {
  const result = await answer;
  if (!result.ok) throw new Problem(STATUS[result.code] ?? 400, result.code, result.message);
  return result.value;
}
async function body<T extends z.ZodType>(c: C, schema: T): Promise<z.infer<T>> {
  const result = schema.safeParse(await c.req.json().catch(() => null));
  if (result.success) return result.data;
  const issue = result.error.issues[0]!;
  throw new Problem(400, "invalid", `${issue.path.join(".") || "Request"}: ${issue.message}`);
}

const id = z.string().min(1).max(200);
const who = z.string().trim().min(1).max(200);
const app = z.string().min(1).max(40);
const minor = z.int().positive().max(1e12);
const currency = z.string().length(3).toUpperCase();
export const rule: z.ZodType<Rule> = z.discriminatedUnion("kind", [
  z.object({ id, kind: z.literal("never"), app, tool: z.string().max(80).optional() }),
  z.object({ id, kind: z.literal("ask"), app, tool: z.string().max(80).optional() }),
  z.object({ id, kind: z.literal("ask_over"), amount: minor, currency }),
  z.object({ id, kind: z.literal("budget"), amount: minor, currency, per: z.enum(["day", "month"]) }),
  z.object({ id, kind: z.literal("protect"), place: who }),
  z.object({ id, kind: z.literal("people"), who, then: z.enum(["ask", "never"]) }),
  z.object({ id, kind: z.literal("trust"), who }),
  z.object({ id, kind: z.literal("wait"), app, seconds: z.int().min(0).max(86_400) }),
  z.object({ id, kind: z.literal("quiet"), from: z.int().min(0).max(1439), to: z.int().min(0).max(1439), offset: z.int().min(-840).max(840) }),
  z.object({ id, kind: z.literal("second_person"), about: z.enum(["money", "outside", "everything"]), who: id, name: who }),
]);
const rules = z.array(rule).max(100);

const signIn = async (c: C, userId: string) => setCookie(c, COOKIE, await createSession(c.env, userId), { path: "/", secure: true, httpOnly: true, sameSite: "Lax", maxAge: 60 * 86_400 });
const ledger = (c: C, owner = c.get("user").id) => ledgerOf(c.env, owner);

export const api = new Hono<App>().basePath("/api");

api.onError((error, c) => {
  if (error instanceof Problem) return c.json({ code: error.code, message: error.message }, error.status);
  if (error instanceof AuthError) return c.json({ code: "sign_in", message: error.message }, 400);
  console.error("api", error.message);
  return c.json({ code: "server_error", message: "Something went wrong on our side. Try again." }, 500);
});
api.notFound((c) => c.json({ code: "not_found", message: "No such route." }, 404));

// ---- change notices from apps -------------------------------------------------------------------------

api.post("/webhooks/github", async (c) => {
  const raw = await c.req.text();
  if (!(await signedByGithub(c.env, raw, c.req.header("x-hub-signature-256")))) return c.json({ code: "signature", message: "Not signed by GitHub." }, 401);
  const event = c.req.header("x-github-event") ?? "";
  const payload = JSON.parse(raw) as Record<string, unknown>;
  const installation = (payload.installation as { id?: number } | undefined)?.id;
  if (!installation) return c.json({ ok: true });
  const { results } = await c.env.DB.prepare("SELECT user_id FROM github_installations WHERE installation_id = ?").bind(installation).all<{ user_id: string }>();
  if (event === "installation" && payload.action === "deleted") {
    await Promise.all(
      results.map(async ({ user_id }) => {
        const secret = await give(ledgerOf(c.env, user_id).connectedTo("github"));
        if (secret && "installation" in secret && secret.installation === installation) await give(ledgerOf(c.env, user_id).removeConnection("github"));
      }),
    );
    await c.env.DB.prepare("DELETE FROM github_installations WHERE installation_id = ?").bind(installation).run();
    return c.json({ ok: true });
  }
  const note = describeNotice(event, payload);
  if (note) await Promise.all(results.map(({ user_id }) => give(ledgerOf(c.env, user_id).noteOutside(note))));
  return c.json({ ok: true });
});

api.post("/webhooks/slack", async (c) => {
  const raw = await c.req.text();
  if (!(await signedBySlack(c.env, raw, c.req.header("x-slack-request-timestamp"), c.req.header("x-slack-signature")))) return c.json({ code: "signature", message: "Not signed by Slack." }, 401);
  const payload = JSON.parse(raw) as { type: string; challenge?: string; team_id?: string; event?: Record<string, unknown> };
  if (payload.type === "url_verification") return c.json({ challenge: payload.challenge });
  const note = payload.event && describeSlack(payload.event);
  if (note && payload.team_id) {
    const { results } = await c.env.DB.prepare("SELECT user_id FROM slack_teams WHERE team_id = ?").bind(payload.team_id).all<{ user_id: string }>();
    await Promise.all(results.map(({ user_id }) => give(ledgerOf(c.env, user_id).noteOutside(note))));
  }
  return c.json({ ok: true });
});

api.use(async (c, next) => {
  // Changes only count when they come from our own pages.
  if (c.req.method !== "GET" && c.req.header("origin") !== c.env.PUBLIC_ORIGIN) throw new Problem(403, "origin", "This request didn't come from Takeback.");
  await next();
  c.header("cache-control", "no-store");
  c.header("x-content-type-options", "nosniff");
});

// ---- open to everyone ---------------------------------------------------------------------------

api.get("/health", (c) => c.json({ ok: true, service: "takeback" }));
api.get("/status", async (c) => {
  const started = Date.now();
  const checks = { accounts: false, ledger: false };
  await Promise.all([
    c.env.DB.prepare("SELECT 1")
      .first()
      .then(() => (checks.accounts = true))
      .catch(() => undefined),
    ledgerOf(c.env, "status-check")
      .start("")
      .then(() => (checks.ledger = true))
      .catch(() => undefined),
  ]);
  return c.json({ ok: Object.values(checks).every(Boolean), checks, ms: Date.now() - started });
});
api.get("/admin", async (c) => {
  const given = c.req.header("authorization")?.replace("Bearer ", "") ?? "";
  if (!c.env.ADMIN_TOKEN || hash(given) !== hash(c.env.ADMIN_TOKEN)) throw new Problem(404, "not_found", "No such route.");
  const [people, usage] = await c.env.DB.batch([c.env.DB.prepare("SELECT COUNT(*) AS all_accounts, SUM(guest) AS guests, SUM(seen > ?) AS active_today FROM users").bind(Date.now() - 86_400_000), c.env.DB.prepare("SELECT * FROM usage ORDER BY day DESC LIMIT 60")]);
  return c.json({ people: people!.results[0], usage: usage!.results });
});

api.get("/me", async (c) => {
  const user = await userFor(c.env, getCookie(c, COOKIE));
  return c.json({
    user: user && { id: user.id, name: user.name, guest: !!user.guest },
    providers: providers(c.env),
    pushKey: c.env.VAPID_PUBLIC ?? null,
    mcp: `${new URL(c.req.url).origin}/mcp`,
    installs: [...(hasGithubApp(c.env) ? ["github"] : []), ...(c.env.GOOGLE_AGENT_ID && c.env.GOOGLE_AGENT_SECRET ? ["google"] : []), ...(hasSlackApp(c.env) ? ["slack"] : [])],
  });
});
api.post("/guest", async (c) => {
  if (await userFor(c.env, getCookie(c, COOKIE))) return c.json({ ok: true });
  const address = c.req.header("x-vercel-forwarded-for") ?? c.req.header("cf-connecting-ip") ?? "unknown";
  if ((await count(c.env.DB, `guest:${hash(address).slice(0, 16)}`)) > Number(c.env.GUESTS_PER_ADDRESS ?? NEW_ACCOUNTS_EACH) || (await count(c.env.DB, "guests")) > NEW_ACCOUNTS_A_DAY) throw new Problem(429, "busy", "Too many new accounts today. The demo on the home page still works.");
  await signIn(c, (await createUser(c.env)).id);
  return c.json({ ok: true });
});
api.post("/signin/start", async (c) => c.json(await startSignIn(c.env)));
api.post("/signin/finish", async (c) => {
  const { ticket, response } = await body(c, z.object({ ticket: id, response: z.looseObject({ id: z.string() }) }));
  await signIn(c, await finishSignIn(c.env, ticket, response as unknown as AuthenticationResponseJSON));
  return c.json({ ok: true });
});
api.post("/signin/recover", async (c) => {
  if ((await count(c.env.DB, "recoveries")) > 500) throw new Problem(429, "busy", "Too many tries today. Try again tomorrow.");
  const { userId, next } = await useRecoveryCode(c.env, (await body(c, z.object({ code: z.string().max(100) }))).code);
  await signIn(c, userId);
  return c.json({ code: next });
});
api.get("/auth/:provider{github|google}", async (c) => {
  const provider = c.req.param("provider") as "github" | "google";
  if (!providers(c.env).includes(provider)) throw new Problem(404, "not_found", "That sign-in isn't available yet.");
  const { url, state } = await startProvider(c.env, provider, await userFor(c.env, getCookie(c, COOKIE)));
  setCookie(c, "__Host-takeback-state", state, { path: "/", secure: true, httpOnly: true, sameSite: "Lax", maxAge: 600 });
  return c.redirect(url);
});
api.get("/auth/:provider{github|google}/callback", async (c) => {
  const { code = "", state = "" } = c.req.query();
  if (!state || state !== getCookie(c, "__Host-takeback-state")) return c.redirect(`${c.env.PUBLIC_ORIGIN}/app?problem=signin`);
  deleteCookie(c, "__Host-takeback-state", { path: "/", secure: true });
  try {
    await signIn(c, await finishProvider(c.env, c.req.param("provider") as "github" | "google", code, state));
    return c.redirect(`${c.env.PUBLIC_ORIGIN}/app`);
  } catch (error) {
    if (error instanceof AuthError) return c.redirect(`${c.env.PUBLIC_ORIGIN}/app?problem=signin`);
    throw error;
  }
});

// ---- signed in ------------------------------------------------------------------------------------

api.use(async (c, next) => {
  const user = await userFor(c.env, getCookie(c, COOKIE));
  if (!user) throw new Problem(401, "signed_out", "Sign in first.");
  c.set("user", user);
  await next();
});

api.post("/signout", async (c) => {
  await endSession(c.env, getCookie(c, COOKIE)!);
  deleteCookie(c, COOKIE, { path: "/", secure: true });
  return c.json({ ok: true });
});
api.post("/passkeys/start", async (c) => c.json(await startPasskey(c.env, c.get("user"), (await body(c, z.object({ name: who }))).name)));
api.post("/passkeys/finish", async (c) => {
  const { ticket, name, response } = await body(c, z.object({ ticket: id, name: who, response: z.looseObject({ id: z.string() }) }));
  return c.json({ code: await finishPasskey(c.env, c.get("user"), name, ticket, response as unknown as RegistrationResponseJSON) });
});
api.post("/recovery", async (c) => {
  if (c.get("user").guest) throw new Problem(400, "invalid", "Add a passkey first.");
  return c.json({ code: await newRecoveryCode(c.env, c.get("user").id) });
});

api.get("/live", async (c) => c.json({ url: `${(c.req.header("x-takeback-backend") ?? new URL(c.req.url).origin).replace(/^http/, "ws")}/live?ticket=${await remember(c.env, "live", c.get("user").id, 60_000)}` }));
api.get("/view", async (c) => c.json(await give(ledger(c).view())));
api.get("/actions", async (c) => {
  const query = z.object({ before: z.coerce.number().int().optional(), run: z.string().max(300).optional(), app: app.optional() }).safeParse(c.req.query());
  return c.json(await give(ledger(c).list(query.data ?? {})));
});
api.get("/actions/:id", async (c) => c.json(await give(ledger(c).details(c.req.param("id")))));
api.get("/actions/:id/trace", async (c) => c.json(await give(ledger(c).traceOf(c.req.param("id")))));
const decision = z.object({ approve: z.boolean(), hash: z.string().length(64), args: z.record(z.string(), z.json()).optional() });
api.post("/actions/:id/decision", async (c) => {
  const { args, ...choice } = await body(c, decision);
  return c.json(await give(ledger(c).decide(c.req.param("id"), { ...choice, by: c.get("user").id, ...(args && { args }) })));
});

const undo = z.object({ actions: z.array(id).min(1).max(500), dependents: z.boolean().default(false) });
api.post("/undo/plan", async (c) => {
  const { actions, dependents } = await body(c, undo);
  return c.json(await give(ledger(c).plan(actions, dependents)));
});
api.post("/undo", async (c) => {
  const { actions, dependents, hash: seen } = await body(c, undo.extend({ hash: z.string().length(64) }));
  return c.json(await give(ledger(c).undo(actions, seen, c.get("user").id, dependents)));
});

api.put("/settings", async (c) => {
  const change = await body(c, z.object({ rules, learn: z.boolean(), keepDays: z.int().min(1).max(365) }).partial());
  if (change.rules) {
    const wanted = change.rules.flatMap((entry) => (entry.kind === "second_person" ? [entry.who] : []));
    const members = await c.env.DB.prepare("SELECT member_id FROM members WHERE owner_id = ?").bind(c.get("user").id).all<{ member_id: string }>();
    if (wanted.some((member) => !members.results.some((row) => row.member_id === member))) throw new Problem(400, "invalid", "Choose someone who has accepted your invitation.");
  }
  return c.json(await give(ledger(c).configure(change as Parameters<ReturnType<typeof ledger>["configure"]>[0])));
});
api.post("/freeze", async (c) => c.json(await give(ledger(c).freeze((await body(c, z.object({ frozen: z.boolean() }))).frozen))));
api.post("/forget", async (c) => {
  const { tool, audience } = await body(c, z.object({ tool: z.string().max(80), audience: z.enum(["you", "team", "outside"]) }));
  return c.json(await give(ledger(c).forget(tool, audience)));
});
api.post("/ask", async (c) => {
  const { question, offset } = await body(c, z.object({ question: z.string().trim().min(1).max(500), offset: z.int().min(-840).max(840).default(0) }));
  return c.json(await give(ledger(c).ask(question, offset)));
});
api.post("/assistant", async (c) => c.json({ text: await give(ledger(c).assist((await body(c, z.object({ request: z.string().trim().min(1).max(2_000) }))).request)) }));
api.put("/model", async (c) => c.json(await give(ledger(c).setModel((await body(c, z.object({ model: z.object({ provider: z.string().max(40), key: z.string().trim().min(8).max(400) }).nullable() }))).model))));

// ---- apps and assistants ----------------------------------------------------------------------------

api.put("/apps/:app/connection", async (c) => {
  if (c.get("user").guest) throw new Problem(403, "guest", "Keep this account first, then connect real apps.");
  const secret = await body(c, z.union([z.object({ token: z.string().trim().min(10).max(500) }), z.object({ id: z.string().trim().min(10).max(200), secret: z.string().trim().min(10).max(200) })]));
  return c.json({ who: await give(ledger(c).addConnection(c.req.param("app"), secret)) });
});
// GitHub: install the app on chosen repositories, then prove it's yours by signing in to GitHub once.
const githubBack = (env: Env) => `${env.PUBLIC_ORIGIN}/api/apps/github/callback`;
api.get("/apps/github/install", async (c) => {
  if (!hasGithubApp(c.env)) throw new Problem(404, "not_found", "GitHub isn't set up on this server.");
  if (c.get("user").guest) return c.redirect(`${c.env.PUBLIC_ORIGIN}/app/apps?problem=keep`);
  return c.redirect(`https://github.com/apps/${c.env.GITHUB_APP_SLUG}/installations/new`);
});
api.get("/apps/github/installed", async (c) => {
  const installation = Number(c.req.query("installation_id"));
  if (!hasGithubApp(c.env) || !Number.isSafeInteger(installation) || installation <= 0) return c.redirect(`${c.env.PUBLIC_ORIGIN}/app/apps?problem=github`);
  const state = await remember(c.env, `github-install:${installation}`, c.get("user").id, 10 * 60_000);
  return c.redirect(`https://github.com/login/oauth/authorize?${new URLSearchParams({ client_id: c.env.GITHUB_ID!, redirect_uri: githubBack(c.env), state })}`);
});
api.get("/apps/github/callback", async (c) => {
  const fail = () => c.redirect(`${c.env.PUBLIC_ORIGIN}/app/apps?problem=github`);
  try {
    const { value, user_id } = await recall(c.env, c.req.query("state") ?? "");
    const installation = Number(value.replace("github-install:", ""));
    if (!value.startsWith("github-install:") || user_id !== c.get("user").id) return fail();
    if (!(await canUse(await userToken(c.env, c.req.query("code") ?? "", githubBack(c.env)), installation))) return fail();
    await give(ledger(c).addConnection("github", { installation }));
    await c.env.DB.prepare("INSERT OR IGNORE INTO github_installations VALUES (?, ?)").bind(installation, user_id).run();
    return c.redirect(`${c.env.PUBLIC_ORIGIN}/app/apps?connected=github`);
  } catch (error) {
    console.error("github install", (error as Error).message);
    return fail();
  }
});
// Google: one sign-in grants Calendar, Gmail and Drive, used through Google's own MCP servers.
const GOOGLE_SCOPES: Record<string, string[]> = {
  gcal: ["calendar.calendarlist.readonly", "calendar.events.freebusy", "calendar.events.readonly", "calendar.events"],
  gmail: ["gmail.readonly", "gmail.compose", "gmail.modify"],
  gdrive: ["drive.readonly", "drive.file"],
};
const googleBack = (env: Env) => `${env.PUBLIC_ORIGIN}/api/apps/google/callback`;
const s256 = async (text: string) =>
  btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
api.get("/apps/google/install", async (c) => {
  if (!c.env.GOOGLE_AGENT_ID) throw new Problem(404, "not_found", "Google isn't set up on this server.");
  if (c.get("user").guest) return c.redirect(`${c.env.PUBLIC_ORIGIN}/app/apps?problem=keep`);
  const verifier = token(32);
  const state = await remember(c.env, `google-connect:${verifier}`, c.get("user").id, 10 * 60_000);
  const scope = [
    "openid",
    "email",
    ...Object.values(GOOGLE_SCOPES)
      .flat()
      .map((name) => `https://www.googleapis.com/auth/${name}`),
  ].join(" ");
  return c.redirect(
    `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: c.env.GOOGLE_AGENT_ID, redirect_uri: googleBack(c.env), response_type: "code", scope, access_type: "offline", prompt: "consent", include_granted_scopes: "true", state, code_challenge: await s256(verifier), code_challenge_method: "S256" })}`,
  );
});
api.get("/apps/google/callback", async (c) => {
  const fail = () => c.redirect(`${c.env.PUBLIC_ORIGIN}/app/apps?problem=google`);
  try {
    const { value, user_id } = await recall(c.env, c.req.query("state") ?? "");
    if (!value.startsWith("google-connect:") || user_id !== c.get("user").id || !c.req.query("code")) return fail();
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code: c.req.query("code")!, redirect_uri: googleBack(c.env), client_id: c.env.GOOGLE_AGENT_ID!, client_secret: c.env.GOOGLE_AGENT_SECRET!, code_verifier: value.slice("google-connect:".length) }),
    });
    const reply = (await response.json()) as { refresh_token?: string; scope?: string };
    if (!reply.refresh_token) return fail();
    // People can untick some of the boxes. Only the apps they fully allowed are connected.
    const granted = new Set((reply.scope ?? "").split(" ").map((scope) => scope.replace("https://www.googleapis.com/auth/", "")));
    const apps = Object.entries(GOOGLE_SCOPES).filter(([, needed]) => needed.every((name) => granted.has(name)));
    if (!apps.length) return fail();
    for (const [app] of apps) await give(ledger(c).addConnection(app, { google: reply.refresh_token }));
    return c.redirect(`${c.env.PUBLIC_ORIGIN}/app/apps?connected=google`);
  } catch (error) {
    console.error("google connect", (error as Error).message);
    return fail();
  }
});
// Slack: "Add to Slack" installs our app in a workspace and hands back a bot token.
const slackBack = (env: Env) => `${env.PUBLIC_ORIGIN}/api/apps/slack/callback`;
api.get("/apps/slack/install", async (c) => {
  if (!hasSlackApp(c.env)) throw new Problem(404, "not_found", "Slack isn't set up on this server.");
  if (c.get("user").guest) return c.redirect(`${c.env.PUBLIC_ORIGIN}/app/apps?problem=keep`);
  const state = await remember(c.env, "slack-connect", c.get("user").id, 10 * 60_000);
  return c.redirect(`https://slack.com/oauth/v2/authorize?${new URLSearchParams({ client_id: c.env.SLACK_CLIENT_ID!, scope: SLACK_SCOPES.join(","), redirect_uri: slackBack(c.env), state })}`);
});
api.get("/apps/slack/callback", async (c) => {
  const fail = () => c.redirect(`${c.env.PUBLIC_ORIGIN}/app/apps?problem=slack`);
  try {
    const { value, user_id } = await recall(c.env, c.req.query("state") ?? "");
    if (value !== "slack-connect" || user_id !== c.get("user").id || !c.req.query("code")) return fail();
    const { token: bot, team } = await slackInstall(c.env, c.req.query("code")!, slackBack(c.env));
    await give(ledger(c).addConnection("slack", { token: bot }));
    await c.env.DB.prepare("INSERT OR IGNORE INTO slack_teams VALUES (?, ?)").bind(team, user_id).run();
    return c.redirect(`${c.env.PUBLIC_ORIGIN}/app/apps?connected=slack`);
  } catch (error) {
    console.error("slack connect", (error as Error).message);
    return fail();
  }
});
api.get("/apps/outside", async (c) => c.json(await give(ledger(c).outsideChanges())));

api.delete("/apps/:app/connection", async (c) => c.json(await give(ledger(c).removeConnection(c.req.param("app")))));
api.put("/apps/:app", async (c) => c.json(await give(ledger(c).switchApp(c.req.param("app"), (await body(c, z.object({ on: z.boolean() }))).on))));
api.get("/practice", async (c) => c.json(await give(ledger(c).practiceItems())));
api.post("/practice/reset", async (c) => c.json(await give(ledger(c).resetPractice())));
api.post("/practice/edit", async (c) => {
  const { ref, change } = await body(c, z.object({ ref: z.object({ app, kind: app, id: z.string().max(500) }), change: z.record(z.string().max(40), z.json()) }));
  return c.json(await give(ledger(c).editPractice(ref, change)));
});
api.get("/assistants", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT grant_id AS id, name, created AS since FROM assistants WHERE user_id = ? ORDER BY created DESC").bind(c.get("user").id).all<{ id: string; name: string; since: number }>();
  return c.json(results);
});
api.delete("/assistants/:id", async (c) => {
  const user = c.get("user").id;
  await c.env.OAUTH_PROVIDER.revokeGrant(c.req.param("id"), user);
  await c.env.DB.prepare("DELETE FROM assistants WHERE grant_id = ? AND user_id = ?").bind(c.req.param("id"), user).run();
  return c.json({ ok: true });
});
/** Lets the assistant sign-in page know who this is, when it opens on a different address from the site. */
api.post("/handoff", async (c) => {
  const { state } = await body(c, z.object({ state: z.string().length(64) }));
  return c.json({ code: await remember(c.env, `handoff:${state}`, c.get("user").id, 60_000) });
});

// ---- people -------------------------------------------------------------------------------------------

api.get("/people", async (c) => {
  const me = c.get("user").id;
  const [mine, theirs] = await c.env.DB.batch<{ id: string; name: string }>([
    c.env.DB.prepare("SELECT users.id, users.name FROM members JOIN users ON users.id = member_id WHERE owner_id = ?").bind(me),
    c.env.DB.prepare("SELECT users.id, users.name FROM members JOIN users ON users.id = owner_id WHERE member_id = ?").bind(me),
  ]);
  return c.json({ approvers: mine!.results, approvesFor: theirs!.results });
});
api.post("/people/invite", async (c) => {
  if (c.get("user").guest) throw new Problem(403, "guest", "Keep this account first, then invite people.");
  const code = token(16);
  await c.env.DB.prepare("INSERT INTO invites VALUES (?, ?, ?)")
    .bind(hash(code), c.get("user").id, Date.now() + 7 * 86_400_000)
    .run();
  return c.json({ url: `${c.env.PUBLIC_ORIGIN}/app/join/${code}` });
});
api.get("/people/invite/:code", async (c) => {
  const row = await c.env.DB.prepare("SELECT users.name FROM invites JOIN users ON users.id = owner_id WHERE hash = ? AND expires > ?")
    .bind(hash(c.req.param("code")), Date.now())
    .first<{ name: string }>();
  if (!row) throw new Problem(404, "not_found", "This invitation has expired or was already used.");
  return c.json(row);
});
api.post("/people/join", async (c) => {
  const user = c.get("user");
  if (user.guest) throw new Problem(403, "guest", "Keep this account first, so your approvals stay yours.");
  const { code } = await body(c, z.object({ code: z.string().max(100) }));
  const invite = await c.env.DB.prepare("SELECT owner_id FROM invites WHERE hash = ? AND expires > ?").bind(hash(code), Date.now()).first<{ owner_id: string }>();
  if (!invite) throw new Problem(404, "not_found", "This invitation has expired or was already used.");
  if (invite.owner_id === user.id) throw new Problem(400, "invalid", "This is your own invitation. Send it to someone else.");
  await c.env.DB.batch([c.env.DB.prepare("INSERT OR IGNORE INTO members VALUES (?, ?, ?)").bind(invite.owner_id, user.id, Date.now()), c.env.DB.prepare("DELETE FROM invites WHERE hash = ?").bind(hash(code))]);
  return c.json({ ok: true });
});
api.delete("/people/:id", async (c) => {
  const [me, other] = [c.get("user").id, c.req.param("id")];
  await c.env.DB.prepare("DELETE FROM members WHERE (owner_id = ?1 AND member_id = ?2) OR (owner_id = ?2 AND member_id = ?1)").bind(me, other).run();
  // A rule that waits for someone who has left would block everything it covers.
  for (const [owner, gone] of [
    [me, other],
    [other, me],
  ] as const) {
    const view = await ledgerOf(c.env, owner).view();
    if (view.ok && view.value.settings.rules.some((entry) => entry.kind === "second_person" && entry.who === gone)) await give(ledgerOf(c.env, owner).configure({ rules: view.value.settings.rules.filter((entry) => entry.kind !== "second_person" || entry.who !== gone) }));
  }
  return c.json({ ok: true });
});

const approvesFor = async (c: C) => (await c.env.DB.prepare("SELECT users.id, users.name FROM members JOIN users ON users.id = owner_id WHERE member_id = ? LIMIT 20").bind(c.get("user").id).all<{ id: string; name: string }>()).results;
/** Only what this person was asked to approve. They never see the rest of the account. */
api.get("/shared", async (c) => {
  const me = c.get("user").id;
  const lists = await Promise.all(
    (await approvesFor(c)).map(async (owner) => {
      const actions = await give(ledger(c, owner.id).list({ status: ["asking"] }));
      return actions.filter((action) => action.decision.needs === me).map((action) => ({ owner, action }));
    }),
  );
  return c.json(lists.flat());
});
api.post("/shared/:owner/:id/decision", async (c) => {
  const [me, owner] = [c.get("user").id, c.req.param("owner")];
  const { approve, hash: seen } = await body(c, decision);
  if (!(await approvesFor(c)).some((entry) => entry.id === owner)) throw new Problem(404, "not_found", "There is no such action.");
  const mine = (await give(ledger(c, owner).list({ status: ["asking"] }))).find((action) => action.id === c.req.param("id") && action.decision.needs === me);
  if (!mine) throw new Problem(404, "not_found", "There is no such action.");
  return c.json(await give(ledger(c, owner).decide(mine.id, { approve, hash: seen, by: me })));
});

api.put("/push", async (c) => {
  const { endpoint } = await body(c, z.object({ endpoint: z.url().max(1_000) }));
  if (!isPushService(endpoint)) throw new Problem(400, "invalid", "This browser's notification service isn't supported.");
  await c.env.DB.prepare("INSERT OR REPLACE INTO push_subscriptions VALUES (?, ?, ?)").bind(endpoint, c.get("user").id, Date.now()).run();
  return c.json({ ok: true });
});
api.post("/push/remove", async (c) => {
  const { endpoint } = await body(c, z.object({ endpoint: z.string().max(1_000) }));
  await c.env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?").bind(endpoint, c.get("user").id).run();
  return c.json({ ok: true });
});

// ---- developers and data --------------------------------------------------------------------------------

api.put("/tests/:id", async (c) => c.json(await give(ledger(c).saveTest(c.req.param("id"), (await body(c, z.object({ expect: z.enum(["allow", "hold", "ask", "block"]) }))).expect as SavedTest["expect"]))));
api.delete("/tests/:id", async (c) => c.json(await give(ledger(c).removeTest(c.req.param("id")))));
api.post("/replay", async (c) => {
  const wanted = await body(c, z.object({ run: z.string().max(300), rules }));
  return c.json(await give(ledger(c).replay(wanted.run, wanted.rules as Rule[])));
});
api.get("/export", async (c) => {
  c.header("content-disposition", 'attachment; filename="takeback-export.json"');
  return c.json(await give(ledger(c).exportAll()));
});
api.delete("/account", async (c) => {
  await deleteAccount(c.env, c.get("user").id);
  deleteCookie(c, COOKIE, { path: "/", secure: true });
  return c.json({ ok: true });
});

export async function deleteAccount(env: Env, userId: string): Promise<void> {
  const oauth = env.OAUTH_PROVIDER;
  const { results } = await env.DB.prepare("SELECT grant_id FROM assistants WHERE user_id = ?").bind(userId).all<{ grant_id: string }>();
  const grants = new Set([...results.map((row) => row.grant_id), ...(oauth ? (await oauth.listUserGrants(userId)).items.map((grant) => grant.id) : [])]);
  if (oauth) for (const grant of grants) await oauth.revokeGrant(grant, userId);
  // The object ends itself once empty, which reaches us as an error.
  await ledgerOf(env, userId)
    .destroy()
    .catch(() => undefined);
  await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId).run();
}
