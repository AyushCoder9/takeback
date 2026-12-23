import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CLI = path.resolve(import.meta.dirname, "../dist/cli.mjs");
let root: string;
let env: Record<string, string>;
let client: Client;
const at = (name: string) => path.join(root, name);
const cli = (...args: string[]) => execFileSync(process.execPath, [CLI, ...args], { env, encoding: "utf8" });
const call = async (name: string, args: object) => {
  const result = (await client.callTool({ name, arguments: args as Record<string, unknown> })) as { content: { text: string }[]; isError?: boolean };
  return { text: result.content[0]!.text, failed: !!result.isError };
};
const idIn = (text: string) => /Action ID: (\S+)/.exec(text)![1]!;

beforeEach(async () => {
  const base = mkdtempSync(path.join(tmpdir(), "takeback-"));
  root = path.join(base, "work");
  mkdirSync(root);
  writeFileSync(path.join(base, "secret.txt"), "secret");
  env = { ...(process.env as Record<string, string>), TAKEBACK_HOME: path.join(base, "home") };
  client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, "serve", root], env }));
});
afterEach(() => client.close());

describe("files on this computer", () => {
  it("lets an assistant edit, then takes one edit back and keeps the person's", async () => {
    writeFileSync(at("list.md"), "rice\ncoffee\nbulbs\nsoap\ntea\n");
    chmodSync(at("list.md"), 0o600);
    const edit = await call("files_edit", { path: "list.md", find: "rice", replace: "pasta" });
    writeFileSync(at("list.md"), "pasta\ncoffee\nbulbs\nsoap\ngreen tea\n");
    expect(cli("history", root)).toContain("Edit list.md");
    expect(cli("undo", root, idIn(edit.text), "--yes")).toContain("Restored and checked: list.md");
    expect(readFileSync(at("list.md"), "utf8")).toBe("rice\ncoffee\nbulbs\nsoap\ngreen tea\n");
    expect(statSync(at("list.md")).mode & 0o777).toBe(0o600);
  });

  it("brings back deleted and moved files", async () => {
    mkdirSync(at("a"));
    writeFileSync(at("a/one.txt"), "one");
    const moved = await call("files_move", { path: "a/one.txt", to: "b/two.txt" });
    expect(existsSync(at("b/two.txt"))).toBe(true);
    cli("undo", root, idIn(moved.text), "--yes");
    expect(existsSync(at("b/two.txt"))).toBe(false);
    const gone = await call("files_delete", { path: "a/one.txt" });
    expect(existsSync(at("a/one.txt"))).toBe(false);
    cli("undo", root, idIn(gone.text), "--yes");
    expect(readFileSync(at("a/one.txt"), "utf8")).toBe("one");
  });

  it("can't be led outside the folder", async () => {
    symlinkSync(path.dirname(root), at("up"));
    symlinkSync(path.join(path.dirname(root), "new.txt"), at("dangling"));
    mkdirSync(at(".git"));
    for (const name of ["../secret.txt", "/etc/hosts", "up/secret.txt", "a/../../secret.txt", ".git/config", "dangling"]) {
      expect((await call("files_read", { path: name })).failed, name).toBe(true);
      expect((await call("files_write", { path: name, content: "x" })).failed, name).toBe(true);
    }
    expect(readFileSync(path.join(path.dirname(root), "secret.txt"), "utf8")).toBe("secret");
    expect(existsSync(path.join(path.dirname(root), "new.txt"))).toBe(false);
  });

  it("refuses files it could not restore exactly", async () => {
    writeFileSync(at("photo.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x80]));
    expect(await call("files_delete", { path: "photo.jpg" })).toMatchObject({ failed: true, text: "photo.jpg is not a text file." });
    expect(existsSync(at("photo.jpg"))).toBe(true);
  });

  it("asks before an assistant can undo", async () => {
    const made = await call("files_write", { path: "new.txt", content: "x" });
    const asked = await call("takeback_ask_undo", { actions: [idIn(made.text)] });
    const id = /approve ".*" (\S+)$/.exec(asked.text)![1]!;
    expect(existsSync(at("new.txt"))).toBe(true);
    cli("approve", root, id);
    expect(existsSync(at("new.txt"))).toBe(false);
  });
});
