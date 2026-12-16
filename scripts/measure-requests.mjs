import {chromium} from '@playwright/test';
import {mkdir, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';

const browser=await chromium.launch({channel:'chrome',headless:true});
const report={date:new Date().toISOString(),browser:browser.version(),viewport:'1600x1000',errors:[]};
await mkdir('artifacts',{recursive:true});
try {
  const page=await browser.newPage({viewport:{width:1600,height:1000}});
  page.on('pageerror',e=>report.errors.push(e.message));
  await page.goto(new URL('/?workspace=project', process.env.DIMSCOPE_TEST_URL || 'http://127.0.0.1:8765').href);
  await page.locator('#status').filter({hasText:'已就绪'}).waitFor();
  await page.locator('#repo-path').fill(resolve('samples/requests'));
  await page.locator('#scope').fill('src/requests');
  const nextGraph=page.waitForResponse(r=>r.url().includes('/api/graph?') && r.status()===200);
  const start=performance.now();
  await page.getByRole('button',{name:'打开项目',exact:true}).click();
  const response=await nextGraph, graph=await response.json();
  await page.locator('#status').filter({hasText:'已就绪'}).waitFor();
  report.loadMs=Math.round(performance.now()-start);
  report.commit=graph.commit;report.stats=graph.stats;report.analysisMs=graph.analysisMs;
  report.layers=[...new Set(graph.nodes.map(n=>n.layer))].map(layer=>({layer,classes:graph.nodes.filter(n=>n.layer===layer).length}));
  report.diagnostics=graph.diagnostics.length;
  await page.screenshot({path:'artifacts/requests-overview.png',fullPage:true});
  async function sampleFrames(interact) {
    const frames=page.evaluate(async()=>{
      const gl=document.querySelector('canvas').getContext('webgl2'),ext=gl.getExtension('WEBGL_debug_renderer_info');
      const renderer=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);
      const intervals=[];let last=performance.now();const start=last;
      await new Promise(done=>{function tick(now){intervals.push(now-last);last=now;if(now-start<2500)requestAnimationFrame(tick);else done();}requestAnimationFrame(tick);});
      const sorted=intervals.slice().sort((a,b)=>a-b);
      return {renderer,fps:Math.round(intervals.length*1000/(last-start)),p95FrameMs:Math.round(sorted[Math.floor(sorted.length*.95)]*10)/10,over50ms:intervals.filter(n=>n>50).length,metrics:document.querySelector('#metrics').textContent};
    });
    if(interact){const box=await page.locator('canvas').boundingBox();await page.mouse.move(box.x+box.width*.5,box.y+box.height*.5);await page.mouse.down();await page.mouse.move(box.x+box.width*.65,box.y+box.height*.6,{steps:50});await page.mouse.move(box.x+box.width*.45,box.y+box.height*.5,{steps:50});await page.mouse.up();}
    return await frames;
  }
  report.idle=await sampleFrames(false);report.orbit=await sampleFrames(true);
  const before=performance.now();await page.locator('.range-ticks button[data-layer="1"]').click();
  report.isolateMs=Math.round(performance.now()-before);
  report.planarEdges=await page.locator('#viewport').getAttribute('data-planar-edges');
  await page.screenshot({path:'artifacts/requests-layer1.png',fullPage:true});
  await page.locator('#search').fill('Response');
  await page.getByRole('button',{name:'Response',exact:true}).click();
  await page.getByRole('button',{name:'聚焦此类',exact:true}).click();
  report.focusWorks=await page.locator('#inspector h2').innerText()==='Response';
  await page.screenshot({path:'artifacts/requests-response.png',fullPage:true});
  await page.locator('#search').fill('');
  await page.getByRole('button',{name:'取消选择',exact:true}).click();
  await page.getByRole('button',{name:'恢复全图',exact:true}).click();
  await writeFile('artifacts/requests-performance.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
} finally {await browser.close();}
