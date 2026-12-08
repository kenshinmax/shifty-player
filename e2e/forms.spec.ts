import { expect, test, type Page } from "@playwright/test";

const ORG = "org-shifty-player";

async function signIn(page: Page, demoUser: "admin" | "user", name: string) {
  await page.getByTestId("sign-in-button").click();
  await page.getByRole("button", { name: `Use ${demoUser}` }).click();
  await page.getByRole("dialog", { name: "Sign in" }).getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Account menu" })).toContainText(name);
}

async function signOut(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: /sign out|log out/i }).click();
  await expect(page.getByTestId("sign-in-button")).toBeVisible();
}

test("parent uploads a required form and the org approves it", async ({ page }) => {
  await page.context().clearCookies();
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  expect((await page.request.post("/api/admin/seed")).ok()).toBeTruthy();
  await page.reload();

  // Org admin requires a medical form.
  await signIn(page, "admin", "Alex Admin");
  await page.goto("/o/shifty-player/admin");
  await page.getByTestId("dashboard-nav-forms").click();
  await page.getByLabel("New form name").fill("Medical form");
  await page.getByRole("button", { name: "Add form" }).click();
  await expect(page.getByText(/checklist items created/i)).toBeVisible();
  await signOut(page);

  // Parent registers a child (demo checkout, no Stripe) and sees the checklist.
  await signIn(page, "user", "Jordan Rivera");
  const enroll = await page.request.post(`/api/orgs/${ORG}/registrations/enroll`, {
    data: {
      playerId: "player-child-1",
      programId: "program-summer-2026",
      clinicId: "clinic-summer-2026-w1",
    },
  });
  expect(enroll.ok()).toBeTruthy();
  await page.goto("/account");
  await expect(page.getByTestId("forms-banner")).toContainText("1 form still to upload");

  await page
    .getByLabel("Upload Medical form for Maya Rivera")
    .setInputFiles({ name: "medical.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 test") });
  await expect(page.getByTestId("parent-forms-checklist")).toContainText("Awaiting review");
  await expect(page.getByTestId("forms-banner")).toHaveCount(0);
  await signOut(page);

  // Org admin reviews and approves it.
  await signIn(page, "admin", "Alex Admin");
  await page.goto("/o/shifty-player/admin");
  await page.getByTestId("dashboard-nav-forms").click();
  const forms = page.getByTestId("dashboard-forms");
  await expect(forms).toContainText("Maya Rivera");
  await forms.getByRole("button", { name: "Approve" }).click();
  await expect(forms).toContainText("No forms need review.");
  await signOut(page);

  // Parent sees it approved.
  await signIn(page, "user", "Jordan Rivera");
  await page.goto("/account");
  await expect(page.getByTestId("parent-forms-checklist")).toContainText("Approved");
});
