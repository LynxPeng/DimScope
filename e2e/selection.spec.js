import {test, expect} from '@playwright/test';

const field = async (page, axis) => Number(await page.locator('[data-field="position:' + axis + '"]').inputValue());
const canvas = page => page.locator('#stage canvas');

test.beforeEach(async ({page}) => {
  await page.goto('/');
  await page.locator('.actions [data-action=new]').click();
});

async function drag(page, x, y, dx, dy, button = 'left') {
  await page.mouse.move(x, y);
  await page.mouse.down({button});
  await page.mouse.move(x + dx, y + dy, {steps: 6});
  await page.mouse.up({button});
}

// Locate the rendered green shafts on a blue shape, independently of the scene graph.
async function arrows(page) {
  return canvas(page).evaluate(async el => {
    await new Promise(resolve => requestAnimationFrame(resolve));
    const r = el.getBoundingClientRect();
    const c = document.createElement('canvas');
    c.width = r.width;
    c.height = r.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(el, 0, 0, c.width, c.height);
    const pixels = ctx.getImageData(0, 0, c.width, c.height).data;
    const bands = [];
    for (let y = 0; y < c.height; y++) {
      let left = c.width, right = 0;
      for (let x = 0; x < c.width; x++) {
        const i = 4 * (y * c.width + x);
        // The translucent tip crosses the blue UML rim where green only slightly exceeds blue.
        if (pixels[i+1] > pixels[i] + 45 && pixels[i+1] > pixels[i+2]) {
          left = Math.min(x, left);
          right = x;
        }
      }
      if (right - left < 1) continue;
      if (!bands.length || bands.at(-1).end < y - 2) bands.push({start:y, x:r.left + (left + right)/2, widths:[]});
      bands.at(-1).end = y;
      bands.at(-1).widths.push(right - left + 1);
    }
    return bands.map(b => ({
      x: b.x, y: r.top + (b.start + b.end)/2, length: b.end - b.start + 1,
      head: Math.max(...b.widths), shaft: b.widths.sort((a, b) => a - b)[Math.floor(b.widths.length / 2)],
    }));
  });
}

test('slim lift arrows zoom with the diagram and stay draggable', async ({page}) => {
  await page.locator('.library [data-action="add:uml"]').click();
  await page.locator('#angle').selectOption('iso');
  const initial = await arrows(page);
  expect(initial).toHaveLength(2);
  for (const arrow of initial) {
    expect(arrow.shaft / arrow.length).toBeLessThan(0.1);
    expect(arrow.head / arrow.length).toBeLessThan(0.3);
  }
  for (const [steps, zoom] of [[-3, 51], [6, 195]]) {
    const button = page.locator(steps > 0 ? '.viewbar [data-action=in]' : '.viewbar [data-action=out]');
    await button.evaluate((el, n) => { for (let i = 0; i < n; i++) el.click(); }, Math.abs(steps));
    await expect(page.locator('#zoom')).toHaveText(zoom + '%');
    const handles = await arrows(page);
    expect(handles).toHaveLength(2);
    for (const [i, arrow] of handles.entries()) {
      for (const key of ['length', 'head', 'shaft']) {
        expect(Math.abs(arrow[key] - initial[i][key] * zoom / 100)).toBeLessThanOrEqual(3);
      }
    }
    const [up, down] = handles;
    expect(Math.abs(down.y - up.y - (initial[1].y - initial[0].y) * zoom / 100)).toBeLessThanOrEqual(4);
    await page.mouse.move(up.x + up.head / 3, up.y);
    await expect(canvas(page)).toHaveCSS('cursor', 'ns-resize');
  }
});

test('both 3D arrows move only Y, cancel restores the selection, top view disables lift', async ({page}) => {
  await page.locator('.library [data-action="add:uml"]').click();
  await page.locator('#angle').selectOption('iso');
  const handles = await arrows(page);
  expect(handles).toHaveLength(2);
  const [up, down] = handles;
  await page.mouse.move(up.x, up.y);
  await expect(canvas(page)).toHaveCSS('cursor','ns-resize');
  await page.mouse.down();
  await page.mouse.move(up.x + 45, up.y - 95, {steps: 5});
  await expect(page.locator('.height-readout')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await field(page, 1)).toBe(0);
  await drag(page, down.x, down.y, 30, 95);
  expect(await field(page, 1)).toBeLessThan(0);
  expect(await field(page, 0)).toBe(0);
  expect(await field(page, 2)).toBe(0);
  await page.keyboard.press('Control+z');
  await drag(page, up.x + up.head / 3, up.y, -40, -90);
  expect(await field(page, 1)).toBeGreaterThan(0);
  await page.keyboard.press('Control+z');
  await page.locator('#angle').selectOption('top');
  expect(await arrows(page)).toHaveLength(0);
  const r = await canvas(page).boundingBox();
  await page.keyboard.down('Shift');
  await drag(page, r.x + r.width/2, r.y + r.height/2, 0, 85);
  await page.keyboard.up('Shift');
  expect(await field(page, 1)).toBe(0);
  await page.locator('#angle').selectOption('iso');
  expect(await arrows(page)).toHaveLength(2);
  await page.locator('header > [data-action=present]').click();
  expect(await arrows(page)).toHaveLength(0);
});

test('left marquee selects and moves a group, middle rotates, right pans', async ({page}) => {
  for (let i = 0; i < 3; i++) await page.locator('.library [data-action="add:box"]').click();
  await page.locator('#angle').selectOption('top');
  const r = await canvas(page).boundingBox();
  const selected = page.locator('#objects button[aria-pressed=true]');
  const startX = r.x + r.width * 0.65, startY = r.y + r.height * 0.8;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(r.x + 10, r.y + 75);
  await expect(page.locator('.marquee')).toBeVisible();
  await page.mouse.up();
  await expect(selected).toHaveCount(2);
  await expect(page.locator('#angle')).toHaveValue('top');
  await drag(page, r.x + r.width/2, r.y + r.height/2, 0, 85);
  await expect(selected).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(page.locator('#objects button')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(page.locator('#objects button')).toHaveCount(3);
  const depth = [];
  for (let i = 0; i < 3; i++) {
    await page.locator('#objects button').nth(i).click();
    depth.push(await field(page, 2));
  }
  expect(depth[0]).toBeGreaterThan(0);
  expect(depth[0]).toBe(depth[1]);
  expect(depth[2]).toBe(0);
  await drag(page, startX, startY, 35, -70, 'right');
  await expect(page.locator('#angle')).toHaveValue('top');
  await drag(page, startX, startY, 30, -115, 'middle');
  await expect(page.locator('#angle')).toHaveValue('free');
  await expect.poll(async () => (await arrows(page)).length).toBeGreaterThan(0);
});

test('lifting a selection changes both heights in one undoable gesture', async ({page}) => {
  await page.locator('.library [data-action="add:box"]').click();
  await page.locator('.library [data-action="add:box"]').click();
  const heights = async () => {
    const rows = page.locator('#objects button');
    await rows.first().click();
    const first = await field(page, 1);
    await rows.last().click();
    return [first, await field(page, 1)];
  };
  const initial = await heights();
  await page.locator('#angle').selectOption('iso');
  const r = await canvas(page).boundingBox();
  await drag(page, r.x + 10, r.y + 70, r.width - 20, r.height - 100);
  await expect(page.locator('#objects button[aria-pressed=true]')).toHaveCount(2);
  const [up] = await arrows(page);
  await drag(page, up.x, up.y, 0, -85);
  const moved = await heights();
  const delta = moved[0] - initial[0];
  expect(delta).toBeGreaterThan(0);
  expect(moved[1] - initial[1]).toBe(delta);
  await page.keyboard.press('Control+z');
  expect(await heights()).toEqual(initial);
});
