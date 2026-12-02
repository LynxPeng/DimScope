import {test,expect} from '@playwright/test';
test.afterEach(async({page})=>{await page.unrouteAll({behavior:'wait'});});

test('a saved plan with a failed layout can retry display without another model call',async({page})=>{
 const calls=await fixture(page);await page.goto('/');
 await expect(page.locator('#analyze-architecture')).toBeEnabled();
 await page.locator('#analyze-architecture').click();
 await expect(page.locator('#architecture-preview')).toBeVisible();
 await page.route('**/elk-worker*.js',route=>route.abort());
 await page.getByRole('button',{name:'应用方案',exact:true}).click();
 await expect(page.locator('#error')).toBeVisible();
 await expect(page.locator('#viewport')).toHaveAttribute('data-view','dependency');
 await expect(page.locator('#render-applied')).toBeVisible();
 await expect(page.locator('.architecture-layer')).toHaveCount(0);
 await page.unroute('**/elk-worker*.js');await page.locator('#render-applied').click();
 await expect(page.locator('#viewport')).toHaveAttribute('data-view','architecture');
 await expect(page.locator('#error')).toBeHidden();expect(calls()).toBe(1);
});

test('fixed geometry restores after reload without starting a layout worker',async({page})=>{
  let workers=0;page.on('worker',()=>workers++);
  await fixture(page);await page.goto('/');
  await expect(page.locator('#status')).toContainText('已就绪');
  await expect(page.locator('#viewport')).toHaveAttribute('data-layout-source','computed');
  const key=await page.locator('#viewport').getAttribute('data-layout-key'),count=workers;
  expect(count).toBeGreaterThan(0);
  await page.locator('#references').uncheck();
  await page.locator('#search').fill('Storage');
  await page.locator('#upright').click();await page.locator('#horizontal').click();
  await page.setViewportSize({width:1400,height:900});
  await expect(page.locator('#viewport')).toHaveAttribute('data-layout-key',key);
  expect(workers).toBe(count);
  await page.reload();
  await expect(page.locator('#status')).toContainText('已恢复固定布局');
  await expect(page.locator('#viewport')).toHaveAttribute('data-layout-source','cache');
  await expect(page.locator('#viewport')).toHaveAttribute('data-layout-key',key);
  expect(workers).toBe(count);
});

test('an unavailable worker reports an error and can recover on retry',async({page})=>{
  await fixture(page);
  await page.route('**/elk-worker*.js',route=>route.abort());
  await page.goto('/');
  await expect(page.locator('#error')).toContainText('布局引擎加载失败');
  await page.unroute('**/elk-worker*.js');
  await page.locator('#sample').click();
  await expect(page.locator('#status')).toContainText('已就绪');
});

test('a late layout from an earlier project cannot replace the current view',async({page})=>{
  await fixture(page);
  let release,started;
  const held=new Promise(resolve=>release=resolve),waiting=new Promise(resolve=>started=resolve);
  let requests=0;
  await page.route('**/elk-worker*.js',async route=>{if(++requests===1){started();await held;}await route.continue();});
  await page.goto('/');await waiting;
  await page.locator('#scope').fill('');await page.locator('#project-form button').click();
  await expect(page.locator('#status')).toContainText('已就绪');
  const key=await page.locator('#viewport').getAttribute('data-layout-key');
  release();
  // Wait for the superseded result to finish and its asynchronous continuation to run.
  await expect.poll(async()=>page.evaluate(()=>new Promise(resolve=>{
    const req=indexedDB.open('uml-plane-layouts',1);req.onsuccess=()=>{const db=req.result,tx=db.transaction('layouts'),all=tx.objectStore('layouts').getAll();tx.oncomplete=()=>{db.close();resolve(all.result.length)}};
  }))).toBe(2);
  await expect(page.locator('#viewport')).toHaveAttribute('data-layout-key',key);
  await expect(page.locator('#error')).toBeHidden();
});

async function fixture(page,{incomplete=false,failApply=false,pollFailure=false}={}) {
  let applied=null,draft=null,analyzes=0,current;
  await page.route('**/api/config',async route=>{
    const response=await route.fetch();const config=await response.json();
    await route.fulfill({json:{...config,initialPath:config.samplePath,initialScope:'tinydb'}});
  });
  const planId='a'.repeat(32),jobId='b'.repeat(32);
  await page.route('**/api/architecture/current?*',async route=>{
    const response=await route.fetch();current=await response.json();
    await route.fulfill({json:{...current,applied,draft,run:null,model:{model:'deepseek-flash',configured:true,maxRequests:6,maxToolCalls:20}}});
  });
  await page.route('**/api/architecture/analyze',async route=>{
    analyzes++;
    draft={id:planId,status:'draft',input_id:current.input_id,payload:{layers:[{id:'core',order:0,name:'基础能力',responsibility:'存储和通用组件'},{id:'app',order:1,name:'项目接口',responsibility:'面向开发者的接口'}],assignments:current.module_ids.map((module_id,i)=>({module_id,layer_id:i%2?'app':'core',reason:'用于验证界面确认流程',evidence:[{path:'tinydb/__init__.py',start_line:1,end_line:1}]})),unresolved:[]}};
    await route.fulfill({json:{id:jobId,status:'running',model:'deepseek-flash',progress:{stage:'分析中'}}});
  });
  await page.route('**/api/architecture/jobs/*',async route=>{
    if(pollFailure){pollFailure=false;await route.fulfill({status:503,json:{error:'暂时不可用'}});return;}
    if(incomplete)draft=null;
    await route.fulfill({json:{id:jobId,status:incomplete?'incomplete':'ready',model:'deepseek-flash',progress:{requests:2,tool_calls:3,stage:incomplete?'未形成完整方案':'完成',error:incomplete?'缺少模块归属':undefined}}});
  });
  await page.route('**/api/architecture/plans/*/apply',async route=>{
    if(failApply){await route.fulfill({status:500,json:{error:'数据库写入失败，方案未应用。'}});return;}
    applied={...draft,status:'applied'};draft=null;await route.fulfill({json:applied});
  });
  await page.route('**/api/architecture/plans/*/discard',async route=>{draft=null;await route.fulfill({json:{status:'discarded'}});});
  return ()=>analyzes;
}

test('current project renders without history, searches and focuses',async({page})=>{
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await fixture(page);await page.goto('/');
  await expect(page.locator('#status')).toContainText('已就绪');
  await expect(page.locator('.history')).toHaveCount(0);
  await expect(page.locator('canvas')).toBeVisible();
  await page.locator('#search').fill('JSONStorage');
  await page.getByRole('button',{name:'JSONStorage',exact:true}).click();
  await expect(page.locator('#inspector')).toContainText('read(');
  await page.getByRole('button',{name:'聚焦此类',exact:true}).click();
  await page.screenshot({path:'artifacts/architecture-focus.png',fullPage:true});
  await page.locator('#repo-path').fill('Z:/missing-uml-demo');
  await page.getByRole('button',{name:'打开项目',exact:true}).click();
  await expect(page.locator('#error')).toBeVisible();
  await page.getByRole('button',{name:'加载 TinyDB 样例'}).click();
  await expect(page.locator('#status')).toContainText('已就绪');
  expect(errors).toEqual([]);
});

test('preview applies and restores without another model call',async({page})=>{
  const calls=await fixture(page);await page.goto('/');
  await expect(page.locator('#analyze-architecture')).toBeEnabled();
  const edges=await page.locator('#edge-count').textContent();
  await page.locator('#analyze-architecture').click();
  await expect(page.locator('#architecture-preview')).toBeVisible();
  await expect(page.locator('#viewport')).toHaveAttribute('data-view','dependency');
  await page.screenshot({path:'artifacts/architecture-preview.png',fullPage:true});
  await page.getByRole('button',{name:'应用方案',exact:true}).click();
  await expect(page.locator('#viewport')).toHaveAttribute('data-view','architecture');
  await expect(page.locator('#layer-count')).toHaveText('2');
  await expect(page.locator('#edge-count')).toHaveText(edges);
  await page.reload();
  await expect(page.locator('#analyze-architecture')).toBeEnabled();
  await expect(page.locator('#viewport')).toHaveAttribute('data-view','architecture');
  expect(calls()).toBe(1);
});

test('discard and failed apply retain current view',async({page})=>{
  await fixture(page,{failApply:true});await page.goto('/');
  await page.locator('#analyze-architecture').click();
  await expect(page.locator('#architecture-preview')).toBeVisible();
  await page.getByRole('button',{name:'应用方案',exact:true}).click();
  await expect(page.locator('#preview-error')).toContainText('数据库');
  await expect(page.locator('#viewport')).toHaveAttribute('data-view','dependency');
  await page.getByRole('button',{name:'放弃方案',exact:true}).click();
  await expect(page.locator('#architecture-preview')).not.toBeVisible();
  await expect(page.locator('#viewport')).toHaveAttribute('data-view','dependency');
});

test('incomplete result cannot be applied',async({page})=>{
  await fixture(page,{incomplete:true});await page.goto('/');
  await page.locator('#analyze-architecture').click();
  await expect(page.locator('.architecture-progress')).toContainText('缺少模块归属');
  await expect(page.locator('#architecture-preview')).not.toBeVisible();
  await expect(page.locator('#preview-architecture')).toHaveCount(0);
});

test('a transient progress request failure recovers',async({page})=>{
  await fixture(page,{pollFailure:true});await page.goto('/');
  await page.locator('#analyze-architecture').click();
  await expect(page.locator('#architecture-preview')).toBeVisible({timeout:12000});
});

test('horizontal planes and narrow controls stay usable',async({page})=>{
  await fixture(page);await page.goto('/');
  await expect(page.locator('#status')).toContainText('已就绪');
  await expect(page.locator('#viewport')).toHaveAttribute('data-orientation','horizontal');
  await page.locator('#layer-select').selectOption('0');
  await expect(page.locator('#viewport')).toHaveAttribute('data-layer','0');
  await page.getByRole('button',{name:'立式类框',exact:true}).click();
  await expect(page.getByRole('button',{name:'正视图',exact:true})).toBeVisible();
  await page.setViewportSize({width:760,height:900});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await expect(page.locator('#analyze-architecture')).toBeVisible();
  await page.screenshot({path:'artifacts/architecture-narrow.png',fullPage:true});
});
