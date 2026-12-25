import { test, expect } from '@playwright/test';
const field = (page, key) => page.locator('[data-chart="' + key + '"]');
const click = (page, key) =>
  page
    .locator('[data-action="' + key + '"]:visible')
    .first()
    .click();
const change = async (input, x) => {
  await input.fill(String(x));
  await input.press('Tab');
};
async function open(page, key) {
  await page.goto('/');
  await click(page, 'template:' + key);
  await expect(page.locator('.sp-panel')).toBeVisible();
}
test('rank identity, group isolation and swapped outer axis survive saving and reopening', async ({ page }) => {
  await open(page, 'mesh4');
  await field(page, 'rank').selectOption('2');
  await field(page, 'group').selectOption('CP');
  await expect(page.locator('.sp-panel')).toContainText('R0、R2');
  await field(page, 'axis3').selectOption('CP');
  await expect(field(page, 'axis2')).toHaveValue('DP');
  await field(page, 'isolate').check();
  const download = page.waitForEvent('download');
  await page.locator('.tools [data-action="save"]').click();
  const file = await (await download).path();
  await page.locator('.tools [data-action="new"]').click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.tools [data-action="open"]').click();
  await (await chooser).setFiles(file);
  await expect(field(page, 'rank')).toHaveValue('2');
  await expect(field(page, 'axis3')).toHaveValue('CP');
  await expect(field(page, 'isolate')).toBeChecked();
  await expect(page.locator('.sp-panel')).toContainText('R0、R2');
  await change(field(page, 'countTP'), 8);
  await change(field(page, 'countCP'), 8);
  await expect(page.locator('.toast')).toContainText('128');
  await expect(field(page, 'countCP')).toHaveValue('2');
});
test('3D pipeline comparison, ring trace and synchronization share editable controls', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await open(page, 'pipeline');
  await field(page, 'plan').selectOption('1f1b');
  await field(page, 'batch').selectOption('3');
  await change(field(page, 'batches'), 2);
  await expect(field(page, 'batch')).toHaveValue('1');
  await page.locator('.tools [data-action=undo]').click();
  await expect(field(page, 'batch')).toHaveValue('3');
  await page.locator('.brand').click();
  await click(page, 'template:ring');
  await field(page, 'shard').selectOption('2');
  await field(page, 'round').fill('2');
  await expect(page.locator('.sp-panel')).toContainText('R2 → R3 → R0');
  await page.locator('.brand').click();
  await click(page, 'template:sync');
  await field(page, 'rank').selectOption('0');
  await expect(page.locator('.sp-panel')).toContainText('R0 等待 5 ms');
  await change(field(page, 'arrival'), 15);
  await expect(page.locator('.sp-panel')).toContainText('最后到达　R0');
  await expect(page.locator('.sp-panel')).toContainText('R0 等待 0 ms');
  await page.locator('header > [data-action=present]').click();
  await expect(page.locator('.sp-panel')).toBeHidden();
  expect(errors).toEqual([]);
});
test('select and drag a GPU task in 3D, cancel, compare, edit and check conflicting intervals', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, 'streams');
  const box = await page.locator('canvas').boundingBox();
  const x = box.x + box.width * 0.31,
    y = box.y + box.height * 0.44;
  await page.mouse.click(x, y);
  await expect(field(page, 'task')).toHaveValue('1');
  await field(page, 'predecessor').selectOption('2');
  await expect(page.locator('.toast')).toContainText('循环');
  const drag = async () => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 60, y, { steps: 4 });
  };
  await drag();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(field(page, 'start')).toHaveValue('1');
  await page.keyboard.down('Alt');
  await drag();
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect(field(page, 'duration')).not.toHaveValue('3');
  await page.locator('.tools [data-action=undo]').click();
  await expect(field(page, 'duration')).toHaveValue('3');
  await drag();
  await page.mouse.up();
  await expect(field(page, 'start')).not.toHaveValue('1');
  await expect(page.locator('.sp-warning').first()).toBeVisible();
  await click(page, 'chart:serial');
  await expect(page.locator('.sp-panel')).toContainText('13 ms');
  await click(page, 'chart:overlap');
  await expect(page.locator('.sp-panel')).toContainText('10 ms');
  await click(page, 'chart:add');
  await expect(field(page, 'task').locator('option')).toHaveCount(11);
  await click(page, 'chart:remove');
  await expect(field(page, 'task').locator('option')).toHaveCount(10);
});
test('new free document supports nested, movable and collapsible spaces', async ({ page }) => {
  await page.goto('/');
  await page.locator('.actions [data-action=new]').click();
  await page.locator('.library [data-action="add:box"]').click();
  await click(page, 'wrap');
  await click(page, 'wrap');
  await change(page.locator('[data-field="position:0"]'), 8);
  await click(page, 'fold');
  await expect(page.locator('#objects button')).toHaveCount(1);
  await click(page, 'fold');
  await expect(page.locator('#objects button')).toHaveCount(3);
  await page.locator('#objects button').first().click();
  await expect(page.locator('[data-field="position:0"]')).toHaveValue('8');
  await expect(page.locator('.sp-note')).toContainText('0 / 0 / 0');
  await page.locator('#objects button').last().click();
  await click(page, 'unwrap');
  await expect(page.locator('#objects button')).toHaveCount(2);
});
