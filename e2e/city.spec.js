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
  await page.goto('/?workspace=project');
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

test('city playback keeps UML edits separate and restores the editable draft', async ({ page }) => {
  const classes = Number(await page.locator('#class-count').innerText());
  await page.locator('#edit-diagram').click();
  await page.locator('#add-class').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('类名', { exact: true }).fill('LocalDraft');
  await dialog.getByRole('button', { name: '添加', exact: true }).click();
  await expect(page.locator('#inspector h2')).toHaveText('LocalDraft');
  await page.locator('#city-toggle').click();
  await expect(page.locator('#cv-alive')).toHaveText(String(classes));
  await page.locator('#cv-prev').click();
  await page.locator('#city-toggle').click();
  await expect(page.locator('#edit-diagram')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#class-count')).toHaveText(String(classes + 1));
  await expect(page.locator('#inspector h2')).toHaveText('LocalDraft');
  await page.locator('#edit-content').click();
  await expect(dialog.getByLabel('类名', { exact: true })).toHaveValue('LocalDraft');
});

test('selecting a commit in city mode leaves UML planes visible and interactive', async ({ page }) => {
  await page.locator('#edit-diagram').click();
  await page.locator('#city-toggle').click();
  await expect(page.locator('#cv-loader')).toHaveCSS('pointer-events', 'none');
  await page.locator('#history-toggle').click();
  const previous = page.locator('.history-commit').nth(1);
  const sha = await previous.getAttribute('data-sha');
  await previous.click();
  await expect(page.locator('#current-commit')).toHaveAttribute('data-sha', sha);
  await page.locator('#city-toggle').click();
  await page.locator('#history-toggle').click();
  const viewport = page.locator('#viewport');
  const box = await viewport.locator('canvas').boundingBox();
  for (const y of [0.35, 0.5, 0.65, 0.8]) {
    for (const x of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      await page.mouse.move(box.x + box.width * x, box.y + box.height * y);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      if (await viewport.getAttribute('data-hover-layer') !== 'none') return;
    }
  }
  throw new Error('No UML plane can be picked after leaving the city');
});

test('city controls reflect scene parameters and clear the comparison frame', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('#city-toggle').click();
  await expect(page.locator('#cv-loader')).toHaveCSS('pointer-events', 'none');
  const panel = page.locator('#cv-panel-toggle');
  if (await panel.isVisible()) await panel.click();
  await expect(page.locator('#cv-out-window')).toHaveText('5 帧');
  await expect(page.locator('#cv-out-ghost')).toHaveText('0.22');
  await page.locator('#cv-window').fill('8');
  await expect(page.locator('#cv-out-window')).toHaveText('8 帧');
  await page.locator('#cv-spacing').fill('1.5');
  await expect(page.locator('#cv-out-spacing')).toHaveText('1.5×');
  await page.locator('#cv-footprint').selectOption('m');
  await page.locator('#cv-height').selectOption('loc');
  await page.locator('#cv-edges').selectOption('all');
  await page.locator('#cv-pin').click();
  await expect(page.locator('#cv-color-mode')).toHaveValue('delta');
  await expect(page.locator('#cv-ref-info')).toContainText('基准');
  await page.locator('#cv-unpin').click();
  await expect(page.locator('#cv-unpin')).toBeDisabled();
  await expect(page.locator('#cv-ref-info')).toContainText('未设置');
  expect(errors).toEqual([]);
});

test('city export renders the current frame when bloom is disabled', async ({page}) => {
  await page.locator('#city-toggle').click();
  await expect(page.locator('#cv-loader')).toHaveCSS('pointer-events', 'none');
  await page.locator('#cv-bloom').fill('0');
  await page.locator('#cv-edges').selectOption('all');
  await page.locator('#cv-jump-end').click();
  const download = page.waitForEvent('download');
  await page.locator('#cv-export').click();
  const png = await download;
  expect(png.suggestedFilename()).toMatch(/^evocity-.*\.png$/);
  const bytes = await (await png.createReadStream()).toArray();
  const image = Buffer.concat(bytes);
  expect(image.subarray(1,4).toString()).toBe('PNG');
  const size = await page.locator('#cv-scene').evaluate(canvas => [canvas.width, canvas.height]);
  expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual(size);
  const colors = await page.evaluate(async base64 => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + base64;
    await img.decode();
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(img, 0, 0, 64, 64);
    return new Set(new Uint32Array(ctx.getImageData(0, 0, 64, 64).data.buffer)).size;
  }, image.toString('base64'));
  expect(colors).toBeGreaterThan(32);
});
