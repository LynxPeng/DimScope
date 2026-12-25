import { escapeHTML as esc } from '../shared/dom';
import { icon, logo } from './icons';
import type { Icon } from './icons';
import { blank } from './diagram';
import type { Diagram, Link, Shape } from './diagram';
import { catalog, createShape, linkTypes, palette } from './catalog';
import { templates, spatialTemplates } from './templates';
import { chartOf } from './spatial/model';
import { chartPanel } from './spatial/panel';
import { previews } from './scene';
import { modeOf, modes } from './uml/schema';
import { shortcut } from './mouse';
import art from './blueprint.svg';

export function button(id: string, title: string, glyph: Icon, cls = '', iconOnly = false) {
  const label = esc(title);
  return `<button type="button" class="${cls}" data-action="${esc(id)}" title="${label}" aria-label="${label}">${icon(glyph)}${iconOnly ? '' : label}</button>`;
}

type Entry = [string, string, Icon, string?];
const menus: Record<string, Entry[]> = {
  文件: [
    ['new', '新建图表', 'FilePlus2', 'Ctrl+N'],
    ['open', '打开文件…', 'FolderOpen', 'Ctrl+O'],
    ['import', '导入项目…', 'Import'],
    ['save', '保存图表…', 'Save', 'Ctrl+S'],
    ['png', '导出 PNG…', 'Image'],
    ['home', '返回首页', 'Home'],
  ],
  编辑: [
    ['undo', '撤销', 'Undo2', 'Ctrl+Z'],
    ['redo', '重做', 'Redo2', 'Ctrl+Y'],
    ['copy', '创建副本', 'Copy', 'Ctrl+D'],
    ['delete', '删除', 'Trash2', 'Del'],
  ],
  插入: [
    ...Array.from(catalog, ([key, v]): Entry => ['add:' + key, v.title, 'Box']),
    ['link', '连接图形', 'Link2', 'C'],
  ],
  视图: [
    ['focus', '聚焦选区', 'Scan', 'F'],
    ['fit', '适应窗口', 'Scan'],
    ['iso', '等轴测', 'Box'],
    ['top', '俯视', 'SquareDashed'],
    ['front', '正视', 'PanelLeft'],
    ['side', '侧视', 'PanelRight'],
    ['remember', '保存当前视角', 'Eye'],
    ['recall', '恢复已存视角', 'RotateCcw'],
    ['present', '展示模式', 'Presentation', 'F5'],
  ],
  工具: [
    ['mouse', '鼠标设置…', 'MousePointer2'],
    ['import', '导入 Git 项目…', 'GitBranch'],
    ['project', '项目分析与演化城市', 'History'],
  ],
  帮助: [['help', '操作指南', 'CircleHelp', '?']],
};
const commands = new Map<string, Entry>(Object.values(menus).flat().map(entry => [entry[0], entry]));
commands.set('edit', ['edit', '编辑内容…', 'Settings2']);
commands.set('exit', ['exit', '退出展示', 'ArrowLeft', 'Esc']);

export function contextItems(groups: string[][]) {
  return groups.map(group => group.map(key => {
    const [id, label, glyph, hint] = commands.get(key)!;
    return `<button role="menuitem" data-action="${id}">${icon(glyph)}${label}<kbd>${hint ?? ''}</kbd></button>`;
  }).join('')).join('<hr>');
}

function header(editing: boolean) {
  const available = ['new', 'open', 'import', 'project', 'help', 'mouse'];
  const menu = Object.entries(menus).map(([title, items]) => {
    const buttons = items.map(([id, label, glyph, shortcut]) => {
      const disabled = editing || available.includes(id) ? '' : 'disabled';
      return `<button data-action="${esc(id)}" ${disabled}>${icon(glyph)}${esc(label)}<kbd>${shortcut ?? ''}</kbd></button>`;
    });
    return `<details><summary>${title}</summary><div class="dropdown">${buttons.join('')}</div></details>`;
  });
  const action = editing
    ? '<span id="sync"></span>' + button('present', '展示', 'Play', 'primary')
    : button('help', '操作指南', 'CircleHelp', 'quiet');
  return `<header><button data-action="home" title="图表首页" class="brand">${logo}DimScope</button>
    <nav>${menu.join('')}</nav><div class="spacer"></div>${action}</header>`;
}

let thumbs: Map<string, string> | undefined;
function preview(key: string, title: string) {
  if (!thumbs) {
    const items = new Map(Array.from(templates, ([k, build]) => ['template:' + k, build()]));
    for (const k of catalog.keys()) {
      const d = blank();
      d.shapes.push(createShape(k, [0, 0, 0]));
      items.set(k, d);
    }
    try {
      thumbs = previews(items);
    } catch {
      thumbs = new Map();
    }
  }
  const image = thumbs.get(key);
  return image ? '<img alt="" draggable="false" src="' + image + '">' : esc(title);
}
export function welcome() {
  const cards = (spatial:boolean) => Array.from(templates, ([key, build]) => {
    if (spatialTemplates.has(key)!==spatial) return '';
    const id = 'template:' + key;
    return `<button data-action="${esc(id)}"><div>${preview(id, key)}</div><strong>${esc(build().title)}</strong></button>`;
  });
  return `${header(false)}<main class="welcome">
    <section class="intro"><div><h1>欢迎使用 DimScope</h1><p>创建、编辑与展示三维图表</p>
      <div class="actions">${button('new','新建图表','Plus','primary')}${button('open','打开文件','FolderOpen')}${button('import','导入项目','Import')}</div>
    </div><img src="${art}" alt=""></section>
    <section><h2>从模板开始</h2><div class="templates">
      <button data-action="new"><div class="paper">${icon('Plus',35)}</div><strong>空白图表</strong></button>
      ${cards(false).join('')}
    </div></section>
    <section><h2>多维计算与调度</h2><div class="templates spatial-templates">
      ${cards(true).join('')}
    </div></section>
    <section class="recent"><h2>最近编辑</h2><div id="recent"></div></section>
  </main>`;
}

export function library(doc: Diagram) {
  const mode = modeOf(doc);
  const groups = new Map<string, string[]>();
  for (const [key, {category, title}] of catalog) {
    if (mode && !mode.kinds.includes(key)) continue;
    const group = mode?.title ?? category;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(`<button draggable="true" data-action="add:${esc(key)}" title="点击添加或拖入画布">
      ${preview(key,title)}<span>${esc(title)}</span></button>`);
  }
  return Array.from(groups, ([category, buttons]) => `<details ${category==='UML 图元'?'':'open'}>
    <summary>${icon('ChevronDown',14)}${esc(category)}</summary>
    <div class="library">${buttons.join('')}</div></details>`).join('');
}

function modePicker() {
  const groups = [...new Set([...modes.values()].map(m => m.group))];
  const options = groups.map(group => `<optgroup label="${group}">${[...modes].filter(([,m]) => m.group===group)
    .map(([key,m]) => `<option value="${key}">${m.title}</option>`).join('')}</optgroup>`);
  return `<div class="mode-picker"><label>绘图模式<select id="diagram-mode" aria-label="绘图模式">
    <option value="free">自由模式</option>${options.join('')}</select></label>
    ${button('uml-code','UML 代码','CodeXml')}</div>`;
}
export function workspace() {
  const small = (id: string, label: string, glyph: Icon) => button(id, label, glyph, '', true);
  return `${header(true)}
    <div id="canvas-menu" class="dropdown" role="menu" aria-label="画布快捷菜单" popover="manual"></div>
    <div class="tools">
      ${small('new','新建图表','FilePlus2')}${small('open','打开文件','FolderOpen')}${small('save','保存图表','Save')}<i></i>
      ${small('undo','撤销','Undo2')}${small('redo','重做','Redo2')}<i></i>
      ${button('select','选择','MousePointer2')}${button('link','连线','Link2')}${button('orbit','旋转','Orbit')}${button('pan','平移','Hand')}<i></i>
      ${small('copy','创建副本','Copy')}${small('delete','删除','Trash2')}<div class="spacer"></div>
      ${button('import','导入项目','Import')}${small('png','导出 PNG','Image')}
    </div>
    <div class="workspace">
      <aside class="left">${modePicker()}<h3>${icon('Blocks')}图形库</h3><div id="palette"></div><h3>${icon('Layers')}对象列表</h3><div id="objects"></div></aside>
      <main id="stage">
        <div class="docname">${icon('File')}<input maxlength="120" aria-label="图表名称" id="title"></div>
        <div class="viewbar"><select id="angle" aria-label="视角">
          <option value="iso">等轴测</option><option value="top">俯视</option><option value="front">正视</option>
          <option value="side">侧视</option><option value="spatial">分层斜视</option><option value="free" disabled>自由视角</option>
        </select><i></i>${small('out','缩小','Minus')}<span id="zoom">100%</span>${small('in','放大','Plus')}<i></i>${small('fit','适应窗口','Scan')}</div>
        <div class="exit">${button('exit','退出展示','ArrowLeft')}</div>
      </main>
      <aside class="right" id="inspector"></aside>
    </div>
    <footer><span id="stats"></span><span id="hint"></span>${small('help','操作指南','CircleHelp')}</footer>`;
}

function swatches(value: string, field: 'background'|'color') {
  const canvas = field === 'background';
  const colors = canvas ? ['#f5f8fc','#ffffff','#e3ecf5','#282f40','#101929'] : palette;
  const buttons = colors.map(c => `<button data-action="${field}:${c}" title="${c}" style="background:${c}"
    aria-pressed="${c === value}">${!canvas && c === value ? icon('Check',14) : ''}</button>`);
  return `<div class="${canvas ? 'backgrounds' : 'colors'}">${buttons.join('')}
    <input type="color" data-field="${field}" aria-label="自定义${canvas ? '背景' : '颜色'}" value="${esc(value)}"></div>`;
}

function canvasInspector(doc: Diagram) {
  const flags = [['grid','显示网格'],['snap','网格吸附'],['labels','显示标签']] as const;
  const toggles = flags.map(([key, title]) => `<label class="toggle">${title}
    <input type="checkbox" data-field="${key}" ${doc.view[key] ? 'checked' : ''}></label>`);
  return `<h3>${icon('SlidersHorizontal')}画布属性</h3>
    <section><h4>背景颜色</h4>${swatches(doc.view.background,'background')}</section>
    <section><h4>辅助设置</h4>${toggles.join('')}</section>
    <section class="tips"><h4>画布操作</h4>
      <p>框选图形 <kbd>${shortcut('primary')}拖动</kbd></p><p>快捷菜单 <kbd>${shortcut('menu')}单击</kbd></p>
      <p>旋转视角 <kbd>${shortcut('orbit')}拖动</kbd></p><p>平移视角 <kbd>${shortcut('pan')}拖动</kbd></p>
      <p>调整高度 <kbd>拖动箭头</kbd></p><p>聚焦选区 / 全图 <kbd>F</kbd></p>
    </section>
    ${doc.data.project ? '<section>'+button('project','项目分析与演化城市','GitBranch')+'</section>' : ''}`;
}

export function shapeFields(shape: Shape, modal = false) {
  const fields = catalog.get(shape.kind)?.fields ?? {};
  return Object.entries(fields).map(([key, label], i) => {
    const rows = key === 'attributes' || key === 'methods' ? 4 : 1;
    const field = modal ? `name="field${i}"` : `data-field="data:${esc(key)}"`;
    return `<label${modal ? '' : ' class="extra"'}>${esc(label)}<textarea rows="${rows}" ${field}>${esc(shape.data[key])}</textarea></label>`;
  }).join('');
}

function coordinates(shape: Shape, key: 'position'|'size', labels: string[]) {
  const inputs = labels.map((label, i) => `<label>${label}<input type="number" step="0.1"
    data-field="${key}:${i}" value="${Number(shape[key][i].toFixed(3))}"></label>`);
  return `<div class="coords">${inputs.join('')}</div>`;
}

export function inspector(doc: Diagram, obj?: Shape | Link, count = 0) {
  const wrap = modeOf(doc) ? '' : '<section>'+button('wrap','创建空间容器','Layers')+'</section>';
  if (count > 1) return `<h3>${icon('Layers')}已选中 ${count} 个图形</h3>
    ${wrap}
    <section class="tips"><h4>多选操作</h4>
      <p>整体移动 <kbd>拖动选中图形</kbd></p><p>调整高度 <kbd>拖动箭头</kbd></p>
      <p>删除选中图形 <kbd>Delete</kbd></p><p>取消选择 <kbd>Esc</kbd></p>
    </section>`;
  if (!obj) {
    const n=doc.shapes.length===1 ? doc.shapes[0] : undefined;
    return (n && chartOf(n) ? '<h3>'+icon('Layers')+esc(catalog.get(n.kind)?.title)+'</h3>'+chartPanel(n) : '')+canvasInspector(doc);
  }
  const common = `<section><label>名称<input data-field="name" value="${esc(obj.name)}"></label>
    <h4>颜色</h4>${swatches(obj.color,'color')}</section>`;
  if ('from' in obj) {
    const name = (id: string) => esc(doc.shapes.find(s=>s.id===id)?.name);
    const options = Array.from([...linkTypes].filter(([key]) => !modeOf(doc) || modeOf(doc)!.links.includes(key)), ([key, type]) =>
      `<option value="${esc(key)}" ${obj.kind===key?'selected':''}>${esc(type.title)}</option>`);
    return `<h3>${icon('Link2')}连接属性</h3>${common}
      <section><p>${name(obj.from)} → ${name(obj.to)}</p>
      <label>关系类型<select data-field="kind">${options.join('')}</select></label>
      ${['class','object'].includes(doc.mode ?? '') ? ['source','target'].map((side,i) =>
        `<label>${i?'终点':'起点'}多重性<input data-field="data:${side}Multiplicity" value="${esc(obj.data[side+'Multiplicity'] ?? '')}"></label>`).join('') : ''}</section>`;
  }
  const parent=doc.shapes.find(n=>n.id===obj.spaceId);
  const spaces=doc.shapes.filter(n=>n.kind==='space' && n!==obj);
  const spaceInfo = spaces.length ? `<section><label>所属空间<select data-field="spaceId"><option value="">顶层画布</option>
    ${spaces.map(s=>`<option value="${esc(s.id)}" ${s===parent?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>
    ${parent ? '<p class="sp-note">局部坐标　'+obj.position.map((v,i)=>Number((v-parent.position[i]).toFixed(2))).join(' / ')+'</p>':''}</section>` : '';
  const inside=doc.shapes.filter(s=>s.spaceId===obj.id);
  const spaceActions = obj.kind==='space' ? `<section><h4>直属成员 · ${inside.length}</h4>
    ${obj.data.folded?'':inside.map(s=>button('pick:'+s.id,s.name,'Box')).join('')}
    ${button('fold',obj.data.folded?'展开空间':'折叠空间','Layers')}
    ${button('unwrap','解散并保留成员','Layers')}</section>` : '';
  return `<h3>${icon('Settings2')}${esc(catalog.get(obj.kind)?.title ?? obj.kind)}属性</h3>
    ${chartOf(obj)?chartPanel(obj):''}${spaceActions}${common}${spaceInfo}
    <section><h4>位置</h4>${coordinates(obj,'position',['X','Y','Z'])}
      <h4>尺寸</h4>${coordinates(obj,'size',['宽','高','深'])}</section>${shapeFields(obj)}${wrap}`;
}
