import './style.css';
import { ClassScene } from './scene';
import { ArchitecturePanel } from './architecture';
import { applyArchitecture } from './architecture-data';
import { getLayout } from './layout-client';
import { inheritanceExceptions } from './layout-display';
import type { ClassNode, Graph, Repo } from './types';

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <header class="topbar"><div class="brand"><span class="brand-icon">◈</span><div><strong>DimScope</strong><small>Python UML Explorer</small></div></div>
    <div class="project-heading"><span id="project-name">Python 项目</span><span class="tag">Three.js · Demo</span></div>
    <button id="sample" class="quiet">加载 TinyDB 样例</button>
  </header>
  <form id="project-form" class="project-bar"><label for="repo-path">Git 仓库</label><input id="repo-path" placeholder="本地 Git 仓库绝对路径" required autocomplete="off"><label for="scope">源码目录</label><input id="scope" placeholder="全部（跳过测试/文档）" autocomplete="off"><button type="submit" class="primary">打开项目</button></form>
  <div id="error" role="alert" hidden></div>
  <main class="workspace">
    <aside id="architecture-panel" class="architecture-panel panel"></aside>
    <section class="stage"><div class="stage-toolbar"><div class="search-box"><span>⌕</span><input id="search" type="search" aria-label="搜索类" placeholder="搜索类名或模块…"><kbd>/</kbd></div><button id="fit" title="恢复全图">恢复全图</button><button id="front" title="单层俯视，像二维 UML 类图一样阅读">俯视图</button><div class="orientation" role="group" aria-label="类框方向"><button id="upright" aria-pressed="false">立式类框</button><button id="horizontal" aria-pressed="true">水平类框</button></div></div>
      <div class="scene-heading"><div><h1 id="active-version">项目结构</h1><p id="current-commit">等待载入项目</p></div><div class="counts"><span><b id="class-count">0</b> 类</span><span><b id="edge-count">0</b> 关系</span><span><b id="layer-count">0</b> 层</span></div></div>
      <div class="diagram-controls"><select id="layer-select" aria-label="查看依赖层"><option value="all">全部依赖层</option></select><span id="layer-hint">按模块依赖分层 · 同模块的类在同一平面</span></div>
      <div id="viewport"></div><div id="loading" role="status" hidden><span class="spinner"></span><strong>正在读取提交与类结构…</strong></div><div id="empty" hidden>当前源码范围内没有找到类。<br>可以调整源码目录。</div>
      <div id="search-results" hidden></div><div class="legend"><label><input type="checkbox" id="inheritance" checked><i class="inherit-line"></i>继承</label><label><input type="checkbox" id="references" checked><i class="reference-line"></i>依赖引用</label><label><input type="checkbox" id="neighbors">仅看所选类及邻居</label><span id="height-legend">高度 = 模块依赖层次</span></div>
      <div class="scene-bottom"><span>拖动旋转 · 滚轮缩放 · 右键平移 · 点击类查看详情</span><span id="metrics">WebGL 2</span></div>
    </section>
    <aside class="details panel"><div class="panel-title"><h2>类检查器</h2><span class="muted">结构 / 证据</span></div><div id="inspector"><div class="inspector-empty"><span>◇</span><h3>从一个类开始</h3><p>点击场景中的类卡片，或搜索类名。查看完整成员、依赖方向与源码位置。</p><div class="height-note">使用模块在上<br>↓<br>被依赖模块在下</div><p>同模块的类在同一层；循环依赖的模块也放在同层。</p></div></div></aside>
  </main><footer><span id="status" role="status">正在连接本地服务…</span><span id="changes">首次载入</span><button id="diagnostics-toggle">解析提示 <b id="diagnostic-count">0</b></button></footer>
  <dialog id="diagnostics-dialog"><div class="panel-title"><h2>解析提示</h2><button id="close-diagnostics" aria-label="关闭解析提示">关闭</button></div><p>无法静态确定的目标不生成确定关系。外部基类也可能出现在这里。</p><div id="diagnostics-list"></div></dialog>`;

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

async function api<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {...options, headers: {'Content-Type': 'application/json', ...options.headers}});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `请求失败 (${response.status})`);
  return data;
}
function setBusy(busy: boolean) { $('loading').hidden = !busy; app.setAttribute('aria-busy', String(busy)); }
function showError(error: unknown) {
  $('error').textContent = error instanceof Error ? error.message : String(error);
  $('error').hidden = false; $('status').textContent = '载入失败 · 已保留上次成功视图'; setBusy(false);
}
function newRequest() {
  controller?.abort(); controller = new AbortController(); generation++; layoutGeneration++; opening = true;
  $('error').hidden = true; setBusy(true); $('status').textContent = '正在读取…';
  return {ticket: generation, signal: controller.signal};
}

async function openProject(path: string, scope: string) {
  const {ticket, signal} = newRequest();
  try {
    const next = await api<Repo>('/api/open', {method: 'POST', body: JSON.stringify({path, scope}), signal});
    const initial = next.head;
    const nextGraph = await api<Graph>(`/api/graph?repo=${next.id}&sha=${initial}`, {signal});
    if (ticket !== generation) return;
    $('status').textContent = '正在恢复或计算平面布局…';
    const layout = await getLayout(JSON.stringify([next.path,next.scope]), nextGraph);
    if (ticket !== generation) return;
    repo = next; graph = undefined; selected = '';
    $('repo-path').setAttribute('title', path);
    $('project-name').textContent = next.name;
    sourceGraph = nextGraph;
    opening = false;
    applyGraph(nextGraph, true, layout);
    void architecture.setProject(next.id, nextGraph);
  } catch (error) {if (ticket === generation && !(error instanceof DOMException && error.name === 'AbortError')) {opening = false; showError(error);}}
}
function applyGraph(next: Graph, reset: boolean, result: Awaited<ReturnType<typeof getLayout>>) {
  const changes = new Map<string, string>();
  $('changes').textContent = next.architectureId ? '架构方案已保存' : '当前项目 · 本地提交';
  graph = next;
  directionExceptions = inheritanceExceptions(next,result.layout);
  scene.setGraph(next, changes, reset, result.layout);
  $('viewport').dataset.layoutKey = result.key;
  $('viewport').dataset.layoutSource = result.source;
  $('viewport').dataset.view = next.architectureId ? 'architecture' : 'dependency';
  $('height-legend').textContent = next.architectureId ? '高度 = 架构层级' : '高度 = 模块依赖层次';
  $<HTMLSelectElement>('layer-select').innerHTML = '<option value="all">全部层级</option>' + [...new Set(next.nodes.map(n => n.layer))].sort((a,b)=>a-b).map(layer=>`<option value="${layer}">${escapeHTML(layerLabel(layer))} · ${next.nodes.filter(n=>n.layer===layer).length} 个类</option>`).join('');
  $<HTMLSelectElement>('layer-select').value = $('viewport').dataset.layer || 'all';
  const commit = repo?.commits.find(c => c.sha === next.commit);
  $('active-version').textContent = `${repo!.name} / ${next.architectureId ? '架构类图' : '项目类图'}`;
  $('current-commit').textContent = `${next.commit.slice(0, 10)}  ${commit?.subject || ''}`;
  $('current-commit').dataset.sha = next.commit;
  $('current-commit').title = next.commit;
  $('class-count').textContent = String(next.stats.classes); $('edge-count').textContent = String(next.stats.edges); $('layer-count').textContent = String(next.stats.layers);
  $('diagnostic-count').textContent = String(next.diagnostics.length);
  $('diagnostics-list').innerHTML = next.diagnostics.length ? next.diagnostics.map(d => `<div class="diagnostic"><code>${escapeHTML(d.path)}:${d.line}</code><p>${escapeHTML(d.message)}</p></div>`).join('') : '<p>没有解析提示。</p>';
  $('empty').hidden = next.nodes.length > 0;
  if (!next.nodes.some(n => n.id === selected)) selected = '';
  if (selected) inspect(selected); else renderDefaultInspector();
  chooseLayer($('viewport').dataset.layer === 'all' ? null : Number($('viewport').dataset.layer));
  updateFilter(); setBusy(false);
  $('status').textContent = `已就绪 · ${next.stats.files} 个文件 · ${result.warning || (result.source === 'cache' ? '已恢复固定布局' : '布局已生成并缓存')}`;
}
function layerLabel(layer: number) {
  const name = graph?.architectureLayers?.find(item=>item.order===layer)?.name;
  return name ? `L${layer} · ${name}` : `依赖层 L${layer}`;
}
function renderDefaultInspector() {
  $('inspector').innerHTML = `<div class="inspector-empty"><span>◇</span><h3>从一个类开始</h3><p>点击类卡片或搜索类名，查看完整成员及源码证据。</p><div class="height-note">${graph?.architectureId ? "高度表达架构职责" : "高度表达模块依赖"}<br>同模块的类在同一平面</div><p>选择单层可像二维 UML 一样阅读。</p></div><div class="module-list"><h3>项目模块</h3>${[...new Set(graph?.nodes.map(n => n.module))].map(m => `<button data-module="${escapeHTML(m)}"><span>${escapeHTML(m)}</span><b>${graph!.nodes.filter(n => n.module === m).length}</b></button>`).join('')}</div>`;
  $('inspector').querySelectorAll<HTMLButtonElement>('[data-module]').forEach(b => b.onclick = () => {$<HTMLInputElement>('search').value = b.dataset.module!; updateFilter();});
  scene.select('');
}
function inspect(id: string) {
  const node = graph?.nodes.find(n => n.id === id); if (!node) return;
  if ($<HTMLSelectElement>('layer-select').value !== 'all' && $<HTMLSelectElement>('layer-select').value !== String(node.layer)) chooseLayer(node.layer);
  selected = id; scene.select(id); $('search-results').hidden = true;
  const outgoing = graph!.edges.filter(e => e.source === id), incoming = graph!.edges.filter(e => e.target === id);
  const relation = (edges: typeof outgoing, incoming_: boolean) => edges.length ? edges.map(edge => {
    const other = incoming_ ? edge.source : edge.target;
    return `<div class="relation"><button data-class="${escapeHTML(other)}">${escapeHTML(other.split('.').at(-1))}</button><span>${edge.kind === 'inherits' ? (incoming_ ? '继承自此类' : '继承') : (incoming_ ? '引用此类' : '依赖引用')}</span><small>${escapeHTML(edge.evidence[0].path)}:${edge.evidence[0].line} · ${escapeHTML(edge.evidence[0].reason)}</small></div>`;
  }).join('') : '<p class="muted">无已解析关系</p>';
  $('inspector').innerHTML = `<div class="class-detail"><div class="class-module">${escapeHTML(node.module)}</div><h2>${escapeHTML(node.qualname)}</h2><code class="source-location">${escapeHTML(node.path)}:${node.line}</code><div class="class-badges"><span>${escapeHTML(layerLabel(node.layer))}</span>${node.cycle.length ? '<span class="cycle-badge">模块循环依赖</span>' : ''}</div><button id="focus-class" class="primary">聚焦此类</button><button id="clear-class" class="quiet">取消选择</button>${node.docstring ? `<p class="docstring">${escapeHTML(node.docstring.split('\n\n')[0])}</p>` : ''}${node.cycle.length ? `<p class="cycle-note">模块循环组：${node.cycle.map(escapeHTML).join('、')}</p>` : ''}
    <h3>属性 <span>${node.attributes.length}</span></h3><div class="members">${node.attributes.map(a => `<div><code>${escapeHTML(a.name)}${a.type ? ': ' + escapeHTML(a.type) : ''}</code><small>L${a.line}</small></div>`).join('') || '<p class="muted">无显式属性</p>'}</div>
    <h3>方法 <span>${node.methods.length}</span></h3><div class="members">${node.methods.map(m => `<div><code>${escapeHTML(m.signature)}</code><small>L${m.line}</small></div>`).join('') || '<p class="muted">无显式方法</p>'}</div>
    <h3>依赖 / 基类 <span>${outgoing.length}</span></h3>${relation(outgoing, false)}<h3>被引用 / 子类 <span>${incoming.length}</span></h3>${relation(incoming, true)}</div>`;
  $('focus-class').onclick = () => scene.focus(id);
  $('clear-class').onclick = () => {selected = ''; renderDefaultInspector(); updateFilter();};
  $('inspector').querySelectorAll<HTMLButtonElement>('[data-class]').forEach(b => b.onclick = () => inspect(b.dataset.class!));
  updateSceneFilter();
}
function updateSceneFilter() {
  scene.filter($<HTMLInputElement>('search').value, $<HTMLInputElement>('neighbors').checked, $<HTMLInputElement>('inheritance').checked, $<HTMLInputElement>('references').checked);
}
function chooseLayer(layer: number | null) {
  scene.setLayer(layer);
  $<HTMLSelectElement>('layer-select').value = layer === null ? 'all' : String(layer);
  $('layer-hint').textContent = layer === null ? (graph?.architectureId ? '按架构职责分层 · 同模块的类在同一平面' : '按模块依赖分层 · 同模块的类在同一平面') : `正在阅读 ${layerLabel(layer)}`;
  const exceptions=directionExceptions.filter(e=>layer===null||graph?.nodes.find(n=>n.id===e.source)?.layer===layer).length;
  if(exceptions)$('layer-hint').textContent+=` · ${exceptions} 条继承未按父类在上排列，请按箭头阅读`;
}
function updateFilter() {
  const query = $<HTMLInputElement>('search').value.trim().toLowerCase();
  updateSceneFilter();
  const matches = graph?.nodes.filter(n => n.id.toLowerCase().includes(query)) || [];
  $('search-results').hidden = !query;
  $('search-results').innerHTML = matches.slice(0, 40).map(n => `<button data-class="${escapeHTML(n.id)}" aria-label="${escapeHTML(n.name)}"><strong>${escapeHTML(n.name)}</strong><small>${escapeHTML(n.module)} · L${n.layer}</small></button>`).join('') || '<p>没有找到匹配的类</p>';
  $('search-results').querySelectorAll<HTMLButtonElement>('button').forEach(b => b.onclick = () => inspect(b.dataset.class!));
}

async function start() {
  try {
    scene = new ClassScene($('viewport'), inspect, (fps, calls) => {$('metrics').textContent = `${fps} FPS · ${calls} 绘制`;});
    architecture = new ArchitecturePanel($('architecture-panel'), async plan => {
      if (!sourceGraph || !repo || opening) return false;
      const ticket = ++layoutGeneration, projectTicket = generation;
      const next = plan ? applyArchitecture(sourceGraph, plan) : sourceGraph;
      setBusy(true); $('error').hidden = true; $('status').textContent = '正在恢复或计算平面布局…';
      try {
        const result = await getLayout(JSON.stringify([repo.path,repo.scope]), next);
        if (ticket !== layoutGeneration || projectTicket !== generation) return false;
        applyGraph(next, true, result);
        return true;
      } catch(error) {if(ticket === layoutGeneration && projectTicket === generation) showError(error);}
      return false;
    }, layer => chooseLayer(layer));
    $('fit').onclick = () => {chooseLayer(null); scene.fit();};
    $('front').onclick = () => {
      if ($('horizontal').getAttribute('aria-pressed') === 'true' && $<HTMLSelectElement>('layer-select').value === 'all') chooseLayer(graph?.nodes.find(n=>n.id===selected)?.layer ?? 0);
      scene.fit(true);
    };
    $('layer-select').onchange = () => {const value=$<HTMLSelectElement>('layer-select').value; chooseLayer(value==='all'?null:Number(value));};
    const orient = (horizontal: boolean) => {
      scene.setOrientation(horizontal);
      $('horizontal').setAttribute('aria-pressed', String(horizontal));
      $('upright').setAttribute('aria-pressed', String(!horizontal));
      $('front').textContent = horizontal ? '俯视图' : '正视图';
    };
    $('horizontal').onclick = () => orient(true); $('upright').onclick = () => orient(false);
    $('search').addEventListener('input', updateFilter);
    ['neighbors', 'inheritance', 'references'].forEach(id => $(id).addEventListener('change', updateSceneFilter));
    $('project-form').addEventListener('submit', e => {e.preventDefault(); openProject($<HTMLInputElement>('repo-path').value.trim(), $<HTMLInputElement>('scope').value.trim());});
    $('sample').onclick = () => {$<HTMLInputElement>('repo-path').value = samplePath; $<HTMLInputElement>('scope').value = 'tinydb'; openProject(samplePath, 'tinydb');};
    $('diagnostics-toggle').onclick = () => $<HTMLDialogElement>('diagnostics-dialog').showModal();
    $('close-diagnostics').onclick = () => $<HTMLDialogElement>('diagnostics-dialog').close();
    document.addEventListener('keydown', e => {
      if (e.key === '/' && !(e.target instanceof HTMLInputElement)) {e.preventDefault(); $('search').focus();}
      if (e.key === 'Escape') {$('search-results').hidden = true;}
    });
    const config = await api<{samplePath: string; initialPath: string; initialScope: string}>('/api/config');
    samplePath = config.samplePath; $<HTMLInputElement>('repo-path').value = config.initialPath; $<HTMLInputElement>('scope').value = config.initialScope;
    await openProject(config.initialPath, config.initialScope);
  } catch (error) {showError(error instanceof Error && /WebGL/.test(error.message) ? new Error('浏览器无法创建 WebGL 2 场景，请启用硬件加速或使用支持 WebGL 2 的浏览器。') : error);}
}
window.addEventListener('pagehide', () => {controller?.abort(); scene?.dispose();});
void start();
