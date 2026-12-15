import { icon, logo } from './icons';
import type { Icon } from './icons';
import { blank } from './diagram';
import type { Diagram, Link, Shape } from './diagram';
import { catalog, createShape, linkTypes, palette } from './catalog';
import { templates } from './templates';
import { previews } from './scene';
import art from './blueprint.svg';

export const esc = (s: unknown) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
export function cmd(id: string, name: string, glyph: Icon, cls = '', hide = false) {
  return (
    '<button type="button" class="' +
    cls +
    '" data-action="' +
    esc(id) +
    '" title="' +
    esc(name) +
    '" aria-label="' +
    esc(name) +
    '">' +
    icon(glyph) +
    (hide ? '' : esc(name)) +
    '</button>'
  );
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
    ['fit', '适应窗口', 'Scan', 'F'],
    ['iso', '等轴测', 'Box'],
    ['top', '俯视', 'SquareDashed'],
    ['front', '正视', 'PanelLeft'],
    ['side', '侧视', 'PanelRight'],
    ['remember', '保存当前视角', 'Eye'],
    ['recall', '恢复已存视角', 'RotateCcw'],
    ['present', '展示模式', 'Presentation', 'F5'],
  ],
  工具: [
    ['import', '导入 Git 项目…', 'GitBranch'],
    ['project', '项目分析与演化城市', 'History'],
  ],
  帮助: [['help', '操作指南', 'CircleHelp', '?']],
};
export function header(editing: boolean) {
  return (
    '<header><button data-action="home" title="图表首页" class="brand">' +
    logo +
    'DimScope</button><nav>' +
    Object.entries(menus)
      .map(
        ([key, items]) =>
          '<details><summary>' +
          key +
          '</summary><div class="dropdown">' +
          items
            .map(
              ([id, title, glyph, shortcut]) =>
                '<button data-action="' +
                id +
                '" ' +
                (!editing && !['new', 'open', 'import', 'project', 'help'].includes(id) ? 'disabled' : '') +
                '>' +
                icon(glyph) +
                title +
                '<kbd>' +
                (shortcut ?? '') +
                '</kbd></button>',
            )
            .join('') +
          '</div></details>',
      )
      .join('') +
    '</nav><div class="spacer"></div>' +
    (editing
      ? '<span id="sync"></span>' + cmd('present', '展示', 'Play', 'primary')
      : cmd('help', '操作指南', 'CircleHelp', 'quiet')) +
    '</header>'
  );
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
  return (
    header(false) +
    '<main class="welcome"><section class="intro"><div><h1>欢迎使用 DimScope</h1>' +
    '<p>创建、编辑与展示三维图表</p><div class="actions">' +
    cmd('new', '新建图表', 'Plus', 'primary') +
    cmd('open', '打开文件', 'FolderOpen') +
    cmd('import', '导入项目', 'Import') +
    '</div></div><img src="' +
    art +
    '" alt=""></section>' +
    '<section><h2>从模板开始</h2><div class="templates">' +
    '<button data-action="new"><div class="paper">' +
    icon('Plus', 35) +
    '</div><strong>空白图表</strong></button>' +
    Array.from(
      templates,
      ([k, build]) =>
        '<button data-action="template:' +
        k +
        '"><div>' +
        preview('template:' + k, k) +
        '</div><strong>' +
        esc(build().title) +
        '</strong></button>',
    ).join('') +
    '</div></section><section class="recent"><h2>最近编辑</h2><div id="recent"></div></section></main>'
  );
}

export function workspace() {
  const library = Array.from(new Set(Array.from(catalog.values(), (v) => v.category)))
    .map(
      (category) =>
        '<details open><summary>' +
        icon('ChevronDown', 14) +
        category +
        '</summary><div class="library">' +
        Array.from(catalog)
          .filter(([, v]) => v.category === category)
          .map(
            ([key, t]) =>
              '<button draggable="true" data-action="add:' +
              esc(key) +
              '" title="点击添加或拖入画布">' +
              preview(key, t.title) +
              '<span>' +
              esc(t.title) +
              '</span></button>',
          )
          .join('') +
        '</div></details>',
    )
    .join('');
  const small = (id: string, label: string, i: Icon) => cmd(id, label, i, '', true);
  return (
    header(true) +
    '<div class="tools">' +
    small('new', '新建图表', 'FilePlus2') +
    small('open', '打开文件', 'FolderOpen') +
    small('save', '保存图表', 'Save') +
    '<i></i>' +
    small('undo', '撤销', 'Undo2') +
    small('redo', '重做', 'Redo2') +
    '<i></i>' +
    cmd('select', '选择', 'MousePointer2') +
    cmd('link', '连线', 'Link2') +
    cmd('orbit', '旋转', 'Orbit') +
    cmd('pan', '平移', 'Hand') +
    '<i></i>' +
    small('copy', '创建副本', 'Copy') +
    small('delete', '删除', 'Trash2') +
    '<div class="spacer"></div>' +
    cmd('import', '导入项目', 'Import') +
    small('png', '导出 PNG', 'Image') +
    '</div>' +
    '<div class="workspace"><aside class="left"><h3>' +
    icon('Blocks') +
    '图形库</h3>' +
    library +
    '<h3>' +
    icon('Layers') +
    '对象列表</h3><div id="objects"></div></aside>' +
    '<main id="stage"><div class="docname">' +
    icon('File') +
    '<input maxlength="120" aria-label="图表名称" id="title"></div>' +
    '<div class="viewbar"><select id="angle" aria-label="视角"><option value="iso">等轴测</option><option value="top">俯视</option><option value="front">正视</option><option value="side">侧视</option><option value="free" disabled>自由视角</option></select>' +
    '<i></i>' +
    small('out', '缩小', 'Minus') +
    '<span id="zoom">100%</span>' +
    small('in', '放大', 'Plus') +
    '<i></i>' +
    small('fit', '适应窗口', 'Scan') +
    '</div>' +
    '<div class="exit">' +
    cmd('exit', '退出展示', 'ArrowLeft') +
    '</div></main>' +
    '<aside class="right" id="inspector"></aside></div><footer><span id="stats"></span><span id="hint"></span>' +
    cmd('help', '操作指南', 'CircleHelp', '', true) +
    '</footer>'
  );
}

function swatches(color: string, field: string) {
  return (
    '<div class="colors">' +
    palette
      .map(
        (c) =>
          '<button data-action="color:' +
          c +
          '" title="' +
          c +
          '" style="background:' +
          c +
          '">' +
          (c === color ? icon('Check', 14) : '') +
          '</button>',
      )
      .join('') +
    '<input type="color" data-field="' +
    field +
    '" aria-label="自定义颜色" value="' +
    color +
    '"></div>'
  );
}
export function inspector(doc: Diagram, obj?: Shape | Link) {
  if (!obj)
    return (
      '<h3>' +
      icon('SlidersHorizontal') +
      '画布属性</h3><section><h4>背景颜色</h4>' +
      '<div class="backgrounds">' +
      ['#f5f8fc', '#ffffff', '#e3ecf5', '#282f40', '#101929']
        .map(
          (c) =>
            '<button data-action="background:' +
            c +
            '" style="background:' +
            c +
            '" title="' +
            c +
            '" aria-pressed="' +
            (c === doc.view.background) +
            '"></button>',
        )
        .join('') +
      '<input aria-label="自定义背景" type="color" data-field="background" value="' +
      doc.view.background +
      '"></div></section>' +
      '<section><h4>辅助设置</h4>' +
      (
        [
          ['grid', '显示网格'],
          ['snap', '网格吸附'],
          ['labels', '显示标签'],
        ] as const
      )
        .map(
          ([k, title]) =>
            '<label class="toggle">' +
            title +
            '<input type="checkbox" data-field="' +
            k +
            '" ' +
            (doc.view[k] ? 'checked' : '') +
            '></label>',
        )
        .join('') +
      '</section>' +
      '<section class="tips"><h4>画布操作</h4><p>旋转视角 <kbd>左键拖动</kbd></p><p>平移视角 <kbd>右键拖动</kbd></p><p>调整高度 <kbd>Shift + 拖动</kbd></p><p>适应窗口 <kbd>F</kbd></p></section>' +
      (doc.data.project ? '<section>' + cmd('project', '项目分析与演化城市', 'GitBranch') + '</section>' : '')
    );
  const common =
    '<section><label>名称<input data-field="name" value="' +
    esc(obj.name) +
    '"></label><h4>颜色</h4>' +
    swatches(obj.color, 'color') +
    '</section>';
  if ('from' in obj) {
    const name = (id: string) => esc(doc.shapes.find((s) => s.id === id)?.name);
    return (
      '<h3>' +
      icon('Link2') +
      '连接属性</h3>' +
      common +
      '<section><p>' +
      name(obj.from) +
      ' → ' +
      name(obj.to) +
      '</p><label>关系类型<select data-field="kind">' +
      Array.from(
        linkTypes,
        ([k, t]) =>
          '<option value="' + k + '" ' + (obj.kind === k ? 'selected' : '') + '>' + t.title + '</option>',
      ).join('') +
      '</select></label></section>'
    );
  }
  const def = catalog.get(obj.kind);
  function coords(key: 'position' | 'size', labels: string[], values: number[]) {
    return (
      '<div class="coords">' +
      labels
        .map(
          (label, i) =>
            '<label>' +
            label +
            '<input type="number" step="0.1" data-field="' +
            key +
            ':' +
            i +
            '" value="' +
            Number(values[i].toFixed(3)) +
            '"></label>',
        )
        .join('') +
      '</div>'
    );
  }
  return (
    '<h3>' +
    icon('Settings2') +
    esc(def?.title ?? obj.kind) +
    '属性</h3>' +
    common +
    '<section><h4>位置</h4>' +
    coords('position', ['X', 'Y', 'Z'], obj.position) +
    '<h4>尺寸</h4>' +
    coords('size', ['宽', '高', '深'], obj.size) +
    '</section>' +
    Object.entries(def?.fields ?? {})
      .map(
        ([k, label]) =>
          '<label class="extra">' +
          esc(label) +
          '<textarea rows="' +
          (k === 'attributes' || k === 'methods' ? 4 : 1) +
          '" data-field="data:' +
          esc(k) +
          '">' +
          esc(obj.data[k]) +
          '</textarea></label>',
      )
      .join('')
  );
}
