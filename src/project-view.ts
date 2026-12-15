import './style.css';
import {draftKey,readEntries,writeEntry,displayNode,originalText,isCardText,isPlacement,editedLayout} from './diagram-editor';
import type {CardText,Placement} from './diagram-editor';
import {packageKey,packageLayout,isPackageEdit} from './diagram-editor';
import type {PackageEdit} from './diagram-editor';
import {editCard} from './card-editor';
import { ClassScene } from './scene';
import { ArchitecturePanel } from './architecture';
import { applyArchitecture } from './architecture-data';
import {changeStructure,decodeStructure,emptyStructure,projectStructure,hasStructure} from './structure-draft';
import type {StructureEdit,StructureDraft} from './structure-draft';
import {structureForm} from './structure-form';
import {edgeKey} from './elk-layout';
import {layoutFingerprint} from './layout-cache';
import { getLayout,layoutVersion } from './layout-client';
import type { LayoutMode } from './layout-client';
import { inheritanceExceptions } from './layout-display';
import {LayerRange} from './layer-range';
import {HistoryPanel} from './history';
import type {HistoryPage} from './history';
import {CityView} from './city/view';
import type {CityData} from './city/scene';
import type {LayerSelection} from './layer-range';
import type { Commit, Graph, LanguageChoice, Repo } from './types';

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <header class="topbar"><a class="brand" href="/" style="color:inherit;text-decoration:none" title="返回图表首页"><span class="brand-icon">◈</span><div><strong>DimScope</strong><small>← 返回图表首页</small></div></a>
    <div class="project-heading"><span id="project-name">源码项目</span><span id="project-language" class="tag" hidden></span></div>
    <button id="history-toggle" aria-expanded="false" aria-controls="commit-history" disabled>提交历史</button>
    <button id="city-toggle" aria-pressed="false" title="切换演化城市视图：代码城市 + 时间维" disabled>演化城市</button>
    <button id="sample" class="quiet">加载 TinyDB 样例</button>
  </header>
  <form id="project-form" class="project-bar"><label for="repo-path">Git 仓库</label><input id="repo-path" placeholder="本地 Git 仓库绝对路径" required autocomplete="off"><label for="scope">源码目录</label><input id="scope" placeholder="可选，例如 src/main/java" autocomplete="off"><label for="language">语言</label><select id="language"><option value="auto">自动检测</option><option value="python">Python</option><option value="java">Java</option></select><button type="submit" class="primary">打开项目</button></form>
  <div id="error" role="alert" hidden></div>
  <div id="city-error" role="alert" hidden></div>
  <section id="commit-history" class="panel commit-history" aria-label="提交历史" hidden></section>
  <main class="workspace">
    <aside id="architecture-panel" class="architecture-panel panel"></aside>
    <section class="stage"><div class="stage-toolbar"><div class="search-box"><span>⌕</span><input id="search" type="search" aria-label="搜索类" placeholder="搜索类名或模块…"><kbd>/</kbd></div><div class="layout-modes" role="group" aria-label="力导向布局"><button id="planar-layout" aria-pressed="true" title="同层的包按关系在平面上靠拢。再次点击使用基础 ELK。" disabled>平面力导向</button><button id="spatial-layout" aria-pressed="false" title="包在所属层的高度带内按关系靠拢。再次点击使用基础 ELK。" disabled>空间力导向</button></div><button id="fit" title="恢复全图">恢复全图</button><button id="front" title="单层俯视，像二维 UML 类图一样阅读">俯视图</button><div class="orientation" role="group" aria-label="类框方向"><button id="upright" aria-pressed="false">立式类框</button><button id="horizontal" aria-pressed="true">水平类框</button></div></div>
      <div class="scene-heading"><div><h1 id="active-version">项目结构</h1><p id="current-commit">等待载入项目</p></div><div class="counts"><span><b id="class-count">0</b> 类</span><span><b id="edge-count">0</b> 关系</span><span><b id="layer-count">0</b> 层</span></div></div>
      <div class="diagram-controls"><div id="layer-range"></div><span id="layer-hint">按模块依赖分层 · 同模块的类在同一平面</span></div>
      <div id="viewport"></div><div id="loading" role="status" hidden><span class="spinner"></span><strong>正在读取提交与类结构…</strong></div><div id="empty" hidden>当前源码范围内没有找到类。<br>可以调整源码目录。</div>
      <div id="search-results" hidden></div><div class="legend"><label><input type="checkbox" id="inheritance" checked><i class="inherit-line"></i>继承<span id="implements-legend" hidden><i></i> 接口实现</span></label><label><input type="checkbox" id="references" checked><i class="reference-line"></i>依赖引用</label><label><input type="checkbox" id="neighbors">仅看所选类及邻居</label><span id="height-legend">高度 = 模块依赖层次</span></div>
      <div class="scene-bottom"><span id="gesture-hint">拖动旋转 · 滚轮缩放 · 右键平移 · 点击类查看详情</span><span id="metrics">WebGL 2</span></div>
    </section>
    <section id="city-stage" class="city-stage" hidden></section>
    <aside class="details panel"><div class="panel-title"><h2>类检查器</h2><button id="edit-diagram" aria-pressed="false" disabled>编辑类图</button></div><div id="structure-tools" hidden><button id="add-class">添加类</button><button id="reset-structure" disabled>恢复源码结构</button></div><div id="inspector"><div class="inspector-empty"><span>◇</span><h3>从一个类开始</h3><p>点击场景中的类卡片，或搜索类名。查看完整成员、依赖方向与源码位置。</p><div class="height-note">使用模块在上<br>↓<br>被依赖模块在下</div><p>同模块的类在同一层；循环依赖的模块也放在同层。</p></div></div></aside>
  </main><footer><span id="status" role="status">正在连接本地服务…</span><span id="changes">首次载入</span><button id="diagnostics-toggle">解析提示 <b id="diagnostic-count">0</b></button></footer>
  <dialog id="structure-dialog" aria-labelledby="structure-title"></dialog><dialog id="edit-card-dialog" aria-labelledby="edit-title"></dialog><dialog id="diagnostics-dialog"><div class="panel-title"><h2>解析提示</h2><button id="close-diagnostics" aria-label="关闭解析提示">关闭</button></div><p>无法静态确定的目标不生成确定关系。外部基类也可能出现在这里。</p><div id="diagnostics-list"></div></dialog>`;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const escapeHTML = (value: unknown) => String(value).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]!));
let repo: Repo | undefined, graph: Graph | undefined, selected = '', generation = 0;
let controller: AbortController | undefined;
let samplePath = '';
let scene: ClassScene;
let architecture: ArchitecturePanel;
let sourceGraph: Graph | undefined;
let layoutGeneration = 0, opening = false;
let directionExceptions: Graph['edges'] = [];
let layerRange: LayerRange;
let history: HistoryPanel;
let displayedCommit: Commit | undefined;
let pendingCommit: Commit | undefined;
let openingProject = false;
const forceModes=['planar','spatial'] as const;
let layoutMode:LayoutMode='planar';
let city: CityView | undefined;
let cityOn = false, citySample = 0, cityTicket = 0;
let citySnapshot: { project: Repo; sample: number } | undefined;

function showCityError(error: unknown): void {
  const banner = $('city-error');
  banner.textContent = `演化城市加载失败 · ${error instanceof Error ? error.message : String(error)}`;
  banner.hidden = false;
}

async function loadCity(): Promise<void> {
  if (!repo || !city) return;
  const ticket = ++cityTicket;
  const project = repo;
  const sample = citySample;
  $('city-error').hidden = true;
  city.setLoading();
  try {
    const data = await api<CityData>(`/api/city-timeline?repo=${project.id}&sample=${sample}`);
    if (ticket !== cityTicket || repo !== project) return;
    city.setData(data);
    citySnapshot = { project, sample };
    city.finishLoading(sample);
    if (displayedCommit) city.syncCommit(displayedCommit.sha, displayedCommit.date);
  } catch (error) {
    if (ticket !== cityTicket || repo !== project) return;
    if (citySnapshot?.project === project) {
      citySample = citySnapshot.sample;
      city.finishLoading(citySample);
    } else {
      setCityMode(false);
    }
    showCityError(error);
  }
}

function setCityMode(on: boolean): void {
  if (on && !repo) return;
  cityOn = on;
  app.classList.toggle('city-on', on);
  $('city-stage').hidden = !on;
  $('city-toggle').setAttribute('aria-pressed', String(on));
  if (on) {
    try {
      city ??= new CityView($('city-stage'), {
        onCommit: sha => { if (cityOn) history.setCurrent(sha); },
        onSample: n => { citySample = n; void loadCity(); },
      });
      city.setActive(true);
      void loadCity();
    } catch (error) {
      setCityMode(false);
      showCityError(error);
    }
  } else {
    cityTicket++;
    city?.setActive(false);
    $('city-error').hidden = true;
    if (graph) history.setCurrent(graph.commit);
  }
}
let editing=false, draftId='', placementId='', storageWarning='';
let baseGraph:Graph, baseLayout:LayoutResult;
let packages=new Map<string,PackageEdit>();
let texts=new Map<string,CardText>(), placements=new Map<string,Placement>();

async function api<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {...options, headers: {'Content-Type': 'application/json', ...options.headers}});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `请求失败 (${response.status})`);
  return data;
}
function setBusy(busy: boolean) {
  $('loading').hidden = !busy; app.setAttribute('aria-busy', String(busy));
  $<HTMLButtonElement>('edit-diagram').disabled=busy||!graph;
  $<HTMLButtonElement>('add-class').disabled=busy;
  $<HTMLButtonElement>('reset-structure').disabled=busy||!baseLayout||!hasStructure(baseLayout.structure);
  scene?.setEditing(editing&&!busy);
  for(const mode of forceModes)$<HTMLButtonElement>(`${mode}-layout`).disabled=busy||!graph?.nodes.length;
}
function showError(error: unknown) {
  $('error').textContent = error instanceof Error ? error.message : String(error);
  $('error').hidden = false; $('status').textContent = '载入失败 · 已保留上次成功视图'; setBusy(false);
}
function newRequest() {
  controller?.abort(); controller = new AbortController(); generation++; layoutGeneration++; opening = true;
  $('error').hidden = true; setBusy(true); $('status').textContent = '正在读取…';
  return {ticket: generation, signal: controller.signal};
}

function layoutProject(project: Repo) {
  return JSON.stringify(project.language === 'java' ? [project.path, project.scope, 'java'] : [project.path, project.scope]);
}

async function openProject(path: string, scope: string, language: LanguageChoice) {
  openingProject = true;
  pendingCommit = undefined;
  $('city-error').hidden = true;
  const {ticket, signal} = newRequest();
  try {
    const next = await api<Repo>('/api/open', {method: 'POST', body: JSON.stringify({path, scope, language}), signal});
    const initial = next.head;
    const nextGraph = await api<Graph>(`/api/graph?repo=${next.id}&sha=${initial}`, {signal});
    if (ticket !== generation) return;
    $('status').textContent = '正在恢复或计算布局…';
    const layout = await prepareView(next,nextGraph,layoutMode);
    if (ticket !== generation) return;
    repo = next; graph = undefined; selected = '';
    displayedCommit = next.commits.find(commit => commit.sha === nextGraph.commit);
    $('repo-path').setAttribute('title', path);
    $('project-name').textContent = next.name;
    $('project-language').textContent = next.language === 'java' ? 'Java' : 'Python';
    $('project-language').hidden = false;
    sourceGraph = nextGraph;
    opening = false;
    applyGraph(true,layout);
    history.setRepo(next.id, nextGraph.commit);
    $<HTMLButtonElement>('history-toggle').disabled = false;
    $<HTMLButtonElement>('city-toggle').disabled = false;
    if (cityOn) void loadCity();
    void architecture.setProject(next.id, nextGraph);
  } catch (error) {if (ticket === generation && !(error instanceof DOMException && error.name === 'AbortError')) {opening = false; showError(error);}}
  finally {if (ticket === generation) openingProject = false;}
}

async function openRevision(commit: Commit, expectedBaseline?: string) {
  if (!repo || openingProject) return false;
  const project = repo;
  pendingCommit = commit;
  const {ticket, signal} = newRequest();
  try {
    const next = await api<Graph>(`/api/graph?repo=${project.id}&sha=${commit.sha}`, {signal});
    if (ticket !== generation) return false;
    if (expectedBaseline && expectedBaseline !== next.baselineId) {
      throw new Error('架构基准已更新，请重新载入项目。');
    }
    $('status').textContent = '正在恢复或计算布局…';
    const result = await prepareView(project,next,layoutMode);
    if (ticket !== generation) return false;
    displayedCommit = commit;
    sourceGraph = next;
    applyGraph(true,result);
    history.setCurrent(commit.sha);
    if (cityOn && citySnapshot?.project === project) city?.syncCommit(commit.sha, commit.date);
    architecture.setGraph(next);
    return true;
  } catch (error) {
    if (ticket === generation) showError(new Error(`提交 ${commit.sha.slice(0, 10)} · ${(error as Error).message}`));
    return false;
  } finally {
    if (ticket === generation) {
      opening = false;
      pendingCommit = undefined;
    }
  }
}

async function prepareView(project:Repo,parsed:Graph,mode:LayoutMode,candidate?:StructureDraft){
  const projectKey=layoutProject(project),id=draftKey(project.path,project.scope,project.language??'python',parsed.commit);
  let structure=candidate??emptyStructure(),raw:string|null=null,warning='';
  try{
    raw=localStorage.getItem(id+':structure');
    if(!candidate)structure=decodeStructure(raw);
  }catch{warning='本地结构草稿读取失败';}
  const view=projectStructure(parsed,structure);
  const result=await getLayout(projectKey,view,mode);
  const placementKey=view===parsed?result.key:await layoutFingerprint(projectKey,parsed,layoutVersion(mode));
  return {...result,parsed,view,structure,raw,draftId:id,placementKey,warning:warning||result.warning};
}
type LayoutResult=Awaited<ReturnType<typeof prepareView>>;
function renderLayout(reset:boolean, result:LayoutResult){
  const next=result.view;
  baseGraph=next;baseLayout=result;
  draftId=result.draftId;
  placementId=draftId+':'+result.placementKey;
  texts=new Map();placements=new Map();packages=new Map();storageWarning='';
  try{texts=readEntries(draftId,isCardText);placements=readEntries(placementId,isPlacement);packages=readEntries(placementId+':packages',isPackageEdit);}
  catch{storageWarning='本地编辑草稿读取失败';}
  const visibleIds=new Set(next.nodes.map(n=>n.id));
  for(const id of texts.keys())if(!visibleIds.has(id))texts.delete(id);
  for(const id of placements.keys())if(!visibleIds.has(id))placements.delete(id);
  graph={...next,nodes:next.nodes.map(n=>displayNode(n,texts.get(n.id)))};
  const layout=currentLayout();
  directionExceptions=inheritanceExceptions(next,layout);
  scene.setGraph(graph,new Map(),reset,layout);
  $('viewport').dataset.layoutKey=result.key;
  $('viewport').dataset.layoutSource=result.source;
  $('viewport').dataset.layoutMode=layoutMode;
  for(const mode of forceModes) $(`${mode}-layout`).setAttribute('aria-pressed',String(layoutMode===mode));
  const unit=next.language==='java'?'包':'模块';
  const height=next.architectureId?'架构层级':`${unit}依赖层次`;
  $('height-legend').textContent=layoutMode==='spatial'?`高度带 = ${height}`:`高度 = ${height}`;
}
function finishLayout(next:Graph,result:LayoutResult){
  setBusy(false);
  const layoutStatus=storageWarning||result.warning||(result.source==='cache'?'已恢复固定布局':'布局已生成并缓存');
  const hasDraft=hasStructure(result.structure)||packages.size>0||texts.size>0||placements.size>0;
  $('status').textContent=`已就绪 · ${next.stats.files} 个文件 · ${layoutStatus}${hasDraft?' · 已载入类图草稿':''}`;
}
async function toggleForceLayout(requested:typeof forceModes[number]){
  if(!repo||!graph?.nodes.length||app.getAttribute('aria-busy')==='true')return;
  const next=baseLayout.parsed,mode=layoutMode===requested?'elk':requested,projectTicket=generation,ticket=++layoutGeneration;
  setBusy(true);$('error').hidden=true;
  $('status').textContent='正在恢复或计算布局…';
  try{
    const result=await prepareView(repo,next,mode);
    if(ticket!==layoutGeneration||projectTicket!==generation)return;
    layoutMode=mode;
    applyGraph(false,result);
    if(!layerRange.value)scene.fit();
  }catch(error){if(ticket===layoutGeneration&&projectTicket===generation)showError(error);}
}
function applyGraph(reset:boolean,result:LayoutResult) {
  const next=result.view,range=reset?null:layerRange.value;
  const pending = next.pendingModules?.length || 0;
  const baseline = next.baselineKind === 'architecture' ? '架构基准' : '依赖基准';
  const unit = next.language === 'java' ? '包' : '模块';
  $('changes').textContent = pending ? `${baseline} · ${pending} 个${unit}待分层` : baseline;
  graph = next;
  renderLayout(reset,result);
  $('viewport').dataset.view = next.architectureId ? 'architecture' : 'dependency';
  $('implements-legend').hidden = next.language !== 'java';
  layerRange.setLayers([...new Set(next.nodes.map(n=>n.layer))].map(layer=>({layer,label:layerLabel(layer),count:next.nodes.filter(n=>n.layer===layer).length})));
  const commit = displayedCommit?.sha === next.commit ? displayedCommit : undefined;
  $('active-version').textContent = `${repo!.name} / ${next.architectureId ? '架构类图' : '项目类图'}`;
  $('current-commit').textContent = `${next.commit.slice(0, 10)}  ${commit?.subject || ''}`;
  $('current-commit').dataset.sha = next.commit;
  $('current-commit').title = next.commit;
  $('class-count').textContent = String(next.stats.classes); $('edge-count').textContent = String(next.stats.edges); $('layer-count').textContent = String(next.stats.layers);
  $('diagnostic-count').textContent = String(next.diagnostics.length);
  $('diagnostics-list').innerHTML = next.diagnostics.length ? next.diagnostics.map(d => `<div class="diagnostic"><code>${escapeHTML(d.path)}:${d.line}</code><p>${escapeHTML(d.message)}</p></div>`).join('') : '<p>没有解析提示。</p>';
  $('empty').hidden = next.nodes.length > 0;
  $('empty').textContent=hasStructure(result.structure)?'当前草稿没有类，可以在类检查器中添加类或恢复源码结构。':'当前源码范围内没有找到类，可以调整源码目录。';
  if (!next.nodes.some(n => n.id === selected)) selected = '';
  layerRange.setValue(range);chooseRange(layerRange.value,reset);
  if (selected) inspect(selected); else renderDefaultInspector();
  updateFilter();if(selected)$('search-results').hidden=true; finishLayout(next,result);
}
function layerLabel(layer: number) {
  if (graph?.pendingLayer === layer) return '待分层区';
  const name = graph?.architectureLayers?.find(item=>item.order===layer)?.name;
  return name && graph?.architectureId ? `L${layer} · ${name}` : name || `依赖层 L${layer}`;
}
function currentLayout(){
  return packageLayout(editedLayout(baseLayout.layout,baseGraph.edges,placements),baseGraph.edges,packages);
}
let selectedPackage='';
function inspectPackage(id:string,delta?:Placement){
  const node=baseGraph.nodes.find(n=>n.id===id);if(!node)return;
  if(delta){
    const key=packageKey(node.layer,node.module);
    const box=scenePackage(node.layer,node.module);
    const prior=packages.get(key);
    const value={x:(prior?.x??0)+delta.x,z:(prior?.z??0)+delta.z,width:prior?.width??box.width,depth:prior?.depth??box.depth};
    try{writeEntry(placementId+':packages',key,value,isPackageEdit);}
    catch{$('status').textContent='包位置保存失败';return;}
    packages.set(key,value);
    const layout=currentLayout();scene.setGraph(graph!,new Map(),false,layout,false);
    directionExceptions=inheritanceExceptions(baseGraph,layout);chooseRange(layerRange.value,false);
    $('status').textContent='包位置已保存';
  }
  selected='';selectedPackage=id;scene.select('');scene.highlightPackage(id);
  $('search-results').hidden=true;
  const box=scenePackage(node.layer,node.module);
  $('inspector').innerHTML=`<div class="class-detail"><div class="class-module">${graph?.language==='java'?'包':'模块'} · ${escapeHTML(layerLabel(node.layer))}</div><h2>${escapeHTML(node.module||'根模块')}</h2><p>${box.ids.length} 个类</p>
    ${editing?'<button id="package-settings">调整包布局</button>':''}<button id="clear-package">取消选择</button></div>`;
  if(editing)$('package-settings').onclick=()=>editPackage(id);
  $('clear-package').onclick=renderDefaultInspector;
}
function scenePackage(layer:number,module:string){
  return currentLayout().boards.find(b=>b.layer===layer)!.modules.find(g=>g.module===module)!;
}
function editPackage(id:string){
  if(app.getAttribute('aria-busy')==='true')return;
  const node=baseGraph.nodes.find(n=>n.id===id)!;
  const key=packageKey(node.layer,node.module),context=baseLayout;
  const cards=editedLayout(baseLayout.layout,baseGraph.edges,placements);
  const group=cards.boards.find(b=>b.layer===node.layer)!.modules.find(g=>g.module===node.module)!;
  const actual=currentLayout().boards.find(b=>b.layer===node.layer)!.modules.find(g=>g.module===node.module)!;
  const dialog=$<HTMLDialogElement>('structure-dialog');
  dialog.innerHTML=`<form class="card-form"><h2 id="structure-title">调整包布局</h2><p>${escapeHTML(node.module||'根模块')} · L${node.layer}</p>
    ${(['x','z','width','depth'] as const).map((field,i)=>`<label>${['中心 X','中心 Z','宽度','深度'][i]}<input type="number" step="any" required name="${field}" value="${actual[field]}" ${i>1?'min="0.1"':''}></label>`).join('')}
    <p>移动会带上包内的类。尺寸会自动容纳类框。</p><p role="alert" hidden></p><footer><button type="button" data-reset>恢复自动布局</button><button type="button" data-close>取消</button><button class="primary">应用</button></footer></form>`;
  const form=dialog.querySelector('form')!;
  function save(value:PackageEdit|null){
    if(context!==baseLayout||app.getAttribute('aria-busy')==='true'){dialog.close();return;}
    try{writeEntry(placementId+':packages',key,value,isPackageEdit);}
    catch{const error=form.querySelector<HTMLElement>('[role=alert]')!;error.hidden=false;error.textContent='包布局保存失败';return;}
    if(value)packages.set(key,value);else packages.delete(key);
    const layout=currentLayout();
    scene.setGraph(graph!,new Map(),false,layout);
    directionExceptions=inheritanceExceptions(baseGraph,layout);
    chooseRange(layerRange.value,false);if(selectedPackage)inspectPackage(id);else inspect(id);
    $('status').textContent=value?'包布局已保存':'已恢复包的自动布局';dialog.close();
  }
  form.onsubmit=e=>{e.preventDefault();const data=new FormData(form);
    save({x:Number(data.get('x'))-group.x,z:Number(data.get('z'))-group.z,width:Number(data.get('width')),depth:Number(data.get('depth'))});
  };
  form.querySelector<HTMLButtonElement>('[data-close]')!.onclick=()=>dialog.close();
  form.querySelector<HTMLButtonElement>('[data-reset]')!.onclick=()=>save(null);
  dialog.showModal();
}
function savePlacement(id:string,value:Placement|null){
  const node=baseGraph.nodes.find(n=>n.id===id)!;
  const offset=packages.get(packageKey(node.layer,node.module));
  if(value&&offset)value={x:value.x-offset.x,z:value.z-offset.z};
  try{
    writeEntry(placementId,id,value,isPlacement);
    if(value)placements.set(id,value);else placements.delete(id);
  }catch{
    scene.applyPlacement(currentLayout(),id);
    $('status').textContent='位置保存失败，请检查浏览器本地存储';return;
  }
  const layout=currentLayout();
  scene.applyPlacement(layout,id);
  directionExceptions=inheritanceExceptions(baseGraph,layout);
  chooseRange(layerRange.value,false);
  $('status').textContent=value?'类框位置已保存':'已恢复自动位置';
}

function saveText(id:string,value:CardText|null){
  const original=baseGraph.nodes.find(n=>n.id===id)!;
  try{writeEntry(draftId,id,value,isCardText);}
  catch{$('status').textContent='类框内容保存失败，请检查浏览器本地存储';return false;}
  if(value)texts.set(id,value);else texts.delete(id);
  const node=displayNode(original,value??undefined);
  graph={...graph!,nodes:graph!.nodes.map(n=>n.id===id?node:n)};
  scene.updateCard(graph,node);updateFilter();inspect(id);
  $('status').textContent=value?'类框内容已保存':'已恢复源码内容';
  return true;
}

async function editStructure(edit:StructureEdit){
  if(!repo||!graph||!editing||app.getAttribute('aria-busy')==='true')throw new Error('请等待当前操作完成。');
  const prior=baseLayout,projectTicket=generation,ticket=++layoutGeneration;
  const next=changeStructure(prior.structure,prior.parsed,graph,edit);
  setBusy(true);
  $('status').textContent='正在更新草稿布局…';
  try{
    const result=await prepareView(repo,prior.parsed,layoutMode,next);
    if(projectTicket!==generation||ticket!==layoutGeneration)throw new Error('当前视图已切换。');
    const key=prior.draftId+':structure';
    if(localStorage.getItem(key)!==prior.raw)throw new Error('另一页面已更新草稿，请刷新后再编辑。');
    result.raw=hasStructure(next)?JSON.stringify(next):null;
    if(result.raw===null)localStorage.removeItem(key);else localStorage.setItem(key,result.raw);
    if(edit.type==='add'){selected=edit.node.id;$<HTMLInputElement>('search').value='';}
    applyGraph(false,result);
    if(edit.type==='add'){inspect(edit.node.id);scene.focus(edit.node.id);}
    $('status').textContent=edit.type==='reset'?'已恢复源码结构':'类图结构已保存';
  }catch(error){
    if(projectTicket===generation&&ticket===layoutGeneration){setBusy(false);$('status').textContent=(error as Error).message;}
    throw error;
  }
}
function requestStructure(edit:StructureEdit){
  void editStructure(edit).catch(error=>{$('status').textContent=error.message;});
}
function openStructureForm(addingClass:boolean){
  if(!graph||app.getAttribute('aria-busy')==='true')return;
  const context=baseLayout;
  structureForm($<HTMLDialogElement>('structure-dialog'),graph,context.parsed,graph.nodes.find(n=>n.id===selected),addingClass,edit=>{
    if(context!==baseLayout)return Promise.reject(new Error('当前视图已切换，请重新打开编辑器。'));
    return editStructure(edit);
  });
}
function renderDefaultInspector() {
  selectedPackage='';
  const unit = graph?.language === 'java' ? '包' : '模块';
  $('inspector').innerHTML = `<div class="inspector-empty"><span>◇</span><h3>${editing?'选择要编辑的类':'从一个类开始'}</h3><p>${editing?'拖动类框调整位置。选中类后可编辑类名、属性和方法。':'点击类卡片或搜索类名，查看完整成员及源码证据。'}</p><div class="height-note">${graph?.architectureId ? "高度表达架构职责" : `高度表达${unit}依赖`}<br>同${unit}的类在同一平面</div><p>选择单层可像二维 UML 一样阅读。</p></div><div class="module-list"><h3>项目${unit}</h3>${[...new Set(graph?.nodes.map(n => n.module))].map(m => `<button data-module="${escapeHTML(m)}"><span>${escapeHTML(m || (unit === '包' ? '默认包' : '根模块'))}</span><b>${graph!.nodes.filter(n => n.module === m).length}</b></button>`).join('')}</div>`;
  $('inspector').querySelectorAll<HTMLButtonElement>('[data-module]').forEach(b => b.onclick = () => {$<HTMLInputElement>('search').value = b.dataset.module!; updateFilter();});
  scene.select('');
}
function inspect(id: string) {
  const node = graph?.nodes.find(n => n.id === id); if (!node) return;
  const range=layerRange.value;
  if (range && (node.layer<range[0]||node.layer>range[1])) chooseLayer(node.layer);
  selectedPackage='';selected = id; scene.select(id); $('search-results').hidden = true;
  const outgoing = graph!.edges.filter(e => e.source === id), incoming = graph!.edges.filter(e => e.target === id);
  const isAdded=baseLayout.structure.added.some(n=>n.id===id);
  const names=new Map(graph!.nodes.map(n=>[n.id,n.name]));
  const relation = (edges: typeof outgoing, incoming_: boolean) => edges.length ? edges.map(edge => {
    const other = incoming_ ? edge.source : edge.target;
    const label = edge.kind === 'inherits' ? (incoming_ ? '继承自此类型' : '继承')
      : edge.kind === 'implements' ? (incoming_ ? '实现此接口' : '接口实现') : (incoming_ ? '引用此类' : '依赖引用');
    const evidence=edge.evidence[0];
    return `<div class="relation"><button data-class="${escapeHTML(other)}">${escapeHTML(names.get(other))}</button><span>${label}</span><small>${evidence?`${escapeHTML(evidence.path)}:${evidence.line} · ${escapeHTML(evidence.reason)}`:'手动添加'}</small>${editing?`<button class="remove-link" data-unlink="${escapeHTML(edgeKey(edge))}">删除关系</button>`:''}</div>`;
  }).join('') : '<p class="muted">无已解析关系</p>';
  $('inspector').innerHTML = `<div class="class-detail"><div class="class-module">${escapeHTML(node.module || (graph?.language === 'java' ? '默认包' : ''))}</div><h2>${escapeHTML(node.qualname)}</h2><code class="source-location">${isAdded?'手动添加的类':escapeHTML(node.path)+':'+node.line}</code><div class="class-badges"><span>${escapeHTML(layerLabel(node.layer))}</span>${isAdded||texts.has(id)||placements.has(id)?'<span title="此类含本地保存的编辑">类图草稿</span>':''}${node.declaration ? `<span>${escapeHTML(node.declaration)}</span>` : ''}${node.cycle.length ? '<span class="cycle-badge">循环依赖</span>' : ''}</div><button id="focus-class" class="primary">聚焦此类</button><button id="clear-class" class="quiet">取消选择</button>${editing?`<div class="editor-actions"><button id="edit-content" class="primary">编辑内容</button><button id="reset-position" ${placements.has(id)?'':'disabled'}>恢复自动位置</button><button id="reset-content" ${texts.has(id)?'':'disabled'}>${isAdded?'恢复初始内容':'恢复源码内容'}</button><button id="edit-package">调整包布局</button><button id="add-link" ${graph!.nodes.length<2?'disabled':''}>添加关系</button><button id="remove-class">删除类</button></div>`:''}${node.docstring ? `<p class="docstring">${escapeHTML(node.docstring.split('\n\n')[0])}</p>` : ''}${node.cycle.length ? `<p class="cycle-note">循环依赖组：${node.cycle.map(escapeHTML).join('、')}</p>` : ''}
    <h3>属性 <span>${node.attributes.length}</span></h3><div class="members">${node.attributes.map(a => `<div><code>${a.visibility ? escapeHTML(a.visibility) + ' ' : ''}${escapeHTML(a.name)}${a.type ? ': ' + escapeHTML(a.type) : ''}</code><small>${a.line?'L'+a.line:'草稿'}</small></div>`).join('') || '<p class="muted">无显式属性</p>'}</div>
    <h3>方法 <span>${node.methods.length}</span></h3><div class="members">${node.methods.map(m => `<div><code>${m.visibility ? escapeHTML(m.visibility) + ' ' : ''}${escapeHTML(m.signature)}</code><small>${m.line?'L'+m.line:'草稿'}</small></div>`).join('') || '<p class="muted">无显式方法</p>'}</div>
    <h3>依赖 / 基类 <span>${outgoing.length}</span></h3>${relation(outgoing, false)}<h3>被引用 / 子类 <span>${incoming.length}</span></h3>${relation(incoming, true)}</div>`;
  if(editing){
    $('edit-package').onclick=()=>editPackage(id);
    $('add-link').onclick=()=>openStructureForm(false);
    $('remove-class').onclick=()=>{
      if(app.getAttribute('aria-busy')==='true')return;
      const count=new Set([...outgoing,...incoming].map(edgeKey)).size;
      if(confirm(`从草稿删除 ${node.name} 和相连的 ${count} 条关系？`))requestStructure({type:'delete',id});
    };
    const links=new Map([...outgoing,...incoming].map(e=>[edgeKey(e),e]));
    $('inspector').querySelectorAll<HTMLButtonElement>('[data-unlink]').forEach(b=>b.onclick=()=>{
      const edge=links.get(b.dataset.unlink!);
      if(edge)requestStructure({type:'unlink',edge});
    });
    $('edit-content').onclick=()=>{
      if(app.getAttribute('aria-busy')==='true')return;
      const original=baseGraph.nodes.find(n=>n.id===id)!,context=draftId;
      editCard($<HTMLDialogElement>('edit-card-dialog'),texts.get(id)??originalText(original),
        draft=>context===draftId&&saveText(id,draft));
    };
    $('reset-position').onclick=()=>{if(app.getAttribute('aria-busy')==='true')return;savePlacement(id,null);inspect(id);};
    $('reset-content').onclick=()=>{if(app.getAttribute('aria-busy')!=='true')saveText(id,null);};
  }
  $('focus-class').onclick = () => scene.focus(id);
  $('clear-class').onclick = () => {selected = ''; renderDefaultInspector(); updateFilter();};
  $('inspector').querySelectorAll<HTMLButtonElement>('[data-class]').forEach(b => b.onclick = () => inspect(b.dataset.class!));
  updateSceneFilter();
}
function updateSceneFilter() {
  scene.filter($<HTMLInputElement>('search').value, $<HTMLInputElement>('neighbors').checked, $<HTMLInputElement>('inheritance').checked, $<HTMLInputElement>('references').checked);
}
function chooseLayer(layer: number | null, fit=true) {
  layerRange.setValue(layer===null?null:[layer,layer]);chooseRange(layerRange.value,fit);
}
function restoreOverview() {
  chooseLayer(null,false);scene.fit();
}
function doubleClickLayer(layer:number|null){
  if(selected||selectedPackage){selected='';renderDefaultInspector();}
  if(layer===null)restoreOverview();
  else chooseLayer(layer);
}
function chooseRange(range:LayerSelection,fit=true){
  scene.setLayerRange(range,fit);
  const packageNode=selectedPackage&&graph?.nodes.find(n=>n.id===selectedPackage);
  if(packageNode&&range&&(packageNode.layer<range[0]||packageNode.layer>range[1]))renderDefaultInspector();
  if(selected&&range){const node=graph?.nodes.find(n=>n.id===selected);if(node&&(node.layer<range[0]||node.layer>range[1])){selected='';renderDefaultInspector();updateFilter();}}
  const nodes=graph?.nodes.filter(n=>!range||(n.layer>=range[0]&&n.layer<=range[1]))??[];
  const layers=new Set(nodes.map(n=>n.layer));
  $('layer-hint').textContent=range&&range[0]===range[1]?`${layerLabel(range[0])} · ${nodes.length} 个类`:`${range?`L${range[0]} — L${range[1]}`:'全部类图层'} · ${layers.size} 个平面 · ${nodes.length} 个类`;
  $('layer-hint').title='拖动两端选择范围。点击刻度或双击平面只看一层，双击画布空白处恢复全图。仅列出含类的平面，层号保留原值。';
  const exceptions=directionExceptions.filter(e=>{const layer=graph?.nodes.find(n=>n.id===e.source)?.layer;return layer!==undefined&&(!range||(layer>=range[0]&&layer<=range[1]));}).length;
  if(exceptions)$('layer-hint').textContent+=` · ${exceptions} 条继承未按父类在上排列，请按箭头阅读`;
}
function updateFilter() {
  const query = $<HTMLInputElement>('search').value.trim().toLowerCase();
  updateSceneFilter();
  const matches = graph?.nodes.filter(n => n.id.toLowerCase().includes(query)||n.name.toLowerCase().includes(query)||n.module.toLowerCase().includes(query)) || [];
  $('search-results').hidden = !query;
  $('search-results').innerHTML = matches.slice(0, 40).map(n => `<button data-class="${escapeHTML(n.id)}" aria-label="${escapeHTML(n.name)}"><strong>${escapeHTML(n.name)}</strong><small>${escapeHTML(n.module)} · L${n.layer}</small></button>`).join('') || '<p>没有找到匹配的类</p>';
  $('search-results').querySelectorAll<HTMLButtonElement>('button').forEach(b => b.onclick = () => inspect(b.dataset.class!));
}

async function start() {
  try {
    scene = new ClassScene($('viewport'), inspect, doubleClickLayer, (fps, calls) => {$('metrics').textContent = `${fps} FPS · ${calls} 绘制`;},savePlacement,inspectPackage);
    layerRange = new LayerRange($('layer-range'),chooseRange);
    history = new HistoryPanel($('commit-history'), commit => void openRevision(commit),
      (id, offset, refresh) => api<HistoryPage>(`/api/history?repo=${id}&offset=${offset}${refresh ? '&refresh=1' : ''}`));
    $('history-toggle').onclick = () => $('history-toggle').setAttribute('aria-expanded', String(history.show()));
    $('city-toggle').onclick = () => setCityMode(!cityOn);
    architecture = new ArchitecturePanel($('architecture-panel'), async plan => {
      if (plan?.baselineId) {
        if (graph?.baselineId === plan.baselineId && !opening) return true;
        const commit = pendingCommit ?? displayedCommit;
        return commit ? openRevision(commit, plan.baselineId) : false;
      }
      if (!sourceGraph || !repo || opening) return false;
      const ticket = ++layoutGeneration, projectTicket = generation;
      const next = plan ? applyArchitecture(sourceGraph, plan) : sourceGraph;
      setBusy(true); $('error').hidden = true; $('status').textContent = '正在恢复或计算布局…';
      try {
        const result = await prepareView(repo,next,layoutMode);
        if (ticket !== layoutGeneration || projectTicket !== generation) return false;
        applyGraph(true,result);
        return true;
      } catch(error) {if(ticket === layoutGeneration && projectTicket === generation) showError(error);}
      return false;
    }, layer => chooseLayer(layer));
    for(const mode of forceModes) $(`${mode}-layout`).onclick=()=>void toggleForceLayout(mode);
    $('add-class').onclick=()=>openStructureForm(true);
    $('reset-structure').onclick=()=>{
      if(confirm('恢复当前提交的源码结构？手动添加的类与关系会被移除，已删除的源码类与关系会重新显示。'))requestStructure({type:'reset'});
    };
    $('edit-diagram').onclick=()=>{
      editing=!editing;scene.setEditing(editing);$('structure-tools').hidden=!editing;
      $('edit-diagram').setAttribute('aria-pressed',String(editing));
      $('edit-diagram').textContent=editing?'退出编辑':'编辑类图';
      $('gesture-hint').textContent=editing?'拖动类框或包移动 · 拖动包外空白旋转 · 草稿保存在此浏览器':'拖动旋转 · 滚轮缩放 · 右键平移 · 点击类查看详情';
      if(selectedPackage)inspectPackage(selectedPackage);else if(selected)inspect(selected);else renderDefaultInspector();
    };
    $('fit').onclick = restoreOverview;
    $('front').onclick = () => {
      if(!graph?.nodes.length)return;
      const range=layerRange.value;
      if ($('horizontal').getAttribute('aria-pressed') === 'true' && (!range||range[0]!==range[1])) chooseLayer(graph.nodes.find(n=>n.id===selected)?.layer ?? range?.[0] ?? Math.min(...graph.nodes.map(n=>n.layer)));
      scene.fit(true);
    };
    const orient = (horizontal: boolean) => {
      scene.setOrientation(horizontal);
      $('horizontal').setAttribute('aria-pressed', String(horizontal));
      $('upright').setAttribute('aria-pressed', String(!horizontal));
      $('front').textContent = horizontal ? '俯视图' : '正视图';
    };
    $('horizontal').onclick = () => orient(true); $('upright').onclick = () => orient(false);
    $('search').addEventListener('input', updateFilter);
    ['neighbors', 'inheritance', 'references'].forEach(id => $(id).addEventListener('change', updateSceneFilter));
    const language = $<HTMLSelectElement>('language');
    const desktop = (window as Window & { dimScope?: { chooseRepository(): Promise<string | null> } }).dimScope;
    if (desktop) {
      const input = $<HTMLInputElement>('repo-path');
      const browse = document.createElement('button');
      browse.id = 'browse-repo';
      browse.type = 'button';
      browse.textContent = '选择目录';
      input.after(browse);
      browse.onclick = async () => {
        const path = await desktop.chooseRepository();
        if (!path || path === input.value) return;
        input.value = path;
        $<HTMLInputElement>('scope').value = '';
        language.value = 'auto';
      };
    }
    $('project-form').addEventListener('submit', e => {e.preventDefault(); openProject($<HTMLInputElement>('repo-path').value.trim(), $<HTMLInputElement>('scope').value.trim(), language.value as LanguageChoice);});
    $('sample').onclick = () => {$<HTMLInputElement>('repo-path').value = samplePath; $<HTMLInputElement>('scope').value = 'tinydb'; language.value = 'python'; openProject(samplePath, 'tinydb', 'python');};
    $('diagnostics-toggle').onclick = () => $<HTMLDialogElement>('diagnostics-dialog').showModal();
    $('close-diagnostics').onclick = () => $<HTMLDialogElement>('diagnostics-dialog').close();
    document.addEventListener('keydown', e => {
      if (e.key === '/' && !cityOn && !(e.target instanceof HTMLInputElement)) {e.preventDefault(); $('search').focus();}
      if (e.key === 'Escape') {$('search-results').hidden = true;}
    });
    const config = await api<{samplePath: string; initialPath: string; initialScope: string; initialLanguage?: LanguageChoice}>('/api/config');
    const source = sessionStorage.getItem('studio:project');
    if (source) {
      const project = JSON.parse(source);
      config.initialPath = project.path;
      config.initialScope = project.scope;
      config.initialLanguage = project.language;
    }
    samplePath = config.samplePath; $<HTMLInputElement>('repo-path').value = config.initialPath; $<HTMLInputElement>('scope').value = config.initialScope;
    language.value = config.initialLanguage ?? 'auto';
    await openProject(config.initialPath, config.initialScope, language.value as LanguageChoice);
  } catch (error) {showError(error instanceof Error && /WebGL/.test(error.message) ? new Error('浏览器无法创建 WebGL 2 场景，请启用硬件加速或使用支持 WebGL 2 的浏览器。') : error);}
}
window.addEventListener('pagehide', () => {controller?.abort(); scene?.dispose(); city?.dispose();});
void start();
