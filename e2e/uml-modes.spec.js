import { test, expect } from '@playwright/test';

const picker = (page) => page.locator('#diagram-mode');
const code = (page) => page.locator('[data-action=uml-code]');
const source = (page) => page.locator('#uml-source');
const apply = (page) => page.locator('.uml-editor [type=submit]');
const newFile = (page) => page.locator('.tools [data-action=new]').click();
const add = (page, key) => page.locator('.library [data-action="add:' + key + '"]');
const rows = (page) => page.locator('#objects button');

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.locator('.actions [data-action=new]').click();
});

test('14 modes render their samples, regenerate text and allow undo and redo', async ({ page }) => {
  test.setTimeout(65000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const options = await picker(page)
    .locator('optgroup option')
    .evaluateAll((nodes) => nodes.map((n) => n.value));
  expect(new Set(options).size).toBe(14);
  for (const mode of options) {
    await newFile(page);
    await picker(page).selectOption(mode);
    await code(page).click();
    await page.locator('.uml-editor [name=example]').click();
    await apply(page).click();
    await expect(source(page)).toBeHidden();
    expect(await rows(page).count()).toBeGreaterThanOrEqual(2);
    await code(page).click();
    await expect(source(page)).toHaveValue(/@startuml[\s\S]* as [\s\S]*@enduml/);
    await page.locator('.uml-editor [name=check]').click();
    await expect(page.locator('.uml-editor output')).toContainText('新增 0 个节点，移除 0 个节点、0 条关系');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+z');
    await expect(rows(page)).toHaveCount(0);
    await page.keyboard.press('Control+y');
    await expect(rows(page).first()).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('free mode, filtered library and insert menu, incompatible switching and drops are non-destructive', async ({
  page,
}) => {
  await expect(picker(page)).toHaveValue('free');
  await expect(code(page)).toBeHidden();
  await add(page, 'box').click();
  await picker(page).selectOption('class');
  await expect(picker(page)).toHaveValue('free');
  await expect(rows(page)).toHaveCount(1);
  await newFile(page);
  await picker(page).selectOption('class');
  await expect(add(page, 'server')).toHaveCount(0);
  await expect(add(page, 'actor')).toHaveCount(0);
  await expect(add(page, 'interface')).toBeVisible();
  await page.locator('nav').getByText('插入', { exact: true }).click();
  await expect(page.locator('nav [data-action="add:box"]')).toBeHidden();
  await expect(page.locator('nav [data-action="add:uml"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('#stage canvas').evaluate((el) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('application/x-dimscope', 'box');
    el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
  });
  await expect(rows(page)).toHaveCount(0);
  await add(page, 'uml').click();
  await picker(page).selectOption('free');
  await expect(add(page, 'server')).toBeVisible();
  await page.locator('.tools [data-action=undo]').click();
  await expect(picker(page)).toHaveValue('class');
  await expect(rows(page)).toHaveCount(1);
});

test('UML changes preserve existing 3D edits, report errors and confirm removals; drafts restore mode', async ({
  page,
}) => {
  await picker(page).selectOption('class');
  await add(page, 'uml').click();
  const input = (key) => page.locator('[data-field="' + key + '"]');
  for (const [key, value] of [
    ['name', 'Order'],
    ['position:1', '7'],
    ['size:0', '9'],
  ]) {
    await input(key).fill(value);
    await input(key).press('Tab');
  }
  await code(page).click();
  const text = await source(page).inputValue();
  expect(text).toContain('class "Order" as Order');
  await source(page).fill(text.replace('@enduml', 'actor Invalid\n@enduml'));
  await apply(page).click();
  await expect(page.locator('.uml-editor output')).toContainText('第 ');
  await expect(rows(page)).toHaveCount(1);
  await source(page).fill(
    text.replace('"Order"', '"Purchase"').replace('@enduml', 'class Item\nOrder *-- Item : lines\n@enduml'),
  );
  await source(page).press('Control+Enter');
  await expect(rows(page)).toHaveCount(3);
  await rows(page).first().click();
  await expect(input('name')).toHaveValue('Purchase');
  await expect(input('position:1')).toHaveValue('7');
  await expect(input('size:0')).toHaveValue('9');
  await rows(page).nth(1).click();
  await expect(input('position:1')).toHaveValue('7');
  await rows(page).last().click();
  await expect(input('kind')).toHaveValue('composition');
  await expect(input('kind').locator('option[value=message]')).toHaveCount(0);
  await input('kind').selectOption('aggregation');
  await code(page).click();
  await expect(source(page)).toHaveValue(/Order o-- Item : lines/);
  await source(page).fill('class Item');
  await apply(page).click();
  await expect(apply(page)).toHaveText('确认移除并应用');
  await expect(rows(page)).toHaveCount(3);
  await apply(page).click();
  await expect(rows(page)).toHaveCount(1);
  await page.locator('.tools [data-action=undo]').click();
  await expect(rows(page)).toHaveCount(3);
  await page.locator('.brand').click();
  await page.locator('#recent [data-action^="recent:"]').first().click();
  await expect(picker(page)).toHaveValue('class');
  await expect(rows(page)).toHaveCount(3);
});
