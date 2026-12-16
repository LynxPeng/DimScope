import type { Diagram, Vec } from '../diagram.ts';

export type Glyph =
  | 'class'
  | 'box'
  | 'rounded'
  | 'actor'
  | 'ellipse'
  | 'diamond'
  | 'start'
  | 'end'
  | 'bar'
  | 'package'
  | 'component'
  | 'note'
  | 'device'
  | 'clock'
  | 'object'
  | 'port';
type Symbol = { title: string; glyph: Glyph; size: Vec; fields?: Record<string, string> };
const symbol = (title: string, glyph: Glyph = 'box', w = 4, d = 1.8, fields?: Symbol['fields']): Symbol => ({
  title,
  glyph,
  size: [w, 0.18, d],
  fields,
});
const classifier = (title: string) =>
  symbol(title, 'class', 6.4, 4, { attributes: '属性（每行一个）', methods: '方法（每行一个）' });
const timing = (title: string) => symbol(title, 'clock', 12, 2.4, { changes: '时间与状态（每行如 10: 运行）' });

export const symbols = new Map<string, Symbol>(
  Object.entries({
    uml: classifier('UML 类'),
    abstract: classifier('抽象类'),
    interface: classifier('接口'),
    enum: classifier('枚举'),
    datatype: classifier('数据类型'),
    object: symbol('对象', 'object', 5, 2.6, { attributes: '属性值' }),
    package: symbol('包', 'package'),
    model: symbol('模型', 'package'),
    subsystem: symbol('子系统', 'package'),
    component: symbol('组件', 'component'),
    artifact: symbol('制品'),
    node: symbol('节点', 'device', 4, 2.6),
    device: symbol('设备', 'device', 4, 2.6),
    execution: symbol('执行环境', 'device'),
    part: symbol('部件'),
    port: symbol('端口', 'port', 1, 1),
    collaboration: symbol('协作', 'ellipse'),
    profile: symbol('剖面', 'package'),
    stereotype: classifier('构造型'),
    metaclass: classifier('元类'),
    actor: symbol('参与者', 'actor', 2.6, 3.2),
    usecase: symbol('用例', 'ellipse', 4.4, 2.2),
    system: symbol('系统边界'),
    action: symbol('动作', 'rounded'),
    activity: symbol('活动', 'rounded'),
    decision: symbol('判定', 'diamond', 2.8, 2),
    merge: symbol('合并', 'diamond', 2, 1.5),
    fork: symbol('分叉', 'bar', 3.4, 0.24),
    join: symbol('汇合', 'bar', 3.4, 0.24),
    initial: symbol('初始节点', 'start', 0.65, 0.65),
    final: symbol('终止节点', 'end', 0.82, 0.82),
    state: symbol('状态', 'rounded', 4, 2.2, { body: '状态行为' }),
    choice: symbol('选择', 'diamond', 2.8, 2),
    history: symbol('历史状态', 'ellipse', 1.2, 1.2),
    participant: symbol('生命线'),
    boundary: symbol('边界对象'),
    control: symbol('控制对象'),
    entity: symbol('实体'),
    database: symbol('数据库', 'device'),
    interaction: symbol('交互引用'),
    robust: timing('状态生命线'),
    concise: timing('简洁生命线'),
    binary: timing('二值信号'),
    note: symbol('注释', 'note'),
    constraint: symbol('约束', 'note'),
  }),
);

export const relations = new Map<string, [string, string]>(
  Object.entries({
    containment: ['嵌套', '-- <<contains>>'],
    arrow: ['有向关联', '-->'],
    line: ['关联', '--'],
    references: ['依赖', '..>'],
    inherits: ['泛化 / 继承', '--|>'],
    implements: ['实现', '..|>'],
    aggregation: ['聚合', 'o--'],
    composition: ['组合', '*--'],
    attach: ['注释连接', '..'],
    include: ['包含', '..> <<include>>'],
    extend: ['扩展', '..> <<extend>>'],
    deploy: ['部署', '..> <<deploy>>'],
    manifest: ['体现', '..> <<manifest>>'],
    import: ['导入', '..> <<import>>'],
    merge: ['包合并', '..> <<merge>>'],
    extension: ['扩展元类', '--|> <<extension>>'],
    connector: ['连接器', '--'],
    delegate: ['委托', '--> <<delegate>>'],
    flow: ['控制流', '-->'],
    objectFlow: ['对象流', '--> <<objectFlow>>'],
    transition: ['状态转换', '-->'],
    message: ['消息', '->'],
    async: ['异步消息', '->>'],
    reply: ['返回', '-->'],
    signal: ['信号', '->'],
    link: ['对象链接', '--'],
    association: ['关联', '--'],
  }),
);

export type Mode = { title: string; kinds: string[]; links: string[]; direction: 'row' | 'column'; group: string };
const modes = new Map<string, Mode>();
let group = '结构图';
const activity = 'initial final decision merge fork join';
function define(key: string, title: string, kinds: string, links: string, column = false) {
  if (/\b(package|node|profile|component|system)\b/.test(kinds)) links += ' containment';
  modes.set(key, {
    title,
    kinds: (kinds + ' note constraint').split(' '),
    links: (links + ' attach').split(' '),
    direction: column ? 'column' : 'row',
    group,
  });
}
define(
  'class',
  '类图',
  'uml interface abstract enum datatype package',
  'line arrow inherits implements references aggregation composition',
);
define('object', '对象图', 'object', 'link arrow aggregation composition references');
define(
  'component',
  '组件图',
  'component interface port artifact package',
  'references implements connector delegate composition',
);
define(
  'deployment',
  '部署图',
  'node device execution artifact component',
  'line deploy manifest references composition',
);
define(
  'package',
  '包图',
  'package model subsystem uml interface component',
  'references import merge composition',
);
define(
  'composite',
  '组合结构图',
  'part port interface collaboration uml component',
  'connector delegate composition references',
);
define('profile', '剖面图', 'profile stereotype metaclass enum datatype', 'extension inherits references line');
group = '行为图';
define(
  'usecase',
  '用例图',
  'actor usecase system package',
  'association include extend inherits references arrow',
);
define('activity', '活动图', 'action activity object ' + activity, 'flow objectFlow', true);
define('state', '状态机图', 'state choice history initial final fork join', 'transition', true);
group = '交互图';
define(
  'sequence',
  '顺序图（时序图）',
  'participant actor boundary control entity database',
  'message async reply',
);
define('communication', '通信图', 'object actor participant boundary control entity', 'message async reply link');
define('overview', '交互概览图', 'interaction activity ' + activity, 'flow', true);
define('timing', '时间图（定时图）', 'robust concise binary', 'signal', true);
export { modes };

export const modeOf = (doc: Diagram) => modes.get(doc.mode ?? '');
export function checkMode(doc: Diagram) {
  if (!doc.mode || doc.mode === 'free') return;
  const mode = modeOf(doc);
  if (!mode) throw Error('无法识别绘图模式。');
  const node = doc.shapes.find((n) => !mode.kinds.includes(n.kind));
  const edge = doc.links.find((e) => !mode.links.includes(e.kind));
  const incompatible = node
    ? (symbols.get(node.kind)?.title ?? node.name)
    : edge && (relations.get(edge.kind)?.[0] ?? edge.kind);
  if (node || edge) throw Error(`${mode.title}不支持“${incompatible}”。请先移除不兼容的内容，或新建空白图表。`);
}
export const keyword = (kind: string) => (kind === 'uml' ? 'class' : kind);
