import { expect, type Page } from "@playwright/test";
import { installWallet } from "./wallet";

export function freshName(): string {
  return `e2e_${Math.random().toString(36).slice(2, 10)}`;
}

export async function signIn(page: Page, privateKey?: `0x${string}`): Promise<{ address: string }> {
  const wallet = await installWallet(page, privateKey);
  await page.goto("/login");
  await page.getByTestId("login-button").click();
  return wallet;
}

export async function createProfile(page: Page, name: string, country = "NL"): Promise<void> {
  await page.waitForURL("**/welcome");
  await page.getByTestId("username-input").fill(name);
  await expect(page.getByTestId("username-availability")).toContainText("Available");
  await page.getByTestId("country-select").selectOption(country);
  await page.getByTestId("welcome-submit").click();
  await page.waitForURL((url) => url.pathname === "/");
}
