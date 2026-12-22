import { expect, test } from "@playwright/test";

const WEB_ORIGIN = "http://localhost:3100";
const FOREIGN_ORIGIN = "http://evil.example";

// Logout is a state-changing POST that needs no session and is outside the auth rate limit,
// so it exercises the Origin check without touching the sign-in budget the other specs share.
test("a state-changing request through the Next rewrite with a foreign Origin is refused", async ({ request }) => {
  const response = await request.post(`${WEB_ORIGIN}/api/auth/logout`, { headers: { origin: FOREIGN_ORIGIN } });
  expect(response.status()).toBe(403);
  const body = (await response.json()) as { success: boolean; error?: { code?: string } };
  expect(body.success).toBe(false);
  expect(body.error?.code).toBe("FORBIDDEN");
});

test("a state-changing request through the Next rewrite with the web Origin is accepted", async ({ request }) => {
  const response = await request.post(`${WEB_ORIGIN}/api/auth/logout`, { headers: { origin: WEB_ORIGIN } });
  expect(response.status()).toBe(200);
  expect(((await response.json()) as { success: boolean }).success).toBe(true);
});

test("a state-changing request through the Next rewrite with no Origin is refused", async ({ request }) => {
  const response = await request.post(`${WEB_ORIGIN}/api/auth/logout`);
  expect(response.status()).toBe(403);
});
