import { expect, test } from '@playwright/test';

test.use({ reducedMotion: 'reduce' });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/config', async route => {
    const config = await (await route.fetch()).json();
    await route.fulfill({
      json: { ...config, initialPath: config.samplePath, initialScope: 'tinydb', initialLanguage: 'python' },
    });
  });
  await page.route('**/api/city-timeline?*', async route => {
    // Keep the real Git history and renderer while reducing the number of snapshots.
    const url = new URL(route.request().url());
    url.searchParams.set('sample', '3');
    await route.fulfill({ response: await route.fetch({ url: url.href }) });
  });
  await page.goto('/');
  await expect(page.locator('#city-toggle')).toBeEnabled();
});

test('switching back to UML highlights the commit actually rendered', async ({ page }) => {
  await page.locator('#history-toggle').click();
  const current = page.locator('.history-rows button[aria-current="true"]');
  await expect(current).toBeVisible();
  const head = await current.getAttribute('data-sha');
  await page.locator('#city-toggle').click();
  await expect(page.locator('#cv-loader')).toHaveCSS('pointer-events', 'none');
  await page.locator('#cv-prev').click();
  await expect(page.locator('#cv-sha')).not.toHaveText(head.slice(0, 8));
  await page.locator('#city-toggle').click();
  await expect(current).toHaveAttribute('data-sha', head);
  await expect(page.locator('#current-commit')).toContainText(head.slice(0, 10));
});

test('a failed sampling request leaves the previous city usable', async ({ page }) => {
  await page.locator('#city-toggle').click();
  await expect(page.locator('#cv-loader')).toHaveCSS('pointer-events', 'none');
  const frame = await page.locator('#cv-sha').textContent();
  await page.route('**/api/city-timeline?*', route => route.fulfill({
    status: 400, json: { error: '时间线暂时不可用' },
  }));
  await page.locator('#cv-sample').selectOption('20');
  await expect(page.getByRole('alert').filter({ hasText: '时间线暂时不可用' })).toBeVisible();
  await expect(page.locator('#cv-loader')).toHaveCSS('pointer-events', 'none');
  await expect(page.locator('#cv-sample')).toHaveValue('0');
  await expect(page.locator('#cv-sha')).toHaveText(frame);
  await page.locator('#cv-prev').click();
  await expect(page.locator('#cv-sha')).not.toHaveText(frame);
});

test('a failed first city load returns to the current UML', async ({ page }) => {
  const commit = await page.locator('#current-commit').textContent();
  await page.route('**/api/city-timeline?*', route => route.fulfill({
    status: 400, json: { error: '时间线暂时不可用' },
  }));
  await page.locator('#city-toggle').click();
  await expect(page.getByRole('alert').filter({ hasText: '时间线暂时不可用' })).toBeVisible();
  await expect(page.locator('#city-stage')).toBeHidden();
  await expect(page.locator('#current-commit')).toBeVisible();
  await expect(page.locator('#current-commit')).toHaveText(commit);
});
