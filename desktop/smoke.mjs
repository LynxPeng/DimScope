import { _electron as electron, expect } from '@playwright/test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

const executablePath = path.resolve(process.argv[2] || 'release/win-unpacked/DimScope.exe');
const profile = await mkdtemp(path.join(tmpdir(), 'DimScope 测试 '));
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (/^(path|python.*|conda.*|git_.*|uml_.*|deepseek_api_key|electron_run_as_node)$/i.test(key)) delete env[key];
}
env.PATH = path.join(process.env.SystemRoot, 'System32');

async function checkWindow(check) {
  const app = await electron.launch({ executablePath, args: [`--user-data-dir=${profile}`], env, timeout: 45000 });
  try {
    const page = await app.firstWindow({ timeout: 45000 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') console.error(message.text());
    });
    page.on('response', response => {
      if (!response.ok()) console.error(response.status(), response.url());
    });
    await expect(page.locator('#edit-diagram')).toBeEnabled({ timeout: 35000 });
    await expect(page.locator('#browse-repo')).toBeVisible();
    await check(page, app);
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
}

try {
  await checkWindow(async page => {
    await page.locator('#edit-diagram').click();
    await page.locator('#add-class').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('类名', { exact: true }).fill('DesktopDraft');
    await dialog.getByRole('button', { name: '添加', exact: true }).click();
    await expect(page.locator('#inspector h2')).toHaveText('DesktopDraft');
    await page.locator('#city-toggle').click();
    await expect(page.locator('#cv-loader')).toHaveCSS('pointer-events', 'none', { timeout: 45000 });
    await page.locator('#cv-prev').click();
    await page.locator('#city-toggle').click();
    await expect(page.locator('#inspector h2')).toHaveText('DesktopDraft');
  });
  await checkWindow(async (page, app) => {
    await page.locator('#search').fill('DesktopDraft');
    await expect(page.getByRole('button', { name: 'DesktopDraft', exact: true })).toBeVisible();

    const repo = path.join(profile, 'Java 仓库');
    await mkdir(repo);
    const git = (...args) => execFileSync(path.join(path.dirname(executablePath), 'resources/git/cmd/git.exe'),
      ['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.org', ...args], { env, windowsHide: true });
    git('init', '--template=', '-b', 'main');
    await writeFile(path.join(repo, 'Sample.java'), 'package demo; public class Sample {}');
    git('add', 'Sample.java');
    git('commit', '--no-gpg-sign', '-m', 'Test Java');
    await app.evaluate(({ dialog }, selected) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] });
    }, repo);
    await page.locator('#browse-repo').click();
    await expect(page.locator('#repo-path')).toHaveValue(repo);
    await expect(page.locator('#scope')).toHaveValue('');
    await expect(page.locator('#language')).toHaveValue('auto');
    await page.locator('#project-form button[type="submit"]').click();
    await expect(page.locator('#project-language')).toHaveText('Java', { timeout: 15000 });
    await expect(page.locator('#class-count')).toHaveText('1');
  });
  console.log('Packaged app passed Python, editor, city, restart, folder picker and Java checks.');
} finally {
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 });
}
