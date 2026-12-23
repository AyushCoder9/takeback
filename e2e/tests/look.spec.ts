import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { button, go, scene } from "./helpers";

const PAGES = ["/", "/demo", "/help", "/quality", "/status", "/changes", "/privacy", "/terms"];

for (const scheme of ["light", "dark"] as const)
  test(`no accessibility problems in ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    for (const path of PAGES) {
      await page.goto(path);
      await page.getByRole("heading", { level: 1 }).first().waitFor({ state: "attached" });
      if (path === "/demo") {
        await scene(page, "The sneaky email");
        await page.locator("mark").waitFor();
      }
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
      expect(
        violations.map(
          ({ id, nodes }) =>
            `${path} ${id}: ${nodes
              .slice(0, 3)
              .map((node) => node.target.join(" "))
              .join(" | ")}`,
        ),
      ).toEqual([]);
    }
  });

test("nothing is wider than the screen, down to 320 pixels", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  for (const path of PAGES) {
    await page.goto(path);
    await page.getByRole("heading", { level: 1 }).first().waitFor({ state: "attached" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
    // The same before our font arrives, when a wider one stands in.
    await page.addStyleTag({ content: "* { font-family: Verdana, 'DejaVu Sans', sans-serif !important }" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${path} without our font`).toBeLessThanOrEqual(0);
  }
});

test("pages load without errors", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  for (const path of PAGES) await page.goto(path, { waitUntil: "networkidle" });
  expect(problems).toEqual([]);
});

test("the thread can be pulled, and the button does the same", async ({ page }) => {
  await page.goto("/");
  await button(page, "Take it back").click();
  await expect(button(page, "Back as it was")).toBeVisible();
  await expect(button(page, "Take it back")).toBeEnabled({ timeout: 8_000 });
});

test("the demo works with only a keyboard", async ({ page, isMobile, browserName }) => {
  test.skip(isMobile || browserName === "webkit", "Safari needs a system setting to tab to buttons");
  await page.goto("/demo");
  await page.getByRole("group", { name: "Scenes" }).getByRole("button", { name: "The sneaky email" }).focus();
  await page.keyboard.press("Enter");
  await page.locator("mark").waitFor();
  await go(page, "Now");
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press("Tab");
    if ((await page.evaluate(() => document.activeElement?.textContent)) === "Details") break;
  }
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Details");
});
