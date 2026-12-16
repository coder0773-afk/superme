import { expect, test } from '@playwright/test';

const uniq = () => Math.random().toString(36).slice(2, 8);

// Every page in these flows must run without a CSP violation (SM-008): a violation means the policy broke something.
const cspViolations: string[] = [];
test.beforeEach(({ page }) => {
  cspViolations.length = 0;
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) cspViolations.push(m.text()); });
});
test.afterEach(() => { expect(cspViolations).toEqual([]); });

test('injected HTML cannot run an inline event handler (SM-008)', async ({ page }) => {
  await page.goto('/privacy');
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<img src="data:," onerror="window.__xss = 1"><a id="x" onclick="window.__xss = 2">x</a>'));
  await page.locator('#x').click();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  expect(cspViolations.length).toBeGreaterThan(0); // the browser reported the blocked handlers
  cspViolations.length = 0;
});

test('home → story → draft → verify → publish → public profile → privacy → edit → sign out/in', async ({ page, isMobile }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const email = `e2e-${uniq()}@example.com`;

  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Be known for who you/ })).toBeVisible();
  await page.getByRole('link', { name: 'Create your identity' }).first().click();

  // Step 1: tell your story (the box starts empty), generate
  await expect(page.getByRole('heading', { name: 'Tell us about yourself' })).toBeVisible();
  const story = page.getByLabel('About you, in your own words');
  await expect(story).toHaveValue('');
  await page.getByRole('button', { name: 'Not sure how? Fill with an example' }).click();
  await expect(story).not.toHaveValue('');
  await story.fill(`Hi, I’m Maya Lindqvist, a wildlife photographer in Stockholm. I’ve been shooting for 9 years. Find me at instagram.com/mayashoots. Outside work I love birdwatching and trekking. I speak Swedish, English and German. Open to collaborations and media interviews. Email ${email}.`);
  await page.getByRole('button', { name: /Generate my profile/ }).filter({ visible: true }).first().click();

  // Review the draft
  await expect(page.getByRole('heading', { name: /Here’s your draft, Maya/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#draft-preview')).toContainText('Maya Lindqvist');
  await page.getByPlaceholder(/Add that I speak/).fill('Shorter, punchier headline.');
  await page.getByRole('button', { name: 'Update my draft' }).click();
  await expect(page.getByText('Changes so far')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.dock-n')).toHaveText('1/3');
  await page.getByRole('button', { name: /Looks good, continue/ }).click();

  // Step 2: verify email (prefilled from the story; dev mode shows the code)
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
  await expect(page.getByLabel('Email address')).toHaveValue(email);
  await page.getByRole('button', { name: 'Send verification code' }).click();
  await expect(page.getByText(/Development mode/)).toBeVisible();
  await page.getByRole('button', { name: 'Verify and continue' }).click();
  await expect(page.getByText('Please tick the box to continue')).toBeVisible();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Verify and continue' }).click();

  // Step 3: publish, searchable
  await expect(page.getByRole('heading', { name: 'Almost there' })).toBeVisible();
  await expect(page.locator('.acct-chip')).toContainText(email);
  await expect(page.locator('.dock-n')).toHaveText('3/3');
  await page.getByText('Public + search engines').click();
  await page.getByRole('button', { name: /Publish my identity/ }).click();

  // Public profile
  await page.waitForURL(/\/maya-lindqvist-[a-z0-9]{8}\?published=1/);
  const handle = new URL(page.url()).pathname.slice(1);
  await expect(page.getByRole('heading', { level: 1, name: 'Maya Lindqvist' })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /index, follow/);
  await expect(page.locator('.owner-dock')).toBeVisible();

  // Dashboard: make it private → public URL is not found for a visitor
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: /Maya/ })).toBeVisible();
  await page.getByText('Private', { exact: true }).click();
  await expect(page.getByText(/Your profile is private/)).toBeVisible();
  const visitor = await page.context().browser()!.newPage();
  await expect.poll(async () => (await visitor.goto(`/${handle}`))!.status(), { timeout: 15_000 }).toBe(404);
  await page.getByRole('button', { name: 'Make it public' }).click();
  await expect(page.getByText(/Your profile is private/)).toBeHidden();
  await expect.poll(async () => (await visitor.goto(`/${handle}`))!.status(), { timeout: 15_000 }).toBe(200);
  await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);

  // Edit: change the headline and see it live
  await page.goto('/edit');
  await page.getByLabel('Headline').fill('Wildlife photographer telling stories of the Nordic wild');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Saved')).toBeVisible();
  await expect.poll(async () => { await visitor.goto(`/${handle}`); return visitor.locator('.pf-headline').textContent(); }, { timeout: 15_000 })
    .toBe('Wildlife photographer telling stories of the Nordic wild');

  // Sign out, sign back in without re-consenting. An unfinished story left on this device is forgotten (SM-030).
  const CREATE_KEY = 'sm.create.v1';
  await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ stage: 'write', story: 'A private story typed on a shared device.', focus: 'both' })), CREATE_KEY);
  if (isMobile) await page.getByRole('button', { name: 'Open menu' }).click();
  else await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), CREATE_KEY)).toBeNull();
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Send sign-in code' }).click();
  await page.getByRole('button', { name: 'Verify and continue' }).click();
  await page.waitForURL('**/dashboard');
  await expect(page.getByRole('heading', { name: /Maya/ })).toBeVisible();

  // Delete the account: needs a fresh code from the inbox (SM-019). Dev mode returns the code in the API response.
  await page.getByLabel(/To delete your account, type/).fill('delete');
  const sent = page.waitForResponse((r) => r.url().endsWith('/api/v1/me/delete/code'));
  await page.getByRole('button', { name: 'Email me a code' }).click();
  const { devCode } = await (await sent).json() as { devCode: string };
  await expect(page.getByText(`Enter the 6-digit code we sent to ${email}`)).toBeVisible();
  const del = page.getByRole('button', { name: 'Delete my account' });
  await expect(del).toBeDisabled();
  await page.getByLabel(/Enter the 6-digit code/).fill(String((Number(devCode) + 1) % 1_000_000).padStart(6, '0'));
  await del.click();
  await expect(page.getByText(/That code isn’t right/)).toBeVisible();
  await page.getByLabel(/Enter the 6-digit code/).fill(devCode);
  await del.click();
  await page.waitForURL(/\/\?deleted=1/);
  await expect.poll(async () => (await visitor.goto(`/${handle}`))!.status(), { timeout: 15_000 }).toBe(404);

  expect(errors).toEqual([]);
});

test('start over forgets the story and draft on this browser (SM-030)', async ({ page }) => {
  const KEY = 'sm.create.v1';
  const STORY = `Hi, I’m Ines Duarte, a marine biologist in Lisbon studying seagrass meadows. ${Math.random().toString(36).slice(2, 8)}. I love sailing and teaching kids about the ocean.`;
  await page.goto('/create');
  await page.getByLabel('About you, in your own words').fill(STORY);
  await page.getByRole('button', { name: /Generate my profile/ }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { name: /Here’s your draft, Ines/ })).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toContain('Ines Duarte');

  // Cancelling the confirm keeps everything.
  page.once('dialog', (d) => d.dismiss());
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(page.getByRole('heading', { name: /Here’s your draft, Ines/ })).toBeVisible();
  expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toContain('Ines Duarte');

  // Confirming clears the story and the draft id, and returns to an empty write step.
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(page.getByRole('heading', { name: 'Tell us about yourself' })).toBeVisible();
  await expect(page.getByLabel('About you, in your own words')).toHaveValue('');
  const saved = await page.evaluate((k) => localStorage.getItem(k), KEY);
  expect(saved ?? '').not.toContain('Ines');
  expect(saved ?? '').not.toContain('draftId');
  await page.reload();
  await expect(page.getByLabel('About you, in your own words')).not.toHaveValue(STORY);
});

test('example profile, sitemap and robots', async ({ page, request }) => {
  const r = await page.goto('/oliver-grant');
  expect(r!.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: 'Oliver Grant' })).toBeVisible();
  expect(await page.locator('script[type="application/ld+json"]').count()).toBe(1);
  expect((await request.get('/robots.txt')).status()).toBe(200);
  expect(await (await request.get('/sitemap.xml')).text()).toContain('/oliver-grant');
  expect((await request.get('/oliver-grant/opengraph-image')).headers()['content-type']).toBe('image/png');
  expect((await page.goto('/no-such-person'))!.status()).toBe(404);
});
