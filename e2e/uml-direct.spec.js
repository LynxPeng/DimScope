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
