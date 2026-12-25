import { getConfig } from '../shared/api';
import { byId as $, escapeHTML as esc } from '../shared/dom';
import './studio.css';
import { Editor, blank, parseDiagram, uid, connect, remove, resetRoutes, moveShapes,
  descendants, wrapSpace, unwrapSpace, visibleSpaces, duplicateSpace } from './diagram';
import type { Diagram, Vec } from './diagram';
import { catalog, createShape, linkTypes } from './catalog';
import { templates } from './templates';
import { desktop, drafts, openFile, saveFile } from './files';
import { projectImporter } from './project';
import { Viewport } from './viewport';
import type { Tool } from './viewport';
import { mouseForm, bindMouseForm, shortcut, mouse } from './mouse';
import { checkMode, modeOf } from './uml/schema';
import { place } from './uml/sync';
import { bindUmlPanel, umlPanel } from './uml/panel';
import { welcome, library, workspace, inspector, button, shapeFields, contextItems } from './ui';
import { icon } from './icons';
import { chartOf, changeChart } from './spatial/model';

const root = $('app');
const modal = document.createElement('dialog'),
  toast = document.createElement('div');
toast.className = 'toast';
toast.role = 'status';
document.body.append(modal, toast);
let editor: Editor | undefined, viewport: Viewport | undefined;
let selected = new Set<string>();
let docId = '',
  tool: Tool = 'select',
  timer = 0;
let saved: Promise<boolean> = Promise.resolve(true);
let generation = 0;
const empty = '<div class="empty">' + icon('Clock3', 24) + '<span>暂无最近编辑的图表</span></div>';

function message(text: unknown) {
  toast.textContent = text instanceof Error ? text.message : String(text);
  toast.classList.add('visible');
  clearTimeout(timer);
  timer = window.setTimeout(() => toast.classList.remove('visible'), 3400);
}
function persist() {
  const current = editor!.doc;
  $('sync').textContent = '正在保存草稿…';
  saved = drafts
    .store(docId, current)
    .then(() => {
      if (editor?.doc === current) $('sync').textContent = '草稿已保存';
      return true;
    })
    .catch(() => {
      if (editor?.doc === current) $('sync').textContent = '保存失败，请另存文件';
      return false;
    });
}
async function safeToLeave() {
  return (await saved) || confirm('本机草稿保存失败。确定要放弃未保存的修改吗？');
}
async function home() {
  if (!(await safeToLeave())) return;
  const ticket = ++generation;
  viewport?.dispose();
  viewport = undefined;
  editor = undefined;
  docId = '';
  saved = Promise.resolve(true);
  document.title = 'DimScope · 三维图表';
  root.innerHTML = welcome();
  try {
    const recent = await drafts.list();
    if (generation !== ticket) return;
    $('recent').innerHTML = recent.map(({id,doc,updated}) => {
      const time = new Date(updated).toLocaleString('zh-CN', {hour12:false});
      return `<div class="row"><button data-action="recent:${esc(id)}">
        ${icon('File',18)}<b>${esc(doc.title)}</b><span>${doc.shapes.length} 个图形</span><time>${time}</time></button>
        ${button('forget:'+id,'删除本机草稿','Trash2','',true)}</div>`;
    }).join('') || empty;
  } catch {
    $('recent').textContent = '无法读取本机草稿。仍可打开或保存图表文件。';
  }
}
function assignTool(next: Tool) {
  tool = next;
  viewport?.mode(next, !!editor?.presenting);
  for (const button of root.querySelectorAll<HTMLButtonElement>('.tools button')) {
    button.setAttribute('aria-pressed', String(button.dataset.action === next));
  }
}
function canvasHint(empty: boolean, resizable: boolean) {
  const orbit = shortcut('orbit') + '旋转', pan = shortcut('pan') + '平移';
  if (tool === 'orbit') return `${shortcut('primary')}旋转视角 · ${pan} · 滚轮缩放`;
  if (tool === 'pan') return `${shortcut('primary')}平移视角 · ${orbit} · 滚轮缩放`;
  if (tool === 'link') return selected.size ? '点击目标图形完成连接 · Esc 取消' : '点击起点图形';
  if (empty) return '从左侧拖入图形，或通过“文件”导入项目';
  if (selected.size > 1) return '拖动任一选中图形整体移动 · 斜视时拖动箭头升降 · Esc 取消';
  if (resizable) return `双击编辑 · 拖角或拖边调整尺寸 · ${orbit}后可拖动箭头升降`;
  return `${shortcut('primary')}框选 · ${pan} · ${orbit} · ${shortcut('menu')}单击打开菜单`;
}

function refresh(keepFields = false) {
  if (!editor || !viewport) return;
  const { doc, presenting } = editor;
  const picker = $<HTMLSelectElement>('diagram-mode');
  const mode = modeOf(doc);
  picker.value = doc.mode || 'free';
  if (picker.dataset.mode !== picker.value) {
    picker.dataset.mode = picker.value;
    $('palette').innerHTML = library(doc);
    root.querySelector<HTMLButtonElement>('[data-action=uml-code]')!.hidden = !mode;
    for (const b of root.querySelectorAll<HTMLButtonElement>('nav [data-action^="add:"]'))
      b.hidden = !!mode && !mode.kinds.includes(b.dataset.action!.slice(4));
  }
  const view=visibleSpaces(doc);
  const all = [...view.shapes, ...view.links];
  const items = all.filter(o => selected.has(o.id));
  if (items.length !== selected.size) selected = new Set(items.map(o => o.id));
  const current = items.length === 1 ? (view===doc ? items[0] :
    [...doc.shapes,...doc.links].find(n=>n.id===items[0].id)) : undefined;
  document.title = doc.title + ' · DimScope';
  $<HTMLInputElement>('title').value = doc.title;
  $('stats').textContent = doc.shapes.length + ' 个图形　' + doc.links.length + ' 条连线';
  const resizable = current && 'size' in current && catalog.get(current.kind)?.resizePlane;
  $('hint').textContent = canvasHint(!doc.shapes.length, !!resizable);
  if (tool==='select' && current && 'size' in current && chartOf(current)?.type==='streams')
    $('hint').textContent='拖动已选任务调整开始时间 · Alt 拖动调整时长 · Esc 取消';
  $('objects').innerHTML = all.map(n =>
    `<button data-action="pick:${esc(n.id)}" aria-pressed="${selected.has(n.id)}">
      ${icon('from' in n ? 'Link2' : n.kind==='space'?'Layers':'Box',15)}<span>${'spaceId' in n && n.spaceId?'↳ ':''}${esc(n.name || linkTypes.get(n.kind)?.title || n.kind)}</span></button>`
  ).join('') || '<p>暂无对象</p>';
  if (!keepFields) $('inspector').innerHTML = inspector(doc, current, selected.size);
  for (const [command, disabled] of Object.entries({
    undo: !editor.canUndo,
    redo: !editor.canRedo,
    recall: !doc.camera,
    focus: !selected.size,
    delete: !selected.size,
    copy: !current || 'from' in current,
  })) {
    root
      .querySelectorAll<HTMLButtonElement>('[data-action="' + command + '"]')
      .forEach((b) => (b.disabled = disabled));
  }
  viewport.draw(view, presenting ? new Set() : selected);
}
function edit(change: (doc: Diagram) => void, keepFields = false) {
  if (!editor || editor.presenting) return;
  editor.edit(change);
  refresh(keepFields);
  persist();
}
function updateChart(id:string, key:string, value:string) {
  if(!editor || editor.presenting)return;
  const node=editor.doc.shapes.find(s=>s.id===id);
  if(!node || !chartOf(node))return;
  const next=structuredClone(node);
  changeChart(next,key,value);
  if(JSON.stringify(next.data)===JSON.stringify(node.data))return refresh();
  const resized=next.size.some((v,i)=>Math.abs(v-node.size[i])>.00001);
  edit(d=>{
    Object.assign(d.shapes.find(s=>s.id===id)!,next);
    if(resized)resetRoutes(d,id);
  });
  if(resized)viewport?.fit();
}
function choose(id: string, part?:number) {
  if (!editor || editor.presenting) return;
  if (tool === 'link' && id) {
    if (!editor.doc.shapes.some((n) => n.id === id)) return;
    const [from] = selected;
    if (from && (from !== id || modeOf(editor.doc))) {
      assignTool('select');
      edit((doc) => {
        selected = new Set([connect(doc, from, id, modeOf(doc)?.links[0]).id]);
      });
      return;
    }
  }
  selected = new Set(id ? [id] : []);
  if (tool==='select' && part!==undefined) return updateChart(id,'pick',String(part));
  refresh();
}
function insert(key: string, point?: Vec) {
  if (!editor || editor.presenting || !catalog.has(key)) return;
  const mode = modeOf(editor.doc);
  if (mode && !mode.kinds.includes(key)) return message('该图形不属于' + mode.title);
  const at = point ?? viewport!.center();
  if (!point && !mode) {
    const size = catalog.get(key)!.size;
    for (const n of [...editor.doc.shapes].sort(
      (a, b) => a.position[0] - a.size[0] / 2 - b.position[0] + b.size[0] / 2,
    )) {
      if (n.position.every((x, i) => Math.abs(x - at[i]) < (n.size[i] + size[i]) / 2 + 0.5))
        at[0] = n.position[0] + (n.size[0] + size[0]) / 2 + 0.6;
    }
  }
  const shape = createShape(key, at);
  if (!point && mode) {
    const shapes = editor.doc.shapes;
    place(shape,shapes,mode.direction === 'column',shapes.at(-1));
  }
  assignTool('select');
  selected = new Set([shape.id]);
  edit((doc) => doc.shapes.push(shape));
  if (!point) viewport!.fit();
}
async function open(doc: Diagram, id: string = uid()) {
  if (!(await safeToLeave())) return;
  ++generation;
  viewport?.dispose();
  selected = new Set();
  docId = id;
  root.innerHTML = workspace();
  editor = new Editor(doc);
  try {
    viewport = new Viewport($('stage'), {
      choose,
      chart:updateChart,
      menu: showMenu,
      select(ids) {
        selected = ids;
        refresh();
      },
      move(ids, delta) {
        selected = ids;
        edit(doc => moveShapes(doc, ids, delta));
      },
      insert,
      zoom: (n) => ($('zoom').textContent = n + '%'),
      rotate: () => ($<HTMLSelectElement>('angle').value = 'free'),
      editContent,
      transform: ({ id, position, size }) => {
        selected = new Set([id]);
        edit((d) => {
          const n = d.shapes.find((n) => n.id === id)!;
          n.position = position;
          n.size = size;
          resetRoutes(d, id);
        });
      },
    });
  } catch {
    await home();
    message('无法启动三维画布，请确认显卡支持 WebGL 2。');
    return;
  }
  assignTool('select');
  refresh();
  persist();
  const angle = modeOf(doc) || doc.shapes.some((n) => n.kind === 'uml') ? 'top' :
    doc.shapes.some(n=>chartOf(n)?.type==='sync')?'iso':
    doc.shapes.some(n=>chartOf(n))?'spatial':'iso';
  $<HTMLSelectElement>('angle').value = angle;
  viewport.fit(angle);
  if (doc.camera) {
    viewport.recall(doc.camera);
    $<HTMLSelectElement>('angle').value = 'free';
  }
}
function dialog(title: string, content: string) {
  modal.setAttribute('aria-label', title);
  modal.innerHTML =
    '<div class="dialog-title">' + title + button('close', '关闭', 'X', '', true) + '</div>' + content;
  modal.querySelector('button')!.onclick = () => modal.close();
  modal.showModal();
}
function editContent(id: string) {
  const node = editor?.doc.shapes.find((n) => n.id === id);
  if (!node || editor?.presenting || modal.open) return;
  const def = catalog.get(node.kind);
  const fields = Object.entries(def?.fields ?? {});
  dialog(
    '编辑 ' + esc(def?.title ?? '图形'),
    `<form class="content-editor"><label>${node.kind==='uml'?'类名':'名称'}
      <input name="title" autocomplete="off" autofocus value="${esc(node.name)}"></label>
      ${shapeFields(node,true)}
      <div class="actions"><button type="button">取消</button><button class="primary" type="submit">保存</button></div></form>`,
  );
  const form = modal.querySelector('form')!;
  form.querySelector('input')!.select();
  form.querySelector('button')!.onclick = () => modal.close();
  form.onsubmit = (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const name = String(data.get('title')).trim();
    const values = fields.map((_, i) => String(data.get('field' + i)));
    modal.close();
    if (name === node.name && fields.every(([k], i) => values[i] === String(node.data[k] ?? ''))) return;
    edit((doc) => {
      const target = doc.shapes.find((n) => n.id === id)!;
      target.name = name;
      fields.forEach(([key], i) => {
        target.data[key] = values[i];
      });
    });
  };
  form.onkeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      form.requestSubmit();
    }
  };
}
function importProject() {
  const controller = new AbortController();
  modal.onclose = () => controller.abort();
  dialog(
    '导入 Git 项目',
    '<form><p>读取当前提交的 Python 或 Java 类，生成一张独立的可编辑图表。</p>' +
      '<label>仓库根目录<div class="path"><input name="path" required placeholder="本地 Git 仓库绝对路径" autocomplete="off">' +
      (desktop ? '<button type="button" id="browse">选择目录</button>' : '') +
      '</div></label>' +
      '<label>源码目录<input name="scope" placeholder="可选，例如 src/main/java"></label>' +
      '<label>语言<select name="language"><option value="auto">自动检测</option><option value="python">Python</option><option value="java">Java</option></select></label>' +
      '<div role="alert"></div><div class="actions"><button type="button" id="sample">使用 TinyDB 样例</button><button class="primary" type="submit">导入图表</button></div></form>',
  );
  const form = modal.querySelector('form')!,
    error = form.querySelector('[role=alert]')!;
  const fail = (e: unknown) => (error.textContent = e instanceof Error ? e.message : String(e));
  if (desktop)
    $('browse').onclick = async () => {
      try {
        const path = await desktop!.chooseRepository();
        if (path) {
          form.reset();
          form.path.value = path;
        }
      } catch (e) {
        fail(e);
      }
    };
  $('sample').onclick = async () => {
    try {
      form.path.value = (await getConfig(controller.signal)).samplePath;
      form.scope.value = 'tinydb';
      form.language.value = 'python';
    } catch (e) {
      fail(e);
    }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    error.textContent = '';
    const options = {
      path: form.path.value.trim(),
      scope: form.scope.value.trim(),
      language: form.language.value,
    };
    const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
    submit.textContent = '正在解析…';
    for (const input of form.querySelectorAll<HTMLInputElement>('input,select,button')) input.disabled = true;
    try {
      const doc = await projectImporter.load(options, controller.signal);
      if (!controller.signal.aborted && modal.open) {
        modal.close();
        await open(doc);
      }
    } catch (e) {
      fail(e);
    } finally {
      submit.textContent = '导入图表';
      for (const input of form.querySelectorAll<HTMLInputElement>('input,select,button'))
        input.disabled = false;
    }
  };
}
function hideMenu() {
  root.querySelector<HTMLElement>('#canvas-menu:popover-open')?.hidePopover();
}
function showMenu(id: string, x: number, y: number) {
  if (!editor || modal.open) return;
  root.querySelectorAll('nav details[open]').forEach(d => d.removeAttribute('open'));
  const menu = $('canvas-menu');
  const views = ['fit', 'iso', 'top', 'front', 'side'];
  if (editor.presenting) {
    menu.innerHTML = contextItems([views, ['exit']]);
  } else if (id) {
    if (tool !== 'select') assignTool('select');
    if (!selected.has(id)) selected = new Set([id]);
    const single = selected.size === 1 && editor.doc.shapes.some(n => n.id === id);
    menu.innerHTML = contextItems([single ? ['edit', 'copy', 'focus'] : ['focus'], ['delete']]);
    refresh();
  } else {
    menu.innerHTML = contextItems([['undo', 'redo'], views, ['mouse']]);
    menu.querySelector<HTMLButtonElement>('[data-action=undo]')!.disabled = !editor.canUndo;
    menu.querySelector<HTMLButtonElement>('[data-action=redo]')!.disabled = !editor.canRedo;
  }
  menu.showPopover();
  menu.style.left = Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) + 'px';
  menu.querySelector<HTMLButtonElement>('button:enabled')?.focus({preventScroll:true});
}
window.addEventListener('blur', hideMenu);
window.addEventListener('resize', hideMenu);
root.addEventListener('wheel', hideMenu, {passive:true});
root.addEventListener('pointerdown', e => {
  if (!(e.target as Element).closest('#canvas-menu')) hideMenu();
}, true);

function present(value: boolean) {
  if (!editor || editor.presenting === value) return;
  editor.presenting = value;
  root.classList.toggle('presenting', value);
  assignTool(value ? 'orbit' : 'select');
  refresh();
}
async function action(id: string) {
  hideMenu();
  root.querySelectorAll('details[open]').forEach((el) => {
    if (el.closest('nav')) el.removeAttribute('open');
  });
  const [command, key] = id.split(':');
  if (editor?.presenting && !['exit', 'fit', 'in', 'out', 'iso', 'top', 'front', 'side','spatial'].includes(command))
    return;
  switch (command) {
    case 'home':
      return home();
    case 'new':
      return open(blank());
    case 'open': {
      const doc = await openFile();
      if (doc) await open(doc);
      return;
    }
    case 'template':
      return open(templates.get(key)!());
    case 'recent': {
      const item = (await drafts.list()).find((d) => d.id === key);
      if (item) return open(parseDiagram(JSON.stringify(item.doc)), key);
      return;
    }
    case 'forget':
      if (confirm('删除这份本机草稿？已保存的图表文件会保留。')) {
        await drafts.forget(key);
        await home();
      }
      return;
    case 'import':
      return importProject();
    case 'project': {
      if (!(await safeToLeave())) return;
      sessionStorage.removeItem('studio:project');
      const source = editor?.doc.data.project;
      if (source) sessionStorage.setItem('studio:project', JSON.stringify(source));
      location.assign('/?workspace=project');
      return;
    }
    case 'mouse':
      dialog('鼠标设置', mouseForm());
      return bindMouseForm(modal, () => refresh());
    case 'help':
      return dialog(
        '操作指南',
        `<section class="guide"><p>在左侧选择绘图模式。固定图种可通过“UML 代码”双向编辑，应用后按 Ctrl + Z 可整体撤销。</p><p>从图形库拖入图形，或点击添加。双击图形编辑内容，Ctrl + Enter 保存。</p><p>选中 UML 类框，拖动四角等比缩放，拖边中点调整宽度或纵深，按 Esc 取消。</p><p>用“连线”依次点击起点和终点，在右侧修改关系。按 Esc 取消当前工具。</p><p>${shortcut('primary')}拖动空白处框选，按 Ctrl 单击增减选择。拖动选中图形可整体移动，拖动上下箭头或按 Shift 拖动可调整高度。完全俯视时只能在平面内移动。按 Esc 取消拖动。</p><p>${shortcut('pan')}拖动平移，${shortcut('orbit')}拖动旋转${mouse.alternate ? '，也可用' + shortcut('alternate') + '旋转' : ''}，滚轮缩放。按 F 聚焦选区，未选择时适应窗口。</p><p>${shortcut('menu')}单击打开快捷菜单。通过“工具 → 鼠标设置”更改按键。</p><p>Ctrl + S 保存文件，Ctrl + Z 撤销，Ctrl + Y 重做。按 F5 进入只读展示，Esc 返回编辑。</p><p>通过“工具”进入项目分析，查看提交历史和演化城市。</p></section>`,
      );
  }
  if (!editor || !viewport) return;
  const current = editor,
    doc = current.doc;
  switch (command) {
    case 'chart': {
      const id=root.querySelector<HTMLElement>('[data-chart-id]')?.dataset.chartId;
      if(id)updateChart(id,key,'');
      break;
    }
    case 'wrap':
      edit(d=>{selected=new Set([wrapSpace(d,selected).id]);});
      viewport.fit();
      break;
    case 'unwrap':
      edit(d=>{
        const n=d.shapes.find(n=>selected.has(n.id));
        if(n)unwrapSpace(d,n);
      });
      break;
    case 'fold':
      edit(d=>{
        const n=d.shapes.find(n=>selected.has(n.id));
        if(n?.kind==='space')n.data.folded=!n.data.folded;
      });
      viewport.fit();
      break;
    case 'uml-code':
      if (!modeOf(doc)) return;
      dialog('UML 代码', umlPanel(doc));
      bindUmlPanel(modal,doc,({doc: next,added}) => {
        assignTool('select');
        selected = new Set();
        edit(d => Object.assign(d,next));
        if (added.size) viewport!.fit();
      });
      break;
    case 'save':
    case 'png':
      if (await saveFile(doc, command === 'png' ? viewport.png() : undefined))
        message(command === 'png' ? '已导出 PNG' : '图表已保存');
      break;
    case 'present':
      present(true);
      break;
    case 'exit':
      if (current.presenting) present(false);
      else {
        selected = new Set();
        assignTool('select');
        refresh();
      }
      break;
    case 'undo':
    case 'redo':
      current.step(command === 'undo' ? -1 : 1);
      refresh();
      persist();
      break;
    case 'select':
    case 'orbit':
    case 'pan':
    case 'link':
      if (command === 'link') selected = new Set();
      assignTool(command);
      refresh();
      break;
    case 'pick':
      choose(id.slice(5));
      break;
    case 'add':
      insert(key);
      break;
    case 'edit':
      if (selected.size === 1) editContent([...selected][0]);
      break;
    case 'focus':
      viewport.fit('focus');
      break;
    case 'delete':
      if (selected.size) edit((d) => remove(d, selected));
      break;
    case 'copy': {
      if (selected.size !== 1) break;
      const node = doc.shapes.find(n => selected.has(n.id));
      if (node)
        edit((d) => {
          if(node.kind==='space'){
            selected=new Set([duplicateSpace(d,node)]);
            return;
          }
          const copy = structuredClone(node);
          copy.id = uid();
          selected = new Set([copy.id]);
          delete copy.data.umlAlias;
          if (modeOf(d)) place(copy,d.shapes,modeOf(d)!.direction === 'column',node);
          else copy.position[0] += copy.size[0] + 0.6;
          copy.name += ' 副本';
          d.shapes.push(copy);
        });
      viewport.fit();
      break;
    }
    case 'color':
      edit((d) => {
        [...d.shapes, ...d.links].find((o) => selected.has(o.id))!.color = key;
      });
      break;
    case 'background':
      edit((d) => {
        d.view.background = key;
      });
      break;
    case 'in':
    case 'out':
      viewport.zoom(command === 'in' ? 1.25 : 0.8);
      break;
    case 'fit':
      viewport.fit();
      break;
    case 'remember': {
      const camera = viewport.pose();
      edit((d) => {
        d.camera = camera;
      });
      message('已保存为图表打开时的视角');
      break;
    }
    case 'recall':
      if (doc.camera) {
        viewport.recall(doc.camera);
        $<HTMLSelectElement>('angle').value = 'free';
      }
      break;
    case 'top':
    case 'front':
    case 'side':
    case 'spatial':
    case 'iso':
      $<HTMLSelectElement>('angle').value = command;
      viewport.fit(command);
      break;
  }
}
function run(id: string) {
  action(id).catch(message);
}
root.addEventListener('click', (e) => {
  const el = e.target as Element;
  root.querySelectorAll('nav details[open]').forEach((d) => {
    if (!d.contains(el)) d.removeAttribute('open');
  });
  const command = el.closest<HTMLElement>('[data-action]')?.dataset.action;
  if (command) run(command);
});
root.addEventListener('dragstart', (e) => {
  const id = (e.target as Element).closest<HTMLElement>('[draggable=true]')?.dataset.action;
  if (id?.startsWith('add:')) e.dataTransfer?.setData('application/x-dimscope', id.slice(4));
});
let previewFrame=0;
root.addEventListener('input', (e) => {
  const input=e.target as HTMLInputElement;
  if(input.type==='range' && input.dataset.chart) {
    const output=input.parentElement?.querySelector('output');
    if(output)output.textContent=Number(input.value)<0?'关闭':input.value;
    // Render the current cut without adding a history entry for every pointer move.
    cancelAnimationFrame(previewFrame);
    previewFrame=requestAnimationFrame(()=>{
      if(!input.isConnected || !editor || editor.presenting) return;
      const id=input.closest<HTMLElement>('[data-chart-id]')!.dataset.chartId;
      const doc=structuredClone(editor.doc);
      const node=doc.shapes.find(n=>n.id===id);
      if(!node)return;
      changeChart(node,input.dataset.chart!,input.value);
      viewport?.draw(visibleSpaces(doc),selected);
    });
  }
});
root.addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement;
  const { value } = input;
  if(input.dataset.chart && editor && !editor.presenting){
    cancelAnimationFrame(previewFrame);
    const id=input.closest<HTMLElement>('[data-chart-id]')!.dataset.chartId!;
    try{
      if(input.type==='number' && (!value || !input.validity.valid))throw Error('请填写 '+input.min+' 至 '+input.max+' 的有效数值。');
      updateChart(id,input.dataset.chart,input.type==='checkbox'?String(Number(input.checked)):value);
    }catch(error){message(error);refresh();}
    return;
  }
  if (input.id === 'diagram-mode' && editor && viewport) {
    const mode = value === 'free' ? undefined : value;
    try {
      checkMode({...editor.doc, mode});
      assignTool('select');
      edit(d => { d.mode = mode; });
      if (mode && !editor.doc.shapes.length) run('top');
    } catch (error) {
      input.value = editor.doc.mode ?? 'free';
      message(error);
    }
    return;
  }
  if (input.id === 'angle') {
    run(value);
    return;
  }
  if (input.id === 'title') {
    edit((d) => {
      d.title = value.trim() || '未命名图表';
    });
    return;
  }
  if (!input.dataset.field) return;
  if (input.dataset.field === 'kind' && editor && modeOf(editor.doc) && !modeOf(editor.doc)!.links.includes(value))
    return refresh();
  const [key, index] = input.dataset.field.split(':');
  if(key==='spaceId' && editor){
    const id=[...selected][0];
    if(value && descendants(editor.doc,selected).has(value)){
      message('空间不能包含自身或上级空间。');
      return refresh();
    }
    edit(d=>{
      const n=d.shapes.find(n=>n.id===id)!;
      if(value)n.spaceId=value;else delete n.spaceId;
    });
    return;
  }
  edit((doc) => {
    const obj = [...doc.shapes, ...doc.links].find((o) => selected.has(o.id));
    if (!obj) {
      if (key === 'grid' || key === 'labels' || key === 'snap') doc.view[key] = input.checked;
      if (key === 'background') doc.view.background = value;
    } else if (key === 'name' || key === 'color' || key === 'kind') obj[key] = value;
    else if (key === 'data') obj.data[index] = value;
    else if ((key === 'size' || key === 'position') && 'position' in obj) {
      const v = Number(value);
      if (value && Number.isFinite(v) && Math.abs(v) <= 100000 && (key !== 'size' || v > 0)) {
        if(key==='position'){
          const delta:Vec=[0,0,0];
          delta[Number(index)]=v-obj.position[Number(index)];
          moveShapes(doc,new Set([obj.id]),delta);
        }else{
          obj.size[Number(index)] = v;
          resetRoutes(doc, obj.id);
        }
      } else {
        input.value = String(obj[key][Number(index)]);
        message('请填写有效数值，尺寸必须为正数。');
      }
    }
  }, key!=='position' || !editor?.doc.shapes.some(n=>n.spaceId && selected.has(n.id)));
});
window.addEventListener('keydown', (e) => {
  if (modal.open || e.altKey) return;
  const menu = root.querySelector<HTMLElement>('#canvas-menu:popover-open');
  if (menu) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('button:enabled'));
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(index + items.length + (e.key === 'ArrowDown' ? 1 : -1)) % items.length].focus();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      hideMenu();
      return;
    }
  }
  if (e.key === 'Escape' && viewport?.cancelGesture()) {
    e.preventDefault();
    return;
  }
  if (e.key === 'Escape' && root.querySelector('nav details[open]')) {
    root.querySelector('nav details[open]')!.removeAttribute('open');
    return;
  }
  const typing = e.target instanceof HTMLElement && e.target.matches('input,select,textarea');
  const key = e.key.toLowerCase();
  if (typing && !editor?.presenting && key !== 'f5' && !(e.ctrlKey && key === 's')) return;
  const map: Record<string, string> =
    e.ctrlKey || e.metaKey
      ? { s: 'save', o: 'open', n: 'new', z: e.shiftKey ? 'redo' : 'undo', y: 'redo', d: 'copy' }
      : { delete: 'delete', escape: 'exit', f: selected.size && !editor?.presenting ? 'focus' : 'fit', f5: 'present', c: 'link', v: 'select', '?': 'help' };
  if (map[key]) {
    e.preventDefault();
    if (typing) (e.target as HTMLElement).blur();
    run(map[key]);
  }
});
void home();
