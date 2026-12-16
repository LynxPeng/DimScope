import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.welcome')).toBeVisible();
});
test('start with no open document, create, connect, edit, undo and present read only', async ({ page }) => {
  await expect(page.locator('canvas')).toHaveCount(0);
  await page.locator('.actions [data-action=new]').click();
  await expect(page.locator('#stats')).toContainText('0 个图形');
  await page.locator('.library [data-action="add:box"]').click();
  await page.locator('.library [data-action="add:sphere"]').click();
  await page.locator('.tools [data-action=link]').click();
  await page.locator('#objects button').first().click();
  await page.locator('#objects button').nth(1).click();
  await expect(page.locator('#stats')).toContainText('1 条连线');
  await page.locator('#objects button').first().click();
  const name = page.locator('[data-field=name]');
  await name.fill('新节点');
  await name.press('Tab');
  await expect(page.locator('#objects')).toContainText('新节点');
  await page.locator('.tools [data-action=delete]').click();
  await expect(page.locator('#stats')).toContainText('0 条连线');
  await page.keyboard.press('Control+z');
  await page.locator('header > [data-action=present]').click();
  await expect(page.locator('.tools')).toBeHidden();
  await page.locator('#angle').selectOption('top');
  await page.locator('#angle').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('.tools')).toBeVisible();
  await page.locator('header > [data-action=present]').click();
  await page.keyboard.press('Delete');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Escape');
  await expect(page.locator('#stats')).toContainText('2 个图形');
  await expect(page.locator('#objects')).toContainText('新节点');
  await expect(page.locator('#stats')).toContainText('1 条连线');
  await expect(page.locator('#sync')).toHaveText('草稿已保存');
  await page.reload();
  await expect(page.locator('.welcome')).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(0);
  await page.locator('.row button').first().click();
  await expect(page.locator('#objects')).toContainText('新节点');
  await expect(page.locator('#stats')).toContainText('1 条连线');
});

test('drag from the library, move on the grid, adjust height and export a picture', async ({ page }) => {
  await page.locator('.actions [data-action=new]').click();
  const canvas = page.locator('#stage canvas');
  await page.locator('.library [data-action="add:server"]').dragTo(canvas);
  await expect(page.locator('#stats')).toContainText('1 个图形');
  const box = await canvas.boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 98, y, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('[data-field="position:0"]')).not.toHaveValue('0');
  await page.keyboard.down('Shift');
  await page.mouse.down();
  await page.mouse.move(x + 98, y - 80, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(page.locator('[data-field="position:1"]')).not.toHaveValue('0');
  const image = page.waitForEvent('download');
  await page.locator('.tools [data-action=png]').click();
  expect((await image).suggestedFilename()).toMatch(/\.png$/);
});

test('invalid file or import leaves active template intact, valid file opens as a new document', async ({
  page,
}) => {
  await page.locator('[data-action="template:network"]').click();
  const name = await page.locator('#title').inputValue();
  await page.locator('[data-action=in]').click();
  await page.locator('summary').filter({ hasText: '视图' }).click();
  await page.locator('[data-action=remember]').click();
  const download = page.waitForEvent('download');
  await page.locator('.tools [data-action=save]').click();
  const saved = await (await download).path();
  await page.locator('.tools [data-action=import]').click();
  await page.locator('[name=path]').fill('Z:/missing-dimscope-test');
  await page.locator('dialog [type=submit]').click();
  await expect(page.locator('[role=alert]')).not.toBeEmpty();
  await page.keyboard.press('Escape');
  const load = async (file) => {
    const picker = page.waitForEvent('filechooser');
    await page.locator('.tools [data-action=open]').click();
    await (await picker).setFiles(file);
  };
  await load({ name: 'bad.dimscope', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await expect(page.locator('.toast')).toContainText('格式无效');
  await expect(page.locator('#title')).toHaveValue(name);
  await page.locator('.tools [data-action=new]').click();
  await load(saved);
  await expect(page.locator('#title')).toHaveValue(name);
  await expect(page.locator('#stats')).toContainText('6 个图形');
  await expect(page.locator('#zoom')).toHaveText('125%');
});

test('explicit project import creates editable UML and analysis has a way home', async ({ page }) => {
  await page.locator('.actions [data-action=import]').click();
  await page.locator('#sample').click();
  await expect(page.locator('[name=path]')).not.toHaveValue('');
  await page.locator('dialog [type=submit]').click();
  await expect(page.locator('#objects')).toContainText('TinyDB', { timeout: 15000 });
  await page.locator('#objects button').first().click();
  await page.locator('[data-field="data:methods"]').fill('newMethod()');
  await page.locator('[data-field="data:methods"]').press('Tab');
  await expect(page.locator('[data-field="data:methods"]')).toHaveValue('newMethod()');
  await page.locator('summary').filter({ hasText: '工具' }).click();
  await page.locator('nav [data-action=project]').click();
  await expect(page.locator('#city-toggle')).toBeEnabled({ timeout: 15000 });
  await page.locator('a.brand').click();
  await expect(page.locator('.welcome')).toBeVisible();
});

test('a burst of zoom commands draws once with the final zoom level', async ({page}) => {
  await page.locator('.actions [data-action=new]').click();
  const before = await page.locator('#zoom').innerText();
  const renders = await page.locator('#stage canvas').evaluate(async canvas => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    await frame();
    const gl = canvas.getContext('webgl2');
    const clear = gl.clear;
    let count = 0;
    gl.clear = function(mask) {
      count++;
      return clear.call(this, mask);
    };
    for (let i = 0; i < 12; i++) document.querySelector('[data-action=in]').click();
    await frame();
    gl.clear = clear;
    return count;
  });
  expect(renders).toBe(1);
  await expect(page.locator('#zoom')).not.toHaveText(before);
});
