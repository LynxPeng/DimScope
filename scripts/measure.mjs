import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
const browser = await chromium.launch({channel: 'chrome', headless: true});
try {
  const page = await browser.newPage({viewport: {width: 1600, height: 1000}});
  const start = performance.now();
  await page.goto(new URL('/?workspace=project', process.env.DIMSCOPE_TEST_URL || 'http://127.0.0.1:8765').href);
  await page.locator('#status').filter({hasText: '已就绪'}).waitFor();
  const initialMs = Math.round(performance.now() - start);
  await page.getByRole('button', {name: '水平类框', exact: true}).click();
  const rendered = await page.evaluate(async () => {
    const gl = document.querySelector('canvas').getContext('webgl2');
    const extension = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    let frames = 0; const start = performance.now();
    await new Promise(resolve => {function tick() {frames++; if (performance.now() - start < 2000) requestAnimationFrame(tick); else resolve();} requestAnimationFrame(tick);});
    return {renderer, fps: Math.round(frames * 1000 / (performance.now() - start)), visibleMetrics: document.querySelector('#metrics').textContent, status: document.querySelector('#status').textContent};
  });
  const report = {date: new Date().toISOString(), viewport: '1600x1000', browser: browser.version(), initialMs, ...rendered};
  await mkdir('artifacts', {recursive: true});
  await writeFile('artifacts/performance.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally { await browser.close(); }
