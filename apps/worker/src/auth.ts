import { type AuthenticationResponseJSON, generateAuthenticationOptions, generateRegistrationOptions, type RegistrationResponseJSON, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import { type Env, ledgerOf } from "./env";
import { hash, token } from "./seal";

const DAY = 86_400_000;
const SESSION = 60 * DAY;
const SOON = 5 * 60_000;

export interface User {
  id: string;
  name: string;
  guest: number;
}
/** A refusal the person can act on. */
export class AuthError extends Error {}

const site = (env: Env) => ({ rpID: new URL(env.PUBLIC_ORIGIN).hostname, origin: env.PUBLIC_ORIGIN });
const toText = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const toBytes = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

export async function createUser(env: Env, name = "Guest", guest = true): Promise<User> {
  const user = { id: crypto.randomUUID(), name, guest: guest ? 1 : 0 };
  const now = Date.now();
  await env.DB.prepare("INSERT INTO users VALUES (?, ?, ?, ?, ?)").bind(user.id, user.name, user.guest, now, now).run();
  await ledgerOf(env, user.id).start(user.id);
  return user;
}

export async function createSession(env: Env, userId: string): Promise<string> {
  const secret = token();
  await env.DB.prepare("INSERT INTO sessions VALUES (?, ?, ?)")
    .bind(hash(secret), userId, Date.now() + SESSION)
    .run();
  return secret;
}
export async function userFor(env: Env, secret: string | undefined): Promise<User | null> {
  if (!secret) return null;
  const now = Date.now();
  const row = await env.DB.prepare("SELECT users.id, users.name, users.guest, users.seen FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.hash = ? AND sessions.expires > ?").bind(hash(secret), now).first<User & { seen: number }>();
  if (!row) return null;
  if (now - row.seen > DAY) await env.DB.prepare("UPDATE users SET seen = ? WHERE id = ?").bind(now, row.id).run();
  return { id: row.id, name: row.name, guest: row.guest };
}
export const endSession = (env: Env, secret: string) => env.DB.prepare("DELETE FROM sessions WHERE hash = ?").bind(hash(secret)).run();

/** One-time values that must come back within a few minutes. */
export async function remember(env: Env, value: string, userId: string | null = null, ms = SOON): Promise<string> {
  const id = token(24);
  await env.DB.prepare("INSERT INTO challenges VALUES (?, ?, ?, ?)")
    .bind(hash(id), value, userId, Date.now() + ms)
    .run();
  return id;
}
export async function recall(env: Env, id: string): Promise<{ value: string; user_id: string | null }> {
  const row = await env.DB.prepare("DELETE FROM challenges WHERE id = ? RETURNING value, user_id, expires").bind(hash(id)).first<{ value: string; user_id: string | null; expires: number }>();
  if (!row || row.expires < Date.now()) throw new AuthError("That took too long. Try again.");
  return row;
}

// ---- passkeys ---------------------------------------------------------------------------------

export async function startPasskey(env: Env, user: User, name: string) {
  const { results } = await env.DB.prepare("SELECT id FROM passkeys WHERE user_id = ?").bind(user.id).all<{ id: string }>();
  const options = await generateRegistrationOptions({
    rpName: "Takeback",
    rpID: site(env).rpID,
    userName: name,
    userID: new TextEncoder().encode(user.id),
    attestationType: "none",
    excludeCredentials: results.map(({ id }) => ({ id })),
    authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
  });
  return { ticket: await remember(env, options.challenge, user.id), options };
}

/** Saves the passkey and, for the first one, returns a recovery code to write down. */
export async function finishPasskey(env: Env, user: User, name: string, ticket: string, response: RegistrationResponseJSON): Promise<string | null> {
  const { value, user_id } = await recall(env, ticket);
  if (user_id !== user.id) throw new AuthError("That passkey was started from another account.");
  const { rpID, origin } = site(env);
  const { verified, registrationInfo } = await verifyRegistrationResponse({ response, expectedChallenge: value, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: false });
  if (!verified || !registrationInfo) throw new AuthError("That passkey could not be confirmed.");
  const { id, publicKey, counter, transports } = registrationInfo.credential;
  await env.DB.batch([env.DB.prepare("INSERT INTO passkeys VALUES (?, ?, ?, ?, ?, ?)").bind(id, user.id, toText(publicKey), counter, JSON.stringify(transports ?? []), Date.now()), env.DB.prepare("UPDATE users SET guest = 0, name = ? WHERE id = ?").bind(name, user.id)]);
  const existing = await env.DB.prepare("SELECT 1 FROM recovery_codes WHERE user_id = ?").bind(user.id).first();
  return existing ? null : newRecoveryCode(env, user.id);
}

export async function newRecoveryCode(env: Env, userId: string): Promise<string> {
  const code = token(16).toUpperCase().match(/.{4}/g)!.join("-");
  await env.DB.batch([env.DB.prepare("DELETE FROM recovery_codes WHERE user_id = ?").bind(userId), env.DB.prepare("INSERT INTO recovery_codes VALUES (?, ?)").bind(hash(code), userId)]);
  return code;
}
/** Works once. Signs in and hands out a new code. */
export async function useRecoveryCode(env: Env, code: string): Promise<{ userId: string; next: string }> {
  const row = await env.DB.prepare("DELETE FROM recovery_codes WHERE hash = ? RETURNING user_id").bind(hash(code.trim().toUpperCase())).first<{ user_id: string }>();
  if (!row) throw new AuthError("That recovery code isn't right, or it was already used.");
  return { userId: row.user_id, next: await newRecoveryCode(env, row.user_id) };
}

export async function startSignIn(env: Env) {
  const options = await generateAuthenticationOptions({ rpID: site(env).rpID, userVerification: "preferred" });
  return { ticket: await remember(env, options.challenge), options };
}
export async function finishSignIn(env: Env, ticket: string, response: AuthenticationResponseJSON): Promise<string> {
  const { value } = await recall(env, ticket);
  const key = await env.DB.prepare("SELECT * FROM passkeys WHERE id = ?").bind(response.id).first<{ id: string; user_id: string; public_key: string; counter: number }>();
  if (!key) throw new AuthError("This passkey doesn't belong to an account here.");
  const { rpID, origin } = site(env);
  const { verified, authenticationInfo } = await verifyAuthenticationResponse({
    response,
    expectedChallenge: value,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: false,
    credential: { id: key.id, publicKey: toBytes(key.public_key), counter: key.counter },
  });
  if (!verified) throw new AuthError("That passkey could not be confirmed.");
  await env.DB.prepare("UPDATE passkeys SET counter = ? WHERE id = ?").bind(authenticationInfo.newCounter, key.id).run();
  return key.user_id;
}

// ---- signing in with Google or GitHub, when their keys are set ------------------------------------

type Provider = "github" | "google";
const SITES = {
  github: { authorize: "https://github.com/login/oauth/authorize", token: "https://github.com/login/oauth/access_token", scope: "read:user" },
  google: { authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", scope: "openid profile" },
};
const keysFor = (env: Env, provider: Provider) => (provider === "github" ? [env.GITHUB_ID, env.GITHUB_SECRET] : [env.GOOGLE_ID, env.GOOGLE_SECRET]);
export const providers = (env: Env) => (["google", "github"] as const).filter((provider) => keysFor(env, provider).every(Boolean));
const returnTo = (env: Env, provider: Provider) => `${env.PUBLIC_ORIGIN}/api/auth/${provider}/callback`;
const s256 = async (text: string) =>
  toText(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export async function startProvider(env: Env, provider: Provider, user: User | null) {
  const verifier = token(32);
  const state = await remember(env, `${provider}:${verifier}`, user?.id ?? null, 10 * 60_000);
  const url = new URL(SITES[provider].authorize);
  url.search = new URLSearchParams({ client_id: keysFor(env, provider)[0]!, redirect_uri: returnTo(env, provider), response_type: "code", scope: SITES[provider].scope, state, code_challenge: await s256(verifier), code_challenge_method: "S256" }).toString();
  return { url: url.toString(), state };
}

export async function finishProvider(env: Env, provider: Provider, code: string, state: string): Promise<string> {
  const { value, user_id } = await recall(env, state);
  const [startedWith, verifier] = value.split(":");
  if (startedWith !== provider) throw new AuthError("That sign-in didn't match. Try again.");
  const [id, secret] = keysFor(env, provider);
  const reply = await fetch(SITES[provider].token, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id!, client_secret: secret!, code, redirect_uri: returnTo(env, provider), grant_type: "authorization_code", code_verifier: verifier! }),
  });
  const { access_token } = (await reply.json()) as { access_token?: string };
  if (!access_token) throw new AuthError("The sign-in was not completed. Try again.");
  const who = (await (await fetch(provider === "github" ? "https://api.github.com/user" : "https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${access_token}`, "user-agent": "takeback" } })).json()) as { id?: number; sub?: string; login?: string; name?: string };
  const subject = String(provider === "github" ? (who.id ?? "") : (who.sub ?? ""));
  if (!subject) throw new AuthError("The sign-in was not completed. Try again.");
  const known = await env.DB.prepare("SELECT user_id FROM identities WHERE provider = ? AND subject = ?").bind(provider, subject).first<{ user_id: string }>();
  if (known) return known.user_id;
  const name = who.name ?? who.login ?? "You";
  const userId = user_id ?? (await createUser(env, name, false)).id;
  await env.DB.batch([env.DB.prepare("INSERT INTO identities VALUES (?, ?, ?)").bind(provider, subject, userId), env.DB.prepare("UPDATE users SET guest = 0, name = CASE guest WHEN 1 THEN ? ELSE name END WHERE id = ?").bind(name, userId)]);
  return userId;
}
