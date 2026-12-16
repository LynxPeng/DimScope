import {test,expect} from '@playwright/test';
// Text shaping also starts a worker, even when layout is restored from cache.
function onLayoutWorker(page, callback) {
  page.on('worker', worker => {
    if (new URL(worker.url()).pathname.split('/').pop().startsWith('elk-worker')) callback();
  });
}
test.afterEach(async({page})=>{await page.unrouteAll({behavior:'wait'});});

test('hover and range changes render intermediate opacity frames in both directions',async({page})=>{
 // Only this pixel sampler needs readback after presentation. The normal
 // viewport stops drawing when idle and WebGL discards its last buffer.
 await page.addInitScript(() => {
   const getContext = HTMLCanvasElement.prototype.getContext;
   HTMLCanvasElement.prototype.getContext = function (type, options) {
     return getContext.call(this, type, type === 'webgl2' ? {...options, preserveDrawingBuffer: true} : options);
   };
 });
 await fixture(page);await page.goto('/?workspace=project');await expect(page.locator('#status')).toContainText('已就绪');
 const canvas=page.locator('canvas'),viewport=page.locator('#viewport'),box=await canvas.boundingBox();let point;
 for(const y of [.35,.5,.65,.8]){for(const x of [.5,.35,.65,.2,.8]){
   await page.mouse.move(box.x+box.width*x,box.y+box.height*y);
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   if(await viewport.getAttribute('data-hover-layer')!=='none'){point={x:box.x+box.width*x,y:box.y+box.height*y};break;}
 }if(point)break;}
 expect(point).toBeTruthy();await page.mouse.move(0,0);await page.waitForTimeout(300);
 // Warm the filtered render path so first-use GPU compilation does not consume
 // the entire 120 ms transition in this frame-sampling test.
 await page.locator('.range-start').press('ArrowRight');await page.waitForTimeout(300);
 await page.locator('.range-start').press('Home');await page.waitForTimeout(300);
 for(const action of ['hover','leave','hide','show']){
   const frames=await page.evaluate(async({action,point})=>{
     const canvas=document.querySelector('canvas'),sample=document.createElement('canvas');sample.width=160;sample.height=120;
     const ctx=sample.getContext('2d',{willReadFrequently:true}),frames=[];
     const start=performance.now();
     const finished=new Promise(resolve=>{
       function capture(){
         ctx.drawImage(canvas,0,0,160,120);const pixels=ctx.getImageData(0,0,160,120).data;
         frames.push({time:performance.now()-start,pixels});
         if(performance.now()-start<450)requestAnimationFrame(capture);else resolve(frames);
       }
       requestAnimationFrame(capture);
     });
     if(action==='hover')canvas.dispatchEvent(new PointerEvent('pointermove',{pointerType:'mouse',clientX:point.x,clientY:point.y}));
     else if(action==='leave')canvas.dispatchEvent(new PointerEvent('pointerleave',{pointerType:'mouse'}));
     else document.querySelector('.range-start').dispatchEvent(new KeyboardEvent('keydown',{key:action==='hide'?'ArrowRight':'Home',bubbles:true}));
     await finished;
     const last=frames.at(-1).pixels;
     return frames.map(({time,pixels})=>{
       let difference=0;for(let i=0;i<pixels.length;i++)difference+=Math.abs(pixels[i]-last[i]);
       return {time,difference:difference/pixels.length};
     });
   },{action,point});
   const peak=Math.max(...frames.map(f=>f.difference));
   expect(frames.filter(f=>f.difference>.1&&f.difference<peak-.1).length,`${action} should render intermediate frames, not a jump`).toBeGreaterThan(3);
   // Ignore subpixel antialiasing noise once opacity has reached its target.
   expect(Math.max(...frames.filter(f=>f.time>330).map(f=>f.difference)),`${action} should settle`).toBeLessThan(.02);
 }
 await expect(viewport).toHaveAttribute('data-layer','all');
 await expect(viewport).toHaveAttribute('data-hover-layer','none');
});

test('hovering a plane fades other planes and restores on leave without changing range or layout',async({page})=>{
 let workers=0;onLayoutWorker(page,()=>workers++);await fixture(page);await page.goto('/?workspace=project');
 await expect(page.locator('#status')).toContainText('已就绪');
 const viewport=page.locator('#viewport'),canvas=page.locator('canvas');
 await expect(viewport).toHaveAttribute('data-hover-layer','none');
 const beforeWorkers=workers,key=await viewport.getAttribute('data-layout-key');
 const layers=await viewport.getAttribute('data-visible-layers'),nodes=await viewport.getAttribute('data-visible-nodes');
 const box=await canvas.boundingBox();let point;
 for(const y of [.35,.5,.65,.8]){for(const x of [.5,.35,.65,.2,.8]){
   await page.mouse.move(box.x+box.width*x,box.y+box.height*y);
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   if(await viewport.getAttribute('data-hover-layer')!=='none'){point={x:box.x+box.width*x,y:box.y+box.height*y};break;}
 }if(point)break;}
 expect(point).toBeTruthy();
 await expect(page.locator('.plane-hover-label')).toBeVisible();
 await page.mouse.move(0,0);await expect(viewport).toHaveAttribute('data-hover-layer','none');
 await page.waitForTimeout(300); // Let the opacity transition settle before comparing endpoints.
 const normal=await canvas.screenshot({path:'artifacts/hover-normal.png'});
 await page.mouse.move(point.x,point.y);await expect(viewport).not.toHaveAttribute('data-hover-layer','none');
 await page.waitForTimeout(300);
 const faded=await canvas.screenshot({path:'artifacts/hover-faded.png'});expect(faded.equals(normal)).toBe(false);
 await page.mouse.move(0,0);await expect(viewport).toHaveAttribute('data-hover-layer','none');
 await page.waitForTimeout(300);
 const restored=await canvas.screenshot({path:'artifacts/hover-restored.png'});
 // WebGL antialiasing may differ by a handful of edge pixels after a draw;
 // compare decoded pixels instead of PNG bytes and allow <0.01% variation.
 const difference=await page.evaluate(async({a,b})=>{
   async function decode(base64){const bitmap=await createImageBitmap(await(await fetch(`data:image/png;base64,${base64}`)).blob());
     const offscreen=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=offscreen.getContext('2d');ctx.drawImage(bitmap,0,0);
     const pixels=ctx.getImageData(0,0,bitmap.width,bitmap.height).data;bitmap.close();return pixels;}
   const one=await decode(a),two=await decode(b);let changed=0;
   for(let i=0;i<one.length;i+=4)if(one[i]!==two[i]||one[i+1]!==two[i+1]||one[i+2]!==two[i+2])changed++;
   return changed/(one.length/4);
 },{a:normal.toString('base64'),b:restored.toString('base64')});
 expect(difference).toBeLessThan(.0001);
 await expect(viewport).toHaveAttribute('data-visible-layers',layers);
 await expect(viewport).toHaveAttribute('data-visible-nodes',nodes);
 await expect(viewport).toHaveAttribute('data-layout-key',key);expect(workers).toBe(beforeWorkers);
 // Orbit gestures temporarily suppress hover. Touch never leaves a sticky hover state.
 await page.mouse.move(point.x,point.y);await page.mouse.down();
 await page.mouse.move(point.x+25,point.y+15,{steps:4});await expect(viewport).toHaveAttribute('data-hover-layer','none');
 await page.mouse.up();await page.mouse.move(0,0);
 await canvas.dispatchEvent('pointermove',{pointerType:'touch',clientX:point.x,clientY:point.y,buttons:0});
 await expect(viewport).toHaveAttribute('data-hover-layer','none');
 await page.locator('#search').fill('JSONStorage');await page.getByRole('button',{name:'JSONStorage',exact:true}).click();
 await page.mouse.move(point.x,point.y);await expect(page.locator('#inspector h2')).toHaveText('JSONStorage');
 await page.mouse.move(0,0);await expect(page.locator('#inspector h2')).toHaveText('JSONStorage');
});

test('hover is suppressed near overhead and returns when the multi-layer view tilts back',async({page})=>{
 await fixture(page);await page.goto('/?workspace=project');
 await expect(page.locator('#status')).toContainText('已就绪');
 const viewport=page.locator('#viewport'),box=await page.locator('canvas').boundingBox();
 const x=box.x+box.width/2,y=box.y+box.height/2;
 const layers=await viewport.getAttribute('data-visible-layers');
 expect(layers.split(',').length).toBeGreaterThan(1);
 const nextFrames=count=>page.evaluate(count=>new Promise(resolve=>{
   function next(){if(--count<=0)resolve();else requestAnimationFrame(next);}
   requestAnimationFrame(next);
 }),count);
 async function rotateTowardOverhead(degrees){
   await page.mouse.move(x,y-box.height/4);
   await page.mouse.down();
   // A vertical drag of one canvas height is a full turn.
   await page.mouse.move(x,y-box.height/4+box.height*degrees/360,{steps:5});
   await page.mouse.up();
   await page.mouse.move(x,y);
   await nextFrames(30);
 }

 await page.mouse.move(x,y);
 await expect(viewport).not.toHaveAttribute('data-hover-layer','none');
 await rotateTowardOverhead(19); // Default is about 44° from vertical. Tilt to about 25°.
 await expect(viewport).toHaveAttribute('data-hover-layer','none');
 await expect(page.locator('.plane-hover-label')).toBeHidden();
 await expect(viewport).toHaveAttribute('data-visible-layers',layers);
 await rotateTowardOverhead(-12); // About 37° from vertical, with the pointer still on the graph.
 await expect(viewport).not.toHaveAttribute('data-hover-layer','none');

 await page.locator('#front').click();
 const layer=await viewport.getAttribute('data-visible-layers');
 expect(layer.split(',')).toHaveLength(1);
 await page.mouse.move(x,y);await nextFrames(2);
 await expect(viewport).toHaveAttribute('data-hover-layer','none');
 await page.mouse.dblclick(x,y);
 await expect(viewport).toHaveAttribute('data-visible-layers',layer);
});

test('double-clicking a plane focuses it and double-clicking the background restores all layers',async({page})=>{
 await fixture(page);await page.goto('/?workspace=project');
 await expect(page.locator('#status')).toContainText('已就绪');
 const viewport=page.locator('#viewport'),box=await page.locator('canvas').boundingBox();
 const layers=await viewport.getAttribute('data-visible-layers');
 const nodes=await viewport.getAttribute('data-visible-nodes');
 const edges=await viewport.getAttribute('data-visible-edges');
 const key=await viewport.getAttribute('data-layout-key');
 expect(layers.split(',').length).toBeGreaterThan(1);
 async function findCanvasPoint(onPlane){
   for(const y of onPlane?[.5,.35,.65,.8]:[.02,.98]){
     for(const x of [.5,.25,.75,.02,.98]){
       const point={x:box.x+box.width*x,y:box.y+box.height*y};
       await page.mouse.move(point.x,point.y);
       await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
       const layer=await viewport.getAttribute('data-hover-layer');
       if((layer!=='none')===onPlane)return {...point,layer};
     }
   }
   throw new Error(onPlane?'No plane in view':'No blank canvas area in view');
 }
 await page.locator('#search').fill('JSONStorage');
 await page.getByRole('button',{name:'JSONStorage',exact:true}).click();
 await page.locator('#search').clear();
 const plane=await findCanvasPoint(true);
 await page.mouse.dblclick(plane.x,plane.y);
 await expect(viewport).toHaveAttribute('data-visible-layers',plane.layer);
 await expect(page.getByRole('slider',{name:'起始层',exact:true})).toHaveAttribute('aria-valuenow',plane.layer);
 await expect(page.getByRole('slider',{name:'终止层',exact:true})).toHaveAttribute('aria-valuenow',plane.layer);
 await expect(page.locator('#inspector h2')).toHaveCount(0);
 const blank=await findCanvasPoint(false);
 await page.mouse.dblclick(blank.x,blank.y);
 await expect(viewport).toHaveAttribute('data-layer','all');
 await expect(viewport).toHaveAttribute('data-visible-layers',layers);
 await expect(viewport).toHaveAttribute('data-visible-nodes',nodes);
 await expect(viewport).toHaveAttribute('data-visible-edges',edges);
 await expect(viewport).toHaveAttribute('data-hover-layer','none');
 await expect(viewport).toHaveAttribute('data-layout-key',key);
});

test('layout buttons are mutually exclusive and cache all three layouts',async({page})=>{
 let workers=0;onLayoutWorker(page,()=>workers++);
 await fixture(page);await page.goto('/?workspace=project');
 await expect(page.locator('#status')).toContainText('已就绪');
 const viewport=page.locator('#viewport');
 const planar=page.getByRole('button',{name:'平面力导向',exact:true}),spatial=page.getByRole('button',{name:'空间力导向',exact:true});
 const planarKey=await viewport.getAttribute('data-layout-key'),initialWorkers=workers;
 await page.locator('.range-ticks button').first().click();
 const layers=await viewport.getAttribute('data-visible-layers'),nodes=await viewport.getAttribute('data-visible-nodes');
 const edges=await viewport.getAttribute('data-visible-edges');
 await expect(planar).toHaveAttribute('aria-pressed','true');
 await expect(spatial).toHaveAttribute('aria-pressed','false');
 await spatial.click();
 await expect(viewport).toHaveAttribute('data-layout-mode','spatial');
 await expect(planar).toHaveAttribute('aria-pressed','false');
 await expect(spatial).toHaveAttribute('aria-pressed','true');
 await expect(viewport).toHaveAttribute('data-visible-layers',layers);
 await expect(viewport).toHaveAttribute('data-visible-nodes',nodes);
 await expect(viewport).toHaveAttribute('data-visible-edges',edges);
 const spatialKey=await viewport.getAttribute('data-layout-key');
 expect(spatialKey).not.toBe(planarKey);
 await planar.click();
 await expect(viewport).toHaveAttribute('data-layout-mode','planar');
 await expect(viewport).toHaveAttribute('data-layout-key',planarKey);
 await spatial.click();
 await expect(viewport).toHaveAttribute('data-layout-key',spatialKey);
 await expect(viewport).toHaveAttribute('data-layout-source','cache');
 expect(workers).toBe(initialWorkers);

 await spatial.click();
 await expect(viewport).toHaveAttribute('data-layout-mode','elk');
 await expect(planar).toHaveAttribute('aria-pressed','false');
 await expect(spatial).toHaveAttribute('aria-pressed','false');
 await expect(viewport).toHaveAttribute('data-visible-layers',layers);
 const elkKey=await viewport.getAttribute('data-layout-key'),allWorkers=workers;
 expect(new Set([planarKey,spatialKey,elkKey]).size).toBe(3);
 await planar.click();
 await expect(viewport).toHaveAttribute('data-layout-key',planarKey);
 await planar.click();
 await expect(viewport).toHaveAttribute('data-layout-key',elkKey);
 await expect(viewport).toHaveAttribute('data-layout-source','cache');
 expect(workers).toBe(allWorkers);
});

test('range handles drag independently, including after collapsing onto a single plane',async({page})=>{
 await fixture(page);await page.goto('/?workspace=project');await expect(page.locator('#status')).toContainText('已就绪');
 const layers=(await page.locator('#viewport').getAttribute('data-visible-layers')).split(',');
 const track=await page.locator('.range-track').boundingBox();
 const lower=page.getByRole('slider',{name:'起始层',exact:true}),upper=page.getByRole('slider',{name:'终止层',exact:true});
 async function drag(handle,x){const box=await handle.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(x,track.y+track.height/2,{steps:8});await page.mouse.up();}
 await drag(lower,track.x+track.width/(layers.length-1));
 await expect(page.locator('#viewport')).toHaveAttribute('data-visible-layers',layers.slice(1).join(','));
 await page.locator(`.range-ticks button[data-layer="${layers[1]}"]`).click();
 await expect(page.locator('#viewport')).toHaveAttribute('data-layer',layers[1]);
 await drag(upper,track.x+track.width);await drag(lower,track.x);
 await expect(page.locator('#viewport')).toHaveAttribute('data-layer','all');
 await page.setViewportSize({width:760,height:900});
 await expect(lower).toBeVisible();await expect(upper).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

for(const empty of [false,true])test(`${empty?'empty':'single-plane'} graph has a safe disabled range`,async({page})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await fixture(page);
 await page.route('**/api/graph?*',async route=>{const response=await route.fetch(),g=await response.json();
   const nodes=empty?[]:g.nodes.map(n=>({...n,layer:4})),edges=empty?[]:g.edges;
   await route.fulfill({json:{...g,nodes,edges,stats:{...g.stats,classes:nodes.length,edges:edges.length,layers:empty?0:1}}});
 });
 await page.goto('/?workspace=project');await expect(page.locator('#status')).toContainText('已就绪');
 await expect(page.locator('.range-start')).toBeDisabled();
 await expect(page.locator('.range-end')).toBeDisabled();
 await page.locator('#fit').click();await page.locator('#front').click();
 await expect(page.locator('#viewport')).toHaveAttribute('data-visible-layers',empty?'':'4');
 expect(errors).toEqual([]);
});

test('layer range filters planes and their edges without recalculating layout',async({page})=>{
 let workers=0;onLayoutWorker(page,()=>workers++);await fixture(page);
 const response=page.waitForResponse(r=>r.url().includes('/api/graph?')&&r.ok());await page.goto('/?workspace=project');
 const graph=await (await response).json();await expect(page.locator('#status')).toContainText('已就绪');
 const layers=[...new Set(graph.nodes.map(n=>n.layer))].sort((a,b)=>a-b);
 expect(layers.length).toBeGreaterThan(2);
 const key=await page.locator('#viewport').getAttribute('data-layout-key'),initialWorkers=workers;
 const lower=page.getByRole('slider',{name:'起始层',exact:true}),upper=page.getByRole('slider',{name:'终止层',exact:true});
 await expect(lower).toBeVisible();await expect(upper).toBeVisible();
 await lower.press('ArrowRight');await upper.press('ArrowLeft');
 const from=layers[1],to=layers.at(-2),ids=new Set(graph.nodes.filter(n=>n.layer>=from&&n.layer<=to).map(n=>n.id));
 await expect(page.locator('#viewport')).toHaveAttribute('data-visible-layers',layers.slice(1,-1).join(','));
 await expect(page.locator('#viewport')).toHaveAttribute('data-visible-nodes',String(ids.size));
 await expect(page.locator('#viewport')).toHaveAttribute('data-visible-edges',String(graph.edges.filter(e=>ids.has(e.source)&&ids.has(e.target)).length));
 await page.locator('#upright').click();await page.locator('#horizontal').click();
 await expect(page.locator('#viewport')).toHaveAttribute('data-visible-layers',layers.slice(1,-1).join(','));
 await lower.press('End');await expect(page.locator('#viewport')).toHaveAttribute('data-layer',String(to));
 await upper.press('Home');await expect(page.locator('#viewport')).toHaveAttribute('data-layer',String(to));
 await page.locator('#fit').click();await expect(page.locator('#viewport')).toHaveAttribute('data-layer','all');
 await expect(page.locator('#viewport')).toHaveAttribute('data-layout-key',key);expect(workers).toBe(initialWorkers);
});

test('a saved plan with a failed layout can retry display without another model call',async({page})=>{
 const calls=await fixture(page);await page.goto('/?workspace=project');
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
  let workers=0;onLayoutWorker(page,()=>workers++);
  await fixture(page);await page.goto('/?workspace=project');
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
  await page.goto('/?workspace=project');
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
  await page.goto('/?workspace=project');await waiting;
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
    await route.fulfill({json:{...config,initialPath:config.samplePath,initialScope:'tinydb',initialLanguage:'python'}});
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

test('selects and drags a package directly on the canvas',async({page})=>{
  await fixture(page);await page.goto('/?workspace=project');
  await page.locator('#edit-diagram').click();await page.locator('#front').click();
  const box=await page.locator('#viewport canvas').boundingBox();
  let hit;
  for(const y of [.1,.9,.15,.85,.05,.95,.42,.3,.6,.5,.7,.2,.8]){
    for(const x of [.5,.42,.58,.35,.65,.25,.75,.15,.85,.05,.95]){
      const p={x:box.x+box.width*x,y:box.y+box.height*y};
      await page.mouse.click(p.x,p.y);
      if(await page.locator('#clear-package').count()){hit=p;break;}
    }
    if(hit)break;
  }
  expect(hit).toBeTruthy();
  const name=await page.locator('#inspector h2').innerText();
  await page.mouse.move(hit.x,hit.y);await page.mouse.down();
  await page.mouse.move(hit.x+48,hit.y+24,{steps:6});await page.mouse.up();
  await expect(page.locator('#status')).toHaveText('包位置已保存');
  await expect(page.locator('#inspector h2')).toHaveText(name);
  const offsets=await page.evaluate(()=>JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.endsWith(':packages')))));
  expect(Math.hypot(offsets[0][1].x,offsets[0][1].z)).toBeGreaterThan(0);
});

test('package editor persists a translation and resize and restores its original box',async({page})=>{
  await fixture(page);await page.goto('/?workspace=project');
  const open=async()=>{
    await page.getByRole('button',{name:'编辑类图',exact:true}).click();
    await page.locator('#search').fill('JSONStorage');
    await page.getByRole('button',{name:'JSONStorage',exact:true}).click();
    await page.getByRole('button',{name:'调整包布局'}).click();
  };
  await open();
  const d=page.getByRole('dialog'),x=d.getByLabel('中心 X'),w=d.getByLabel('宽度');
  const original=Number(await x.inputValue()),width=Number(await w.inputValue());
  await x.fill(String(original+5));await w.fill(String(width+6));
  await d.getByRole('button',{name:'应用',exact:true}).click();
  await expect(page.locator('#status')).toHaveText('包布局已保存');
  await page.reload();await open();
  expect(Number(await x.inputValue())).toBeCloseTo(original+5);
  expect(Number(await w.inputValue())).toBeCloseTo(width+6);
  await d.getByRole('button',{name:'恢复自动布局'}).click();
  await page.getByRole('button',{name:'调整包布局'}).click();
  expect(Number(await x.inputValue())).toBeCloseTo(original);
  expect(Number(await w.inputValue())).toBeCloseTo(width);
});

test('structure editor persists classes and relations and restores parsed structure',async({page})=>{
  await fixture(page);await page.goto('/?workspace=project');
  const button=name=>page.getByRole('button',{name,exact:true});
  await button('编辑类图').click();
  const count=async id=>Number(await page.locator(id).innerText());
  const classes=await count('#class-count'),edges=await count('#edge-count');
  await button('添加类').click();
  const dialog=page.getByRole('dialog');
  await dialog.getByLabel('类名',{exact:true}).fill('CacheAdapter');
  await dialog.getByRole('button',{name:'添加',exact:true}).click();
  await expect(page.locator('#inspector h2')).toHaveText('CacheAdapter');
  await expect(page.locator('#class-count')).toHaveText(String(classes+1));
  async function connect(){
    await button('添加关系').click();
    await dialog.getByRole('combobox',{name:'目标类',exact:true}).selectOption({label:'tinydb.storages.JSONStorage'});
    await dialog.getByRole('button',{name:'添加',exact:true}).click();
    await expect(page.locator('#edge-count')).toHaveText(String(edges+1));
  }
  await connect();
  await page.reload();await expect(page.locator('#edge-count')).toHaveText(String(edges+1));
  await button('编辑类图').click();
  await page.locator('#search').fill('CacheAdapter');await button('CacheAdapter').click();
  await expect(page.locator('.relation')).toContainText('手动添加');
  await button('删除关系').click();
  await expect(page.locator('#edge-count')).toHaveText(String(edges));
  await connect();
  page.on('dialog',d=>d.accept());
  await button('删除类').click();
  await expect(page.locator('#class-count')).toHaveText(String(classes));
  await expect(page.locator('#edge-count')).toHaveText(String(edges));
  await page.locator('#search').fill('JSONStorage');await button('JSONStorage').click();
  await button('删除类').click();
  await expect(page.locator('#class-count')).toHaveText(String(classes-1));
  await button('恢复源码结构').click();
  await expect(page.locator('#class-count')).toHaveText(String(classes));
  await expect(page.locator('#edge-count')).toHaveText(String(edges));
});

test('diagram editor saves member edits and a dragged card across reloads',async({page})=>{
  await fixture(page);
  await page.goto('/?workspace=project');
  await expect(page.locator('#status')).toContainText('已就绪');
  await page.getByRole('button',{name:'编辑类图',exact:true}).click();
  await page.locator('#search').fill('JSONStorage');
  await page.getByRole('button',{name:'JSONStorage',exact:true}).click();
  await page.getByRole('button',{name:'编辑内容'}).click();
  const dialog=page.getByRole('dialog',{name:'编辑类框'});
  await dialog.getByLabel('类名',{exact:true}).fill('EditedStorage');
  const rows=dialog.locator('[data-members="methods"] .member-row');
  const original=await rows.locator('input').evaluateAll(inputs=>inputs.map(i=>i.value));
  await dialog.getByRole('button',{name:'添加属性'}).click();
  await dialog.getByRole('textbox',{name:'属性名称与类型'}).last().fill('endpoint: str');
  await rows.nth(1).locator('[draggable]').dragTo(rows.first());
  await expect(rows.first().locator('input')).toHaveValue(original[1]);
  await dialog.getByRole('button',{name:'保存内容'}).click();
  await expect(page.locator('#inspector h2')).toHaveText('EditedStorage');
  await page.getByRole('button',{name:'聚焦此类'}).click();
  const canvas=page.locator('#viewport canvas'),box=await canvas.boundingBox();
  const x=box.x+box.width/2,y=box.y+box.height/2;
  await page.mouse.move(x,y);await page.mouse.down();
  await page.mouse.move(x+64,y+26,{steps:5});await page.mouse.up();
  await expect(page.locator('#status')).toContainText('位置已保存');
  await page.reload();await expect(page.locator('#status')).toContainText('已就绪');
  await page.locator('#search').fill('EditedStorage');
  await page.getByRole('button',{name:'EditedStorage',exact:true}).click();
  await expect(page.locator('#inspector h2')).toHaveText('EditedStorage');
  await expect(page.locator('#inspector')).toContainText('endpoint: str');
  await page.getByRole('button',{name:'编辑类图',exact:true}).click();
  await page.getByRole('button',{name:'编辑内容'}).click();
  await expect(rows.first().locator('input')).toHaveValue(original[1]);
  await dialog.getByLabel('类名',{exact:true}).fill('discard me');
  await dialog.getByRole('button',{name:'取消',exact:true}).click();
  await page.locator('#spatial-layout').click();
  await expect(page.locator('#viewport')).toHaveAttribute('data-layout-mode','spatial');
  await expect(page.locator('#inspector h2')).toHaveText('EditedStorage');
  await expect(page.getByRole('button',{name:'恢复自动位置'})).toBeDisabled();
  await page.locator('#planar-layout').click();
  await expect(page.locator('#viewport')).toHaveAttribute('data-layout-mode','planar');
  await expect(page.getByRole('button',{name:'恢复自动位置'})).toBeEnabled();
  await page.getByRole('button',{name:'恢复自动位置'}).click();
  await expect(page.getByRole('button',{name:'恢复自动位置'})).toBeDisabled();
  await page.getByRole('button',{name:'恢复源码内容'}).click();
  await expect(page.locator('#inspector h2')).toHaveText('JSONStorage');
  await expect(page.locator('#inspector')).not.toContainText('endpoint: str');
});

test('initial commit renders with history collapsed, searches and focuses',async({page})=>{
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await fixture(page);await page.goto('/?workspace=project');
  await expect(page.locator('#status')).toContainText('已就绪');
  await expect(page.locator('#commit-history')).toBeHidden();
  await expect(page.locator('#history-toggle')).toBeEnabled();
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

test('history pages, follows the last selected commit and restores a cached layout', async ({page}) => {
  const calls = await fixture(page);
  await page.route('**/api/history?*', async route => {
    const url = new URL(route.request().url());
    url.searchParams.set('limit', '3');
    await route.fulfill({response: await route.fetch({url: url.href})});
  });
  await page.goto('/?workspace=project');
  await expect(page.locator('#status')).toContainText('已就绪');
  let workers = 0;
  onLayoutWorker(page, () => workers++);
  const current = page.locator('#current-commit');
  const initial = await current.getAttribute('data-sha');
  const viewport = page.locator('#viewport');
  const initialLayout = await viewport.getAttribute('data-layout-key');
  await page.locator('#history-toggle').click();
  const rows = page.locator('.history-commit');
  await expect(rows).toHaveCount(3);
  await page.locator('#more-history').click();
  await expect(rows).toHaveCount(6);
  await expect(rows.first().locator('svg')).toBeVisible();
  const first = await rows.nth(2).getAttribute('data-sha');
  const last = await rows.nth(4).getAttribute('data-sha');
  let release, started;
  const blocked = new Promise(resolve => release = resolve);
  const waiting = new Promise(resolve => started = resolve);
  await page.route(`**/api/graph?**sha=${first}`, async route => {
    started();
    await blocked;
    try { await route.continue(); } catch { /* superseded request may already be canceled */ }
  });
  await rows.nth(2).click();
  await waiting;
  try {
    await rows.nth(4).click();
    await expect(current).toHaveAttribute('data-sha', last);
    await expect(rows.nth(4)).toHaveAttribute('aria-current', 'true');
  } finally { release(); }
  const count = workers;
  await page.locator(`.history-commit[data-sha="${initial}"]`).click();
  await expect(current).toHaveAttribute('data-sha', initial);
  await expect(viewport).toHaveAttribute('data-layout-key', initialLayout);
  await expect(viewport).toHaveAttribute('data-layout-source', 'cache');
  expect(workers).toBe(count);
  expect(calls()).toBe(0);
});

test('preview applies and restores without another model call',async({page})=>{
  const calls=await fixture(page);await page.goto('/?workspace=project');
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
  await fixture(page,{failApply:true});await page.goto('/?workspace=project');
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
  await fixture(page,{incomplete:true});await page.goto('/?workspace=project');
  await page.locator('#analyze-architecture').click();
  await expect(page.locator('.architecture-progress')).toContainText('缺少模块归属');
  await expect(page.locator('#architecture-preview')).not.toBeVisible();
  await expect(page.locator('#preview-architecture')).toHaveCount(0);
});

test('a transient progress request failure recovers',async({page})=>{
  await fixture(page,{pollFailure:true});await page.goto('/?workspace=project');
  await page.locator('#analyze-architecture').click();
  await expect(page.locator('#architecture-preview')).toBeVisible({timeout:12000});
});

test('horizontal planes and narrow controls stay usable',async({page})=>{
  await fixture(page);await page.goto('/?workspace=project');
  await expect(page.locator('#status')).toContainText('已就绪');
  await expect(page.locator('#viewport')).toHaveAttribute('data-orientation','horizontal');
  await page.locator('.range-ticks button[data-layer="0"]').click();
  await expect(page.locator('#viewport')).toHaveAttribute('data-layer','0');
  await page.getByRole('button',{name:'立式类框',exact:true}).click();
  await expect(page.getByRole('button',{name:'正视图',exact:true})).toBeVisible();
  await page.setViewportSize({width:760,height:900});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await expect(page.locator('#analyze-architecture')).toBeVisible();
  await page.screenshot({path:'artifacts/architecture-narrow.png',fullPage:true});
});

test('idle UML stops drawing, wakes on zoom and settles again', async ({page}) => {
  await page.addInitScript(() => {
    window.draws = 0;
    const gl = WebGL2RenderingContext.prototype;
    const clear = gl.clear;
    gl.clear = function(mask) {
      if (this.canvas.parentElement?.id === 'viewport') window.draws++;
      return clear.call(this, mask);
    };
  });
  await fixture(page);
  await page.goto('/?workspace=project');
  await expect(page.locator('#status')).toContainText('已就绪');
  const draws = () => page.evaluate(() => window.draws);
  const settled = () => expect.poll(async () => {
    const start = await draws();
    await page.waitForTimeout(300);
    return (await draws()) - start;
  }).toBe(0);
  await expect.poll(draws).toBeGreaterThan(0);
  await settled();
  const idle = await draws();
  await page.locator('#viewport canvas').dispatchEvent('wheel', {deltaY: -100, clientX: 600, clientY: 400});
  await expect.poll(draws).toBeGreaterThan(idle);
  await settled();
});
