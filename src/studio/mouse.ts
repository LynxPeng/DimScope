const buttons = ['left', 'middle', 'right'] as const;
type Button = typeof buttons[number];
type Stroke = Button | `${'Shift' | 'Alt' | 'Ctrl'}+${Button}`;
type Mapping = { primary: Button; menu: Button; pan: Stroke; orbit: Stroke; alternate: Stroke | '' };
const defaults: Mapping = {
  primary: 'left', menu: 'right', pan: 'middle', orbit: 'right', alternate: 'Shift+middle',
};
const presets: Record<string, Mapping> = {
  'DimScope': defaults,
  'AutoCAD': { ...defaults, orbit: 'Shift+middle', alternate: '' },
  '3ds Max': { ...defaults, orbit: 'Alt+middle', alternate: '' },
  'SketchUp': { ...defaults, orbit: 'middle', pan: 'Shift+middle', alternate: '' },
  '旧版 DimScope': { ...defaults, orbit: 'middle', pan: 'right', alternate: '' },
};
const labels = { left: '左键', middle: '中键', right: '右键' };
const fields = { primary: '选择与编辑', menu: '快捷菜单', pan: '平移视角', orbit: '旋转视角', alternate: '备用旋转' };
const keys = Object.keys(fields) as (keyof Mapping)[];
const strokes = buttons.flatMap(b => [b, 'Shift+' + b, 'Alt+' + b, 'Ctrl+' + b]);
const storageKey = 'dimscope:mouse:v1';

function validate(m: Mapping) {
  if (!buttons.includes(m.primary) || !buttons.includes(m.menu)) return '请选择有效的鼠标按键。';
  if (m.primary === m.menu) return '选择与快捷菜单不能使用同一个按键。';
  const drag = [m.pan, m.orbit];
  if (m.alternate !== '') drag.push(m.alternate);
  if (!drag.every(s => strokes.includes(s))) return '请选择有效的拖动方式。';
  if (drag.some(s => s.endsWith(m.primary))) return '编辑键及其组合键用于选择和调整高度，请用其他按键控制视角。';
  if (new Set(drag).size !== drag.length) return '平移、旋转和备用旋转需要使用不同的组合。';
  return '';
}
function loadMouse() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (saved && !validate(saved)) return saved as Mapping;
  } catch { /* Storage may be unavailable. */ }
  return defaults;
}
export let mouse = loadMouse();

export function shortcut(key: keyof Mapping) {
  return describe(mouse[key]);
}
function describe(stroke: string) {
  return stroke ? stroke.split('+').map(s => labels[s as Button] ?? s).join(' + ') : '不使用';
}
export function primary(e: PointerEvent) {
  return e.pointerType === 'touch' || buttons[e.button] === mouse.primary;
}
export function navigation(e: PointerEvent) {
  const button = buttons[e.button];
  const modifier = e.shiftKey ? 'Shift+' : e.altKey ? 'Alt+' : e.ctrlKey || e.metaKey ? 'Ctrl+' : '';
  const stroke = modifier + button;
  const action = stroke === mouse.pan ? 'pan' : stroke === mouse.orbit || stroke === mouse.alternate ? 'orbit' : null;
  return { action, menu: button === mouse.menu && !modifier };
}

export function mouseForm() {
  const options = Object.keys(presets).map(name => `<option>${name}</option>`).join('');
  const rows = keys.map(key => {
    const choices = key === 'menu' || key === 'primary' ? buttons : key === 'alternate' ? ['', ...strokes] : strokes;
    return `<label>${fields[key]}<select name="${key}">${choices.map(value =>
      `<option value="${value}">${describe(value)}</option>`).join('')}</select></label>`;
  });
  return `<form class="mouse-settings">
    <label>操作预设<select name="preset">${options}<option value="" disabled>自定义</option></select></label>
    <p>单击打开快捷菜单，拖动控制视角。同一个按键可以分别用于单击和拖动。</p>
    ${rows.join('')}
    <div role="alert"></div>
    <div class="actions"><button type="button" name="restore">恢复默认</button>
      <div class="spacer"></div><button type="button" name="cancel">取消</button>
      <button class="primary" type="submit">保存</button></div>
  </form>`;
}

export function bindMouseForm(modal: HTMLDialogElement, applied: () => void) {
  const form = modal.querySelector('form')!;
  const field = (name: string) => form.elements.namedItem(name) as HTMLSelectElement;
  const error = form.querySelector('[role=alert]')!;
  function fill(m: Mapping) {
    for (const key of keys) field(key).value = m[key];
    check();
  }
  function check() {
    const next = Object.fromEntries(keys.map(key => [key, field(key).value])) as Mapping;
    field('preset').value = Object.keys(presets).find(name => keys.every(key => next[key] === presets[name][key])) ?? '';
    const warning = validate(next);
    error.textContent = warning;
    form.querySelector<HTMLButtonElement>('[type=submit]')!.disabled = !!warning;
    return next;
  }
  fill(mouse);
  form.onchange = e => {
    if (e.target === field('preset')) fill(presets[field('preset').value]);
    else check();
  };
  form.querySelector<HTMLButtonElement>('[name=restore]')!.onclick = () => fill(defaults);
  form.querySelector<HTMLButtonElement>('[name=cancel]')!.onclick = () => modal.close();
  form.onsubmit = e => {
    e.preventDefault();
    const next = check();
    if (validate(next)) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      error.textContent = '无法保存鼠标设置，请检查本机存储权限。';
      return;
    }
    mouse = next;
    modal.close();
    applied();
  };
}
