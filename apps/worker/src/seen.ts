import type { Env } from "./env";

export const BACKEND = "x-takeback-backend";

/**
 * The site passes requests through from its own address, so people and assistants only ever see that one.
 * The backend then answers as that address. Only live updates connect here directly, because the site can't pass a socket through.
 */
export function asSeen(request: Request, env: Env): Request {
  const url = new URL(request.url);
  const seen = new URL(env.PUBLIC_ORIGIN);
  const headers = new Headers(request.headers);
  headers.set(BACKEND, url.origin);
  if (request.headers.get("x-forwarded-host") === seen.host && url.pathname !== "/live") {
    url.protocol = seen.protocol;
    url.host = seen.host;
  }
  return new Request(url, { method: request.method, headers, body: request.body, redirect: "manual" });
}
