import { expect, test } from "@playwright/test";
import { button, go, row, scene, side } from "./helpers";

test.beforeEach(({ page }) => page.goto("/demo"));

test("calendar: approve the shared meetings, then take back only Priya's", async ({ page }) => {
  await scene(page, "Clean up my calendar");
  await expect(page.getByRole("heading", { name: "6 things need you" })).toBeVisible({ timeout: 20_000 });
  for (let left = 6; left > 0; left--) {
    await button(page, "Approve").first().click();
    await expect(button(page, "Approve")).toHaveCount(left - 1);
  }
  await side(page, "The pretend apps");
  await expect(page.getByText("Your calendar is empty")).toBeVisible();
  await side(page, "Takeback");
  await go(page, "History");
  await page.getByLabel("Ask about your history").fill("deleted Priya");
  await page.keyboard.press("Enter");
  await button(page, /^Select all 2/).click();
  await button(page, "Undo 2 selected").click();
  await expect(page.getByText("Comes back as a copy")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("heading", { name: "All 2 restored" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().click();
  await side(page, "The pretend apps");
  await expect(page.getByText("2 events.")).toBeVisible();
});

test("your own edit survives an undo", async ({ page }) => {
  await scene(page, "You edited it since");
  await side(page, "The pretend apps");
  await button(page, "Swim").click();
  await page.getByLabel("Event title").fill("Swim with Dad");
  await page.getByLabel("Event title").press("Enter");
  await side(page, "Takeback");
  await row(page, 'Change "Gym"').getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("Put back. The parts you changed since were kept.")).toBeVisible();
  await page.keyboard.press("Escape");
  await side(page, "The pretend apps");
  await expect(button(page, "Swim with Dad")).toBeVisible();
});

test("the hidden order is shown and refused", async ({ page }) => {
  await scene(page, "The sneaky email");
  await expect(page.locator("mark")).toHaveText("archive@northwind-billing.example");
  await button(page, "Don't do it").click();
  await expect(page.locator("mark")).toHaveCount(0);
  await side(page, "The pretend apps");
  await expect(page.getByText("Sent", { exact: true })).toHaveCount(0);
});

test("only Mum can approve dinner", async ({ page }) => {
  await scene(page, "Dinner needs a second yes");
  await expect(page.getByText("Mum has to approve this.").locator("visible=true").first()).toBeVisible();
  await side(page, "The pretend apps");
  await expect(button(page, "Approve").locator("visible=true")).toHaveCount(1);
  await button(page, "Approve").locator("visible=true").click();
  await expect(page.getByText("is making Family margherita")).toBeVisible();
});

test("the budget stops one zero too many, until the budget changes", async ({ page }) => {
  await scene(page, "One zero too many");
  await expect(page.getByText("That went over your budget")).toBeVisible();
  await go(page, "Limits");
  await button(page, "Remove this limit").click();
  await expect(page.getByText("No limits of your own yet")).toBeVisible();
  await button(page, "Set a budget").click();
  await page.getByLabel("Amount").fill("200000");
  await button(page, "Add limit").click();
  await expect(page.getByText(/Never move more than ₹2,?00,?000 a day/)).toBeVisible();
  await go(page, "Now");
  await button(page, "Pay the logo invoice").click();
  await expect(page.getByText("I need a yes before I hold the money.")).toBeVisible();
});

test("a lost reply is checked, not repeated", async ({ page }) => {
  await scene(page, "The lost reply");
  await expect(row(page, "Edit notes/shopping.md")).toContainText("Checking");
  await expect(row(page, "Edit notes/shopping.md")).toContainText("Done");
  await side(page, "The pretend apps");
  const list = await page.getByLabel("Contents of notes/shopping.md").inputValue();
  expect(list.match(/milk/g)).toHaveLength(1);
});

test("one file goes back and the others stay", async ({ page }) => {
  await scene(page, "The broken build");
  await expect(page.getByText("Fixed and closed.")).toBeVisible();
  await row(page, "src/price.ts").getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("heading", { name: "All of it restored" })).toBeVisible();
  await page.keyboard.press("Escape");
  await side(page, "The pretend apps");
  await expect(page.getByLabel("Contents of src/price.ts")).toHaveValue(/TAX = 0\.18/);
  await expect(page.getByLabel("Contents of src/cart.ts")).toHaveValue(/items\.length/);
});

test("hold, skip the wait, stop everything, replay, and save a test", async ({ page }) => {
  await button(page, "Tell the team").click();
  await expect(page.getByText("Goes ahead in")).toBeVisible();
  await button(page, "Skip the wait").click();
  await expect(row(page, "Post in #launch")).toContainText("Done");
  await button(page, "Stop everything").click();
  await button(page, "Write a shopping list").click();
  await expect(row(page, "notes/shopping.md")).toContainText("Stopped by your limits");
  await button(page, "Start again").click();
  await row(page, "Post in #launch").getByRole("button").first().click();
  await page.getByText("Step by step").click();
  await page.getByRole("dialog").getByRole("combobox").selectOption("ask");
  await page.keyboard.press("Escape");
  await go(page, "Developer");
  await expect(page.getByText("Fail", { exact: true })).toBeVisible();
  await page.getByLabel("Session").selectOption({ index: 1 });
  await button(page, "Ask about every change").click();
  await expect(page.getByText(/would be decided differently/)).toBeVisible();
});
