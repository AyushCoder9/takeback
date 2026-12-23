import { expect, test } from "@playwright/test";
import { button, guest, row } from "./helpers";

// Runs against a real address: LIVE_URL=https://... pnpm --filter e2e exec playwright test --project=live
test("the home page and every public page load without errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  for (const path of ["/", "/demo"]) {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 }).last()).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("the backend answers through the site's own address", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("json");
});

test("a guest can give a job and stop it", async ({ page }) => {
  await guest(page);
  await button(page, "Tell the team").click();
  await button(page, "Stop it").click();
  await expect(row(page, "Post in #launch")).toContainText("Stopped");
});
