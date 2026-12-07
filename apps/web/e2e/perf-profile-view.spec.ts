import { expect, test } from '@playwright/test';

/**
 * SM-034 measurement and regression: how many API calls one anonymous profile view makes from the browser.
 * Public profiles are served from the CDN; every browser call to /api/v1/* goes to the origin (never cached), so this
 * number multiplies with visitor traffic.
 */
test('an anonymous profile view makes no API calls from the browser (SM-034)', async ({ page }) => {
  const api: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/v1/')) api.push(`${r.method()} ${u.pathname}`); });
  await page.goto('/oliver-grant');
  await expect(page.getByRole('heading', { level: 1, name: 'Oliver Grant' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  console.log(`SM-034 browser API calls on an anonymous profile view: ${api.length} ${JSON.stringify(api)}`);
  expect(api).toEqual([]);
});
