import { SELF } from "cloudflare:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import { HOST, ORIGIN, Person } from "./helpers";

const verifier = "v".repeat(64);
const redirect = "https://assistant.test/callback";
const challenge = async () =>
  btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/** Goes through the real sign-in: register, hand over from the main site, agree, swap the code. */
async function connect(person: Person, name = "Claude"): Promise<string> {
  const registered = await SELF.fetch(`${HOST}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: name, redirect_uris: [redirect], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"] }) });
  const { client_id } = (await registered.json()) as { client_id: string };
  const query = new URLSearchParams({ response_type: "code", client_id, redirect_uri: redirect, scope: "apps offline_access", state: "s", code_challenge: await challenge(), code_challenge_method: "S256", resource: `${HOST}/mcp` });

  // The assistant's window has no session on the gateway's address yet.
  const browser = new Person();
  const first = await browser.fetch(`/authorize?${query}`);
  const away = new URL(first.headers.get("location")!);
  expect(away.origin + away.pathname).toBe(`${ORIGIN}/app/connect`);
  const { json } = await person.post<{ code: string }>("/handoff", { state: away.searchParams.get("state") });
  const enter = `/authorize/enter?${new URLSearchParams({ code: json.code, next: away.searchParams.get("next")! })}`;
  expect((await new Person().fetch(enter)).status).toBe(400);
  const again = await person.post<{ code: string }>("/handoff", { state: away.searchParams.get("state") });
  const back = await browser.fetch(`/authorize/enter?${new URLSearchParams({ code: again.json.code, next: away.searchParams.get("next")! })}`);
  const consent = await browser.fetch(back.headers.get("location")!);
  const html = await consent.text();
  expect(html).toContain("assistant.test");
  const handle = /name="handle" value="([^"]+)"/.exec(html)![1]!;
  const agreed = await browser.fetch(`/authorize?${query}`, { method: "POST", headers: { origin: HOST, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ handle, decision: "approve" }).toString() });
  const code = new URL(agreed.headers.get("location")!).searchParams.get("code")!;
  const swapped = await SELF.fetch(`${HOST}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, client_id, redirect_uri: redirect, code_verifier: verifier, resource: `${HOST}/mcp` }) });
  return ((await swapped.json()) as { access_token: string }).access_token;
}

async function assistant(token: string, version: "new" | "old" = "old") {
  const client = new Client({ name: "test", version: "1" }, version === "new" ? ({ versionNegotiation: { mode: "auto" } } as never) : {});
  await client.connect(new StreamableHTTPClientTransport(new URL(`${HOST}/mcp`), { fetch: (url, init) => SELF.fetch(url as string, init as RequestInit) as never, requestInit: { headers: { authorization: `Bearer ${token}` } } }) as never);
  return client;
}
const words = (result: unknown) => (result as { content: { text: string }[] }).content[0]!.text;

describe("the gateway", () => {
  for (const version of ["old", "new"] as const) {
    it(`serves ${version} clients: allow, hold, check, and ask to undo`, async () => {
      const person = await Person.guest();
      const client = await assistant(await connect(person), version);
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(["calendar_update_event", "mail_send", "takeback_check"]));
      expect(tools.find((tool) => tool.name === "calendar_list_events")!.annotations!.readOnlyHint).toBe(true);

      const events = JSON.parse(words(await client.callTool({ name: "calendar_list_events", arguments: { query: "Gym" } }))) as { id: string }[];
      expect(words(await client.callTool({ name: "calendar_update_event", arguments: { id: events[0]!.id, title: "Swim" } }))).toContain("ok");
      const sent = words(await client.callTool({ name: "mail_send", arguments: { to: ["sam@example.com"], subject: "Hi", body: "Hello" } }));
      expect(sent).toMatch(/^Held, not done yet\..*unless the person stops it/);
      const heldId = /Action ID: (\S+)/.exec(sent)![1]!;
      expect(words(await client.callTool({ name: "takeback_check", arguments: { id: heldId } }))).toContain("Held");

      const recent = JSON.parse(words(await client.callTool({ name: "takeback_recent", arguments: {} }))) as { id: string; summary: string }[];
      const rename = recent.find((action) => action.summary.includes("Gym"))!;
      expect(words(await client.callTool({ name: "takeback_ask_undo", arguments: { actions: [rename.id] } }))).toContain("Waiting for the person");
      const asked = (await person.view()).waiting.find((action) => action.app === "takeback")!;
      expect(asked).toMatchObject({ agent: "Claude", summary: 'Undo: Change "Gym"' });
      await person.post(`/actions/${asked.id}/decision`, { approve: true, hash: asked.hash });
      expect(words(await client.callTool({ name: "takeback_check", arguments: { id: rename.id } }))).toContain("then the person undid it");
      const wrong = await client.callTool({ name: "calendar_update_event", arguments: { id: 7 } });
      expect(wrong.isError).toBe(true);
    });
  }

  it("hides one assistant's actions from another, and cuts access when disconnected", async () => {
    const person = await Person.guest();
    const [one, two] = [await assistant(await connect(person, "One")), await assistant(await connect(person, "Two"))];
    await one.callTool({ name: "files_write", arguments: { path: "a.txt", content: "x" } });
    const mine = JSON.parse(words(await one.callTool({ name: "takeback_recent", arguments: {} }))) as { id: string }[];
    expect(mine).toHaveLength(1);
    expect(words(await two.callTool({ name: "takeback_check", arguments: { id: mine[0]!.id } }))).toBe("There is no such action.");
    const { json } = await person.get<{ id: string; name: string }[]>("/assistants");
    expect(json.map((entry) => entry.name).sort()).toEqual(["One", "Two"]);
    await person.call("DELETE", `/assistants/${json.find((entry) => entry.name === "One")!.id}`);
    await expect(one.callTool({ name: "takeback_recent", arguments: {} })).rejects.toThrow();
  });
});
