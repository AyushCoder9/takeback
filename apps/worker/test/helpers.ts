import { env as raw, SELF } from "cloudflare:test";
import type { AccountView } from "@takeback/core";
import type { Env } from "../src/env";

export const env = raw as unknown as Env;
export const HOST = "https://gate.test";
export const ORIGIN = "https://app.test";

/** A browser with cookies. */
export class Person {
  private cookies = new Map<string, string>();
  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const response = await SELF.fetch(path.startsWith("http") ? path : HOST + path, {
      redirect: "manual",
      ...init,
      headers: { origin: ORIGIN, cookie: [...this.cookies].map(([key, value]) => `${key}=${value}`).join("; "), ...(init.headers as Record<string, string>) },
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const cut = pair!.indexOf("=");
      if (/max-age=0/i.test(line)) this.cookies.delete(pair!.slice(0, cut));
      else this.cookies.set(pair!.slice(0, cut), pair!.slice(cut + 1));
    }
    return response;
  }
  async call<T = unknown>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
    const response = await this.fetch(`/api${path}`, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
    return { status: response.status, json: (await response.json()) as T };
  }
  get = <T = unknown>(path: string) => this.call<T>("GET", path);
  post = <T = unknown>(path: string, body: unknown = {}) => this.call<T>("POST", path, body);
  put = <T = unknown>(path: string, body: unknown = {}) => this.call<T>("PUT", path, body);
  view = async () => (await this.get<AccountView>("/view")).json;
  id = async () => (await this.get<{ user: { id: string } }>("/me")).json.user.id;

  static async guest(): Promise<Person> {
    const person = new Person();
    await person.post("/guest");
    return person;
  }
  /** An account that has been kept, without driving a real passkey. */
  static async member(name = "Ayesha"): Promise<Person> {
    const person = await Person.guest();
    await env.DB.prepare("UPDATE users SET guest = 0, name = ? WHERE id = ?")
      .bind(name, await person.id())
      .run();
    return person;
  }
}
