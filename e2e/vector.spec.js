import { test, expect } from '@playwright/test';

// At this zoom one texel in the old UML card spanned several screen pixels.
async function openCard(page, zoom = 21) {
  await page.goto('/');
  const doc = {
    version: 1,
    title: '清晰度',
    shapes: [
      {
        id: 'node',
        name: '田O',
        kind: 'uml',
        position: [0, 0, 0],
        size: [6.4, 0.24, 4],
        color: '#0044bb',
        data: { attributes: '+ 名称: string', methods: '+ forward(): α → ℝ' },
        ports: [],
      },
    ],
    links: [],
    events: [],
    data: {},
    view: { background: '#ffffff', labels: true, grid: false, snap: false },
    camera: { direction: [0, 1, 0.0001], target: [-2.49, 0, -1.66], zoom },
  };
  const picker = page.waitForEvent('filechooser');
  await page.locator('.actions [data-action=open]').click();
  await (
    await picker
  ).setFiles({
    name: 'sharp.dimscope',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  });
  await expect(page.locator('#stage canvas')).toBeVisible();
}

async function scanTitle(page, close) {
  return page.locator('#stage canvas').evaluate((canvas, close) => {
    const c = document.createElement('canvas');
    c.width = canvas.width;
    c.height = canvas.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(canvas, 0, 0);
    // Middle row: title blue is zero in the red channel, glyph white is 255.
    const y = Math.floor(c.height / 2);
    const pixels = ctx.getImageData(0, y, c.width, 1).data;
    const widths = [];
    let partial = 0,
      white = false,
      runs = 0;
    // The card edge is visible at standard zoom, sample the title only.
    const half = close ? c.width / 2 : 0.09 * c.height;
    for (let x = Math.floor(c.width / 2 - half); x < c.width / 2 + half; x++) {
      const r = pixels[x * 4];
      if (r > 12 && r < 243) partial++;
      else {
        if (partial) widths.push(partial);
        partial = 0;
        if (!white && r >= 243) runs++;
        white = r >= 243;
      }
    }
    return { runs, widest: Math.max(0, ...widths) };
  }, close);
}

test('enlarged Chinese and Latin type keeps sharp contours and holes on the canvas', async ({ page }) => {
  await openCard(page);
  const result = await scanTitle(page, true);
  expect(result.runs).toBeGreaterThanOrEqual(4);
  expect(result.widest).toBeLessThanOrEqual(2);
});

test('Troika renders an offline UML batch and restores the white title after zooming back', async ({
  page,
  baseURL,
}) => {
  const external = [];
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.protocol.startsWith('http') && url.origin !== new URL(baseURL).origin) {
      external.push(url.origin);
      return route.abort();
    }
    return route.continue();
  });
  // The card body uses ordinary meshes. Only the SDF glyphs use instancing.
  await page.addInitScript(() => {
    const proto = WebGL2RenderingContext.prototype;
    const draw = proto.drawElementsInstanced;
    window.batches = 0;
    proto.drawElementsInstanced = function (...args) {
      if (this.canvas.closest?.('#stage') && args[4] > 5) window.batches++;
      return draw.apply(this, args);
    };
  });
  await openCard(page, 3);
  await expect.poll(() => page.evaluate(() => window.batches)).toBeGreaterThan(0);
  expect((await scanTitle(page, false)).runs).toBeGreaterThanOrEqual(4);
  for (let i = 0; i < 8; i++) await page.locator('[data-action=in]:visible').first().click();
  const batches = await page.evaluate(() => window.batches);
  for (let i = 0; i < 8; i++) await page.locator('[data-action=out]:visible').first().click();
  await expect.poll(() => page.evaluate(() => window.batches)).toBeGreaterThan(batches);
  expect((await scanTitle(page, false)).runs).toBeGreaterThanOrEqual(4);
  expect(external).toEqual([]);
});
