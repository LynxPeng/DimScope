import { test, expect } from '@playwright/test';

// At this zoom one texel in the old UML card spanned several screen pixels.
// Check real exported pixels, including the counters inside an O.
test('enlarged Chinese and Latin type keeps sharp contours and holes on the canvas', async ({ page }) => {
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
        data: { attributes: '+ 名称: string', methods: '+ forward()' },
        ports: [],
      },
    ],
    links: [],
    events: [],
    data: {},
    view: { background: '#ffffff', labels: true, grid: false, snap: false },
    camera: { direction: [0, 1, 0.0001], target: [-2.49, 0, -1.66], zoom: 21 },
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
  const result = await page.locator('#stage canvas').evaluate((canvas) => {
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
    for (let x = 0; x < c.width; x++) {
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
  });
  expect(result.runs).toBeGreaterThanOrEqual(4);
  expect(result.widest).toBeLessThanOrEqual(2);
});
