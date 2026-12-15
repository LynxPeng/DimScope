import { test, expect } from '@playwright/test';

const center = async (locator) => {
  const box = await locator.boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const grip = (page, dir) => page.locator('[data-grip="' + dir + '"]');
const value = async (page, key) => Number(await page.locator('[data-field="' + key + '"]').inputValue());
async function drag(page, dir, dx, dy, cancel = false) {
  const p = await center(grip(page, dir));
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + dx, p.y + dy, { steps: 5 });
  if (cancel) await page.keyboard.press('Escape');
  await page.mouse.up();
}
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.locator('.actions [data-action=new]').click();
  await page.locator('.library [data-action="add:uml"]').click();
  await page.locator('#angle').selectOption('top');
});
test('corner scales from the opposite corner, side resizes and cancel restores geometry', async ({ page }) => {
  await expect(page.locator('[data-grip]:visible')).toHaveCount(8);
  const fixed = await center(grip(page, 'nw'));
  await drag(page, 'se', -90, -55);
  const w = await value(page, 'size:0'),
    d = await value(page, 'size:2');
  expect(w).toBeLessThan(6.4);
  expect(w / d).toBeCloseTo(1.6, 2);
  const after = await center(grip(page, 'nw'));
  expect(Math.hypot(fixed.x - after.x, fixed.y - after.y)).toBeLessThan(1);
  await drag(page, 'e', 60, 0, true);
  expect(await value(page, 'size:0')).toBe(w);
  await drag(page, 'e', 60, 0);
  expect(await value(page, 'size:0')).toBeGreaterThan(w);
  expect(await value(page, 'size:2')).toBe(d);
  await page.keyboard.press('Control+z');
  expect(await value(page, 'size:0')).toBe(w);
  await page.keyboard.press('Control+z');
  expect(await value(page, 'size:0')).toBe(6.4);
  expect(await value(page, 'position:0')).toBe(0);
  await page.locator('#angle').selectOption('iso');
  await drag(page, 'se', 45, 40);
  expect(await value(page, 'size:0')).toBeGreaterThan(6.4);
});
test('edge-on views expose just the visible axis without overlapping handles', async ({ page }) => {
  await page.locator('#angle').selectOption('front');
  await expect(page.locator('[data-grip]:visible')).toHaveCount(2);
  await drag(page, 'e', -40, 0);
  const w = await value(page, 'size:0');
  expect(w).toBeLessThan(6.4);
  expect(await value(page, 'size:2')).toBe(4);
  await page.locator('#angle').selectOption('side');
  await expect(page.locator('[data-grip]:visible')).toHaveCount(2);
  await drag(page, 's', 40, 0);
  expect(await value(page, 'size:0')).toBe(w);
  expect(await value(page, 'size:2')).toBeLessThan(4);
});
test('double-click edits all class fields in a single undoable change and respects presentation', async ({
  page,
}) => {
  const canvas = page.locator('#stage canvas');
  await canvas.dblclick();
  const form = page.getByRole('dialog');
  await expect(form).toBeVisible();
  await form.getByLabel('类名').fill('Pipeline');
  await form.getByLabel('所属模块').fill('net');
  await form.getByLabel('属性').fill('size: int\nname: str');
  await form.getByLabel('方法').fill('+ forward()');
  await form.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.locator('[data-field=name]')).toHaveValue('Pipeline');
  await expect(page.locator('[data-field="data:attributes"]')).toHaveValue('size: int\nname: str');
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-field=name]')).toHaveValue('UML 类');
  await page.keyboard.press('Control+y');
  await canvas.dblclick();
  await form.getByLabel('类名').fill('Canceled');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-field=name]')).toHaveValue('Pipeline');
  await page.locator('header > [data-action=present]').click();
  await expect(page.locator('[data-grip]:visible')).toHaveCount(0);
  await canvas.dblclick();
  await expect(form).not.toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#sync')).toHaveText('草稿已保存');
  await page.reload();
  await page.locator('.row button').first().click();
  await canvas.dblclick();
  await expect(form.getByLabel('方法')).toHaveValue('+ forward()');
});

// Compare real glyph bounds at an unchanged camera zoom, including the drag preview.
async function ink(page) {
  return page.locator('#stage canvas').evaluate((canvas) => {
    const box = canvas.getBoundingClientRect();
    const point = (dir) => {
      const grip = document.querySelector('[data-grip="' + dir + '"]').getBoundingClientRect();
      return [grip.left + grip.width / 2 - box.left, grip.top + grip.height / 2 - box.top];
    };
    const [left, top] = point('nw'),
      [right, bottom] = point('se');
    const w = Math.round(right - left),
      h = Math.round(bottom - top);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    ctx.drawImage(canvas, -left, -top, box.width, box.height);
    const data = ctx.getImageData(0, 0, w, h).data;
    const red = (x, y) => data[(y * w + x) * 4];
    let header = 10;
    while (header < h && red(w - 14, header) < 160) header++;
    function bounds(y0, y1, match) {
      let l = w,
        r = 0,
        t = h,
        b = 0;
      for (let y = y0; y < y1; y++)
        for (let x = 10; x < w - 10; x++)
          if (match(red(x, y))) {
            l = Math.min(x, l);
            r = Math.max(x, r);
            t = Math.min(y, t);
            b = Math.max(y, b);
          }
      return [l, t, r - l, b - t];
    }
    return [header, ...bounds(10, header - 3, (r) => r > 210), ...bounds(header + 5, h - 10, (r) => r < 115)];
  });
}
test('resizing changes the UML frame without stretching title or members', async ({ page }) => {
  await expect.poll(async () => (await ink(page))[3]).toBeGreaterThan(60);
  const original = await ink(page);
  async function unchanged() {
    await expect
      .poll(async () => Math.max(...(await ink(page)).map((v, i) => Math.abs(v - original[i]))))
      .toBeLessThanOrEqual(3);
  }
  for (const [direction, dx, dy] of [
    ['e', -0.5, 0],
    ['s', 0, 0.06],
    ['se', 0.07, 0.07],
  ]) {
    const p = await center(grip(page, direction)),
      a = await center(grip(page, 'nw')),
      b = await center(grip(page, 'se'));
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + (b.x - a.x) * dx, p.y + (b.y - a.y) * dy, { steps: 3 });
    await unchanged();
    await page.mouse.up();
    await unchanged();
  }
  expect(await value(page, 'size:0')).toBeLessThan(4);
  expect(await value(page, 'size:2')).toBeGreaterThan(4);
});

test('numeric frame edits reveal extra rows and preserve the full text after reopening', async ({ page }) => {
  const title = '订单ServiceController';
  const attributes = Array.from({ length: 9 }, (_, i) => '+ member' + i + ': string').join('\n');
  const canvas = page.locator('#stage canvas');
  await canvas.dblclick();
  const form = page.getByRole('dialog');
  await form.getByLabel('类名').fill(title);
  await form.getByLabel('属性').fill(attributes);
  await form.getByLabel('属性').press('Control+Enter');
  async function dimension(axis, value) {
    const input = page.locator('[data-field="size:' + axis + '"]');
    await input.fill(String(value));
    await input.press('Tab');
  }
  await dimension(0, 3);
  await dimension(2, 2.2);
  await expect.poll(async () => (await ink(page))[3]).toBeGreaterThan(60);
  const compact = await ink(page);
  await dimension(2, 4);
  await expect.poll(async () => (await ink(page))[8]).toBeGreaterThan(compact[8] + 100);
  await dimension(0, 6.4);
  await expect.poll(async () => (await ink(page))[3]).toBeGreaterThan(compact[3] + 100);
  expect(Math.abs((await ink(page))[4] - compact[4])).toBeLessThanOrEqual(3);
  await page.locator('#angle').focus();
  await page.keyboard.press('Control+z');
  expect(await value(page, 'size:0')).toBe(3);
  await expect(page.locator('#sync')).toHaveText('草稿已保存');
  await page.reload();
  await page.locator('.row button').first().click();
  await canvas.dblclick();
  await expect(form.getByLabel('类名')).toHaveValue(title);
  await expect(form.getByLabel('属性')).toHaveValue(attributes);
});
