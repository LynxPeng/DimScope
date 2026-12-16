import {test, expect} from '@playwright/test';

const canvas = page => page.locator('#stage canvas');
const menu = page => page.getByRole('menu', {name: '画布快捷菜单'});
const settings = page => page.getByRole('dialog', {name: '鼠标设置'});

async function openSettings(page) {
  await page.locator('nav').getByText('工具', {exact:true}).click();
  await page.locator('nav [data-action=mouse]').click();
  await expect(settings(page)).toBeVisible();
}

async function drag(page, button, dx, dy, back = false) {
  const r = await canvas(page).boundingBox();
  const x = r.x + 55, y = r.y + 170;
  await page.mouse.move(x, y);
  await page.mouse.down({button});
  await page.mouse.move(x + dx, y + dy, {steps: 4});
  if (back) await page.mouse.move(x, y);
  await page.mouse.up({button});
}

test.beforeEach(async ({page}) => {
  await page.goto('/');
  await page.locator('.actions [data-action=new]').click();
  await page.locator('.library [data-action="add:uml"]').click();
  await page.locator('#angle').selectOption('top');
});

test('right click tolerates jitter, drag never opens the menu, middle pans and Shift+middle orbits', async ({page}) => {
  const angle = page.locator('#angle');
  const corner = page.locator('[data-grip=nw]');
  const start = await corner.boundingBox();
  await drag(page, 'right', 2, 1);
  await expect(menu(page)).toBeVisible();
  await expect(menu(page).locator('[data-action=fit]')).toBeVisible();
  await expect(angle).toHaveValue('top');
  expect(await corner.boundingBox()).toEqual(start);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
  await expect(corner).toBeVisible();
  await drag(page, 'middle', 45, 30);
  await expect(angle).toHaveValue('top');
  await expect.poll(async () => (await corner.boundingBox()).x - start.x).toBeCloseTo(45, 0);
  await drag(page, 'right', 95, -90, true);
  await expect(menu(page)).toBeHidden();
  await expect(angle).toHaveValue('free');
  await angle.selectOption('top');
  await page.keyboard.down('Shift');
  await drag(page, 'middle', 0, -100);
  await page.keyboard.up('Shift');
  await expect(angle).toHaveValue('free');
  await expect(menu(page)).toBeHidden();
});

test('object menu edits the clicked node, canvas menu undoes and presentation stays read-only', async ({page}) => {
  const r = await canvas(page).boundingBox();
  const right = () => page.mouse.click(r.x + r.width / 2, r.y + r.height / 2, {button: 'right'});
  await page.locator('#stage canvas').click({position:{x:40,y:95}});
  await right();
  await expect(page.locator('#objects [aria-pressed=true]')).toHaveCount(1);
  await menu(page).getByRole('menuitem', {name: '编辑内容'}).click();
  await expect(page.getByLabel('类名')).toBeVisible();
  await page.keyboard.press('Escape');
  await right();
  await menu(page).locator('[data-action=delete]').click();
  await expect(page.locator('#objects button')).toHaveCount(0);
  await page.mouse.click(r.x + r.width - 5, r.y + r.height - 5, {button:'right'});
  await expect(menu(page)).toBeInViewport({ratio: 1});
  await menu(page).locator('[data-action=undo]').click();
  await expect(page.locator('#objects button')).toHaveCount(1);
  await page.locator('header > [data-action=present]').click();
  await right();
  await expect(menu(page)).toBeVisible();
  await expect(menu(page).locator('[data-action=delete]')).toHaveCount(0);
  await menu(page).locator('[data-action=exit]').click();
  await expect(page.locator('.tools')).toBeVisible();
});

test('presets, conflict detection, custom bindings, persistence and reset', async ({page}) => {
  await openSettings(page);
  const form = settings(page);
  const save = () => form.getByRole('button', {name:'保存'}).click();
  await form.getByLabel('操作预设').selectOption('3ds Max');
  await save();
  await drag(page, 'right', 60, -85);
  await expect(page.locator('#angle')).toHaveValue('top');
  await expect(menu(page)).toBeHidden();
  await page.keyboard.down('Alt');
  await drag(page, 'middle', 60, -85);
  await page.keyboard.up('Alt');
  await expect(page.locator('#angle')).toHaveValue('free');
  await openSettings(page);
  await form.getByLabel('旋转视角').selectOption('middle');
  await expect(form.getByRole('button', {name:'保存'})).toBeDisabled();
  await form.getByLabel('平移视角').selectOption('right');
  await form.getByLabel('快捷菜单').selectOption('middle');
  await save();
  await page.reload();
  await openSettings(page);
  await expect(form.getByLabel('快捷菜单')).toHaveValue('middle');
  await form.getByRole('button', {name:'取消'}).click();
  await page.locator('.actions [data-action=new]').click();
  await expect(page.locator('#inspector')).toContainText('中键单击');
  await canvas(page).click({button:'middle'});
  await menu(page).locator('[data-action=mouse]').click();
  await form.getByRole('button', {name:'恢复默认'}).click();
  await save();
  await expect(page.locator('#inspector')).toContainText('右键单击');
  await canvas(page).click({button:'right'});
  await expect(menu(page)).toBeVisible();
});

test('Ctrl toggles membership, context actions keep a group, F focuses the selection', async ({page}) => {
  await page.locator('.library [data-action="add:uml"]').click();
  await page.locator('#angle').selectOption('top');
  const r = await canvas(page).boundingBox();
  const x = r.x + r.width * 0.28, y = r.y + r.height / 2;
  const selected = page.locator('#objects button[aria-pressed=true]');
  const toggle = async () => {
    await page.keyboard.down('Control');
    await page.mouse.click(x, y);
    await page.keyboard.up('Control');
  };
  await toggle();
  await expect(selected).toHaveCount(2);
  await page.mouse.click(x, y, {button:'right'});
  await expect(menu(page).locator('[data-action=delete]')).toBeVisible();
  await expect(menu(page).locator('[data-action=edit]')).toHaveCount(0);
  await expect(selected).toHaveCount(2);
  await page.keyboard.press('Escape');
  await toggle();
  await expect(selected).toHaveCount(1);
  const grip = page.locator('[data-grip=nw]');
  const before = await grip.boundingBox();
  await page.keyboard.press('f');
  await expect.poll(async () => (await grip.boundingBox()).x).toBeLessThan(before.x - 80);
});

test('custom edit button selects, double-clicks, resizes and leaves the menu on a distinct button', async ({page}) => {
  await openSettings(page);
  const form = settings(page);
  await form.getByLabel('选择与编辑').selectOption('right');
  await form.getByLabel('快捷菜单').selectOption('left');
  await form.getByLabel('旋转视角').selectOption('left');
  await form.getByRole('button', {name:'保存'}).click();
  const r = await canvas(page).boundingBox();
  const x = r.x + r.width / 2, y = r.y + r.height / 2;
  await page.mouse.click(x, y);
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.dblclick(x, y, {button:'right'});
  await expect(page.getByLabel('类名')).toBeVisible();
  await page.keyboard.press('Escape');
  const grip = await page.locator('[data-grip=se]').boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down({button:'right'});
  await page.mouse.move(grip.x - 80, grip.y - 50);
  await page.mouse.up({button:'right'});
  expect(Number(await page.locator('[data-field="size:0"]').inputValue())).toBeLessThan(6.4);
  await expect(menu(page)).toBeHidden();
});
