import {chromium,expect} from '@playwright/test';
import {writeFile} from 'node:fs/promises';
const browser=await chromium.launch({channel:'chrome',headless:true});
const report={errors:[],workers:0};
try{
 const page=await browser.newPage({viewport:{width:1920,height:1080}});
 page.on('pageerror',e=>report.errors.push(e.message));page.on('worker', worker => {
   if (new URL(worker.url()).pathname.split('/').pop().startsWith('elk-worker')) report.workers++;
 });
 // Read existing graph and saved architecture only; never call the model.
 await page.goto(new URL('/?workspace=project', process.env.DIMSCOPE_TEST_URL || 'http://127.0.0.1:8765').href);
 await expect(page.locator('#viewport')).toHaveAttribute('data-view','architecture');
 await expect(page.locator('#status')).toContainText('已就绪');
 report.classes=await page.locator('#class-count').textContent();report.edges=await page.locator('#edge-count').textContent();
 await page.screenshot({path:'artifacts/elk-requests-overview.png',fullPage:true});
 await page.locator('.range-ticks button[data-layer="3"]').click();
 await page.screenshot({path:'artifacts/elk-requests-layer3.png',fullPage:true});
 report.key=await page.locator('#viewport').getAttribute('data-layout-key');const before=report.workers;
 await page.reload();await expect(page.locator('#viewport')).toHaveAttribute('data-view','architecture');
 await expect(page.locator('#status')).toContainText('已恢复固定布局');
 expect(await page.locator('#viewport').getAttribute('data-layout-key')).toBe(report.key);
 report.reloadWorkers=report.workers-before;expect(report.reloadWorkers).toBe(0);expect(report.errors).toEqual([]);
 await writeFile('artifacts/elk-browser-report.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await browser.close();}
