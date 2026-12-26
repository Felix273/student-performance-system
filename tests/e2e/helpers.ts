import { expect, type Page } from "@playwright/test"

export async function signIn(page: Page, email: string, password: string) {
  await page.goto("/login")
  await page.getByLabel("Email address").fill(email)
  await page.getByLabel("Password").fill(password)
  await page.getByRole("button", { name: /Continue to workspace/i }).click()
  await expect(page).toHaveURL(/\/dashboard/)
  // /dashboard forwards most roles to their own home page; leave only once that page has rendered.
  await expect(page.locator("main").getByRole("heading").first()).toBeVisible()
}

export const mutationsEnabled = process.env.E2E_MUTATE_TEST_DATA === "true"