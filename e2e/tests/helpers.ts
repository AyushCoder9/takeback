import type { Page } from "@playwright/test";

export const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, ...(typeof name === "string" && { exact: true }) });
export async function scene(page: Page, name: string) {
  await page.getByRole("group", { name: "Scenes" }).getByRole("button", { name }).click();
}
/** On phones the demo shows one side at a time. */
export async function side(page: Page, name: "Takeback" | "The pretend apps") {
  const tab = button(page, name);
  if (await tab.isVisible()) await tab.click();
}
export const go = (page: Page, name: string) => page.getByRole("navigation", { name: "Main" }).getByRole("button", { name }).click();
export const row = (page: Page, text: string | RegExp) => page.getByRole("listitem").filter({ hasText: text });

/** A pretend fingerprint reader, so real passkeys can be used. */
export async function withPasskeys(page: Page) {
  const client = await page.context().newCDPSession(page);
  await client.send("WebAuthn.enable");
  await client.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
}
export async function guest(page: Page) {
  await page.goto("/app");
  await button(page, "Start as a guest").click();
  await page.getByRole("heading", { name: "Now", level: 1 }).waitFor();
}
export async function member(page: Page, name: string): Promise<string> {
  await withPasskeys(page);
  await guest(page);
  await go(page, "Settings");
  await page.getByLabel("Your name").fill(name);
  await button(page, "Add a passkey").click();
  const code = await page.getByLabel("Recovery code").inputValue();
  await button(page, "I've saved it").click();
  await page.getByRole("heading", { name }).waitFor();
  return code;
}
