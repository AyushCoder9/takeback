import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { button, go, guest, member, row } from "./helpers";

test("a guest gives a job, stops a message, and undoes a change", async ({ page }) => {
  await guest(page);
  await button(page, "Tell the team").click();
  await button(page, "Stop it").click();
  await expect(row(page, "Post in #launch")).toContainText("Stopped");
  await button(page, "Write a shopping list").click();
  await row(page, "notes/shopping.md").getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("heading", { name: "All of it restored" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(row(page, "notes/shopping.md")).toContainText("Undone");
  await go(page, "History");
  await button(page, "What was stopped, and why?").click();
  await expect(page.getByText(/One action: Post in #launch.*can't be fully taken back/)).toBeVisible();
});

test("a change in one window shows up in another by itself", async ({ page, context }) => {
  await guest(page);
  const other = await context.newPage();
  await other.goto("/app");
  await other.getByRole("heading", { name: "Now", level: 1 }).waitFor();
  await other.waitForTimeout(1_500);
  await button(page, "Tell the team").click();
  await expect(button(other, "Stop it")).toBeVisible({ timeout: 5_000 });
  await button(other, "Stop everything").first().click();
  await expect(page.getByText("Everything is stopped.")).toBeVisible({ timeout: 5_000 });
});

test("edit a held message, then approve the edited version", async ({ page }) => {
  await guest(page);
  await button(page, "Tell the team").click();
  await button(page, "Details").click();
  await button(page, "Edit first").click();
  await page.getByRole("dialog").getByRole("textbox").fill("We ship on the 14th.");
  await button(page, "Save and approve").click();
  await expect(page.getByRole("dialog").getByText("Done", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row(page, "We ship on the 14th.")).toContainText("Done");
});

test("keep an account with a passkey, sign out, sign back in, and recover", async ({ page }) => {
  const code = await member(page, "Ayesha");
  await button(page, "Sign out").click();
  await page.waitForURL("/");
  await page.goto("/app");
  await button(page, "Sign in with a passkey").click();
  await go(page, "Settings");
  await expect(page.getByRole("heading", { name: "Ayesha" })).toBeVisible();
  await button(page, "Sign out").click();
  await page.waitForURL("/");
  for (const expected of ["works", "refused"]) {
    await page.goto("/app");
    await button(page, "I lost my passkey").click();
    await page.getByLabel("Recovery code").fill(code);
    await button(page, "Sign in").click();
    if (expected === "works") {
      await expect(page.getByText("Write down your recovery code")).toBeVisible();
      expect(await page.getByLabel("Recovery code").inputValue()).not.toBe(code);
      await page.context().clearCookies();
    } else await expect(page.getByText("it was already used")).toBeVisible();
  }
});

test("a second person approves from their own device", async ({ browser }) => {
  const [mine, hers] = await Promise.all([browser.newContext(), browser.newContext()]);
  const [me, mum] = [await mine.newPage(), await hers.newPage()];
  await member(me, "Ayesha");
  await member(mum, "Mum");
  await go(me, "People");
  await button(me, "Invite someone").click();
  await mum.goto(await me.getByLabel("Invitation link").inputValue());
  await expect(mum.getByRole("heading", { name: "Ayesha wants you as a second pair of eyes" })).toBeVisible();
  await button(mum, "Accept").click();
  await go(me, "Limits");
  await me.reload();
  await button(me, "Add a second approver").click();
  await button(me, "Add limit").click();
  await expect(me.getByText("Mum has to approve anything that moves money.")).toBeVisible();
  await go(me, "Now");
  await button(me, "Order dinner").click();
  await expect(me.getByText("Mum has to approve this.")).toBeVisible();
  await expect(button(me, "Approve")).toHaveCount(0);
  await mum.reload();
  await expect(mum.getByText("Ayesha asks:")).toBeVisible();
  await button(mum, "Approve").click();
  await expect(row(me, "Order Family margherita")).toContainText("Done");
});

test("connect an assistant through its real sign-in, then hold what it does", async ({ page }) => {
  test.skip(!!process.env.LIVE_URL);
  await guest(page);
  await go(page, "Assistants");
  const url = await page.getByLabel("Connection address").inputValue();
  const { origin } = new URL(url);
  const home = createServer((_, response) => response.end("You can close this window."));
  await new Promise<void>((resolve) => home.listen(0, resolve));
  const back = `http://localhost:${(home.address() as AddressInfo).port}/callback`;
  const form = (path: string, body: Record<string, string>) => fetch(origin + path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) }).then((response) => response.json());

  const { client_id } = (await (await fetch(`${origin}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Test assistant", redirect_uris: [back], token_endpoint_auth_method: "none" }) })).json()) as { client_id: string };
  const verifier = "x".repeat(50);
  const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url");
  await page.goto(`${origin}/authorize?${new URLSearchParams({ response_type: "code", client_id, redirect_uri: back, scope: "apps", state: "s", code_challenge: challenge, code_challenge_method: "S256", resource: url })}`);
  await expect(page.getByRole("heading", { name: "Let Test assistant use your apps through Takeback?" })).toBeVisible();
  await expect(page.getByText("This gives access to a program on your computer.")).toBeVisible();
  await button(page, "Allow").click();
  await page.waitForURL(/callback/);
  const code = new URL(page.url()).searchParams.get("code")!;
  home.close();
  const { access_token } = (await form("/token", { grant_type: "authorization_code", code, client_id, redirect_uri: back, code_verifier: verifier, resource: url })) as { access_token: string };
  const send = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${access_token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "mail_send", arguments: { to: ["sam@example.com"], subject: "Hello", body: "Hi" } } }),
  });
  expect(await send.text()).toContain("Held, not done yet");
  await page.goto("/app");
  await expect(page.getByText('Email sam@example.com: "Hello"')).toBeVisible();
  await button(page, "Stop it").click();
  await go(page, "Assistants");
  await expect(row(page, "Test assistant")).toBeVisible();
  await button(page, "Disconnect").click();
  await expect(page.getByText("No assistants yet")).toBeVisible();
});

test("delete the account for good", async ({ page }) => {
  await guest(page);
  await go(page, "Settings");
  await button(page, "Delete").click();
  await button(page, "Delete for good").click();
  await page.waitForURL("/");
  await page.goto("/app");
  await expect(button(page, "Start as a guest")).toBeVisible();
});

test("every signed-in page is accessible in light and dark", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await guest(page);
  await button(page, "Tidy my inbox").click();
  await page.locator("mark").waitFor();
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const name of ["Now", "History", "Limits", "Apps", "Assistants", "People", "Developer", "Settings"]) {
      await go(page, name);
      await page.getByRole("heading", { name, level: 1 }).waitFor();
      await page.mouse.move(0, 0);
      await page.waitForTimeout(250);
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
      expect(
        violations.map(
          ({ id, nodes }) =>
            `${theme} ${name} ${id}: ${nodes
              .slice(0, 3)
              .map((node) => node.target.join(" "))
              .join(" | ")}`,
        ),
      ).toEqual([]);
    }
  }
});

test("signed-in pages fit a 320 pixel screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await guest(page);
  await button(page, "Tidy my inbox").click();
  await page.locator("mark").waitFor();
  for (const name of ["Now", "History", "Limits", "Apps", "Assistants", "People", "Developer", "Settings"]) {
    await go(page, name);
    await page.getByRole("heading", { name, level: 1 }).waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), name).toBeLessThanOrEqual(0);
  }
});

test("says so plainly when the server is away", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  await page.goto("/app");
  await expect(page.getByRole("heading", { name: "Can't reach Takeback" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open the demo" })).toBeVisible();
});
