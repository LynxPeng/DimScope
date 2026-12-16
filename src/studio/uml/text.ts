import type { Diagram, Shape } from '../diagram.ts';
import { keyword, modeOf, relations, symbols } from './schema.ts';

export type Declaration = { kind: string; name: string; alias: string; fields: Record<string, string> };
type Relation = {
  kind: string;
  from: string;
  to: string;
  name: string;
  source: string;
  target: string;
  line: number;
  sent?: number;
  received?: number;
};
const quote = JSON.stringify;
const ident = /^[\p{L}_][\p{L}\p{N}_.]*$/u;
const plain = (value: string) => (value.startsWith('"') ? (JSON.parse(value) as string) : value);
function aliases(nodes: Shape[]) {
  const used = new Set<string>();
  return new Map(
    nodes.map((node, i) => {
      const stored = String(node.data.umlAlias ?? '');
      const base = ident.test(stored) ? stored : ident.test(node.name) ? node.name : 'n' + (i + 1);
      let alias = base;
      for (let j = 2; used.has(alias); j++) alias = base + '_' + j;
      used.add(alias);
      return [node.id, alias];
    }),
  );
}
export function names(doc: Diagram) {
  const ids = aliases(doc.shapes);
  return new Map(doc.shapes.map((n) => [ids.get(n.id)!, n]));
}
function member(line: string, key: string) {
  const inferred = line.includes('(') ? 'methods' : 'attributes';
  if (!line.trim() || line !== line.trim() || /^['{}]|}$|^[-_=.]{2,}$/.test(line))
    return "' @field " + key + ' ' + quote(line);
  return key === inferred ? line : (key === 'methods' ? '{method} ' : '{field} ') + line;
}
export function toPlantUml(doc: Diagram) {
  const ids = aliases(doc.shapes);
  const lines = ['@startuml'];
  for (const node of doc.shapes) {
    const alias = ids.get(node.id)!;
    const header = keyword(node.kind) + ' ' + quote(node.name) + ' as ' + alias;
    const fields = node.data;
    const body = ['attributes', 'methods'].flatMap((k) =>
      fields[k]
        ? String(fields[k])
            .split('\n')
            .map((line) => '  ' + member(line, k))
        : [],
    );
    if (body.length) lines.push(header + ' {', ...body, '}');
    else lines.push(header);
    if (fields.body) for (const line of String(fields.body).split('\n')) lines.push(alias + ' : ' + line);
    if (fields.module) lines.push("' @module " + alias + ' ' + quote(String(fields.module)));
    if (fields.changes)
      for (const line of String(fields.changes).split('\n')) {
        const pair = /^(\d+)\s*:\s*(.+)$/.exec(line);
        if (pair) lines.push('@' + pair[1], alias + ' is ' + pair[2]);
        else lines.push("' @change " + alias + ' ' + quote(line));
      }
  }
  if (doc.links.length) lines.push('');
  for (const edge of doc.links) {
    const [op, tag] = relations.get(edge.kind)![1].split(' ');
    const left = edge.data.sourceMultiplicity ? ' ' + quote(edge.data.sourceMultiplicity) : '';
    const right = edge.data.targetMultiplicity ? quote(edge.data.targetMultiplicity) + ' ' : '';
    const label = /[\r\n]|^\s|\s$|^"|^<</.test(edge.name) ? quote(edge.name) : edge.name;
    const suffix = [tag, label].filter(Boolean).join(' ');
    const at = (key: string) =>
      edge.kind === 'signal' && typeof edge.data[key] === 'number' ? '@' + edge.data[key] : '';
    lines.push(
      ids.get(edge.from)! +
        at('sent') +
        left +
        ' ' +
        op +
        ' ' +
        right +
        ids.get(edge.to)! +
        at('received') +
        (suffix ? ' : ' + suffix : ''),
    );
  }
  return [...lines, '@enduml'].join('\n');
}

const atom = String.raw`"(?:[^"\\]|\\.)*"|[\p{L}_$][\p{L}\p{N}_.$]*`;
const endpoint = String.raw`(?:${atom}|\[\*\]|\[[^\]]+\]|:[^:]+:|\([^)]+\))`;
const declaration = new RegExp('^(\\w+)\\s+(' + atom + ')(?:\\s+as\\s+(' + atom + '))?(.*)$', 'iu');
const edgePattern = new RegExp(
  String.raw`^(${endpoint})\s*("(?:[^"\\]|\\.)*")?\s*(<\|[-.]+|[-.]+\|>|<<[-.]+|[-.]+>>|<[-.]+|[-.]+>|[o*]--|--[o*]|--|\.\.)\s*("(?:[^"\\]|\\.)*")?\s*(${endpoint})\s*(?::\s*(.*))?$`,
  'u',
);
const kindByToken = new Map([...symbols.keys()].map((key) => [keyword(key), key]));
kindByToken.set('rectangle', 'system');
kindByToken.set('namespace', 'package');
const fail = (line: number, message: string): never => {
  throw Error('第 ' + line + ' 行 · ' + message);
};

export function readPlantUml(doc: Diagram, code: string) {
  const mode = modeOf(doc);
  if (!mode) throw Error('请先选择 UML 图种。');
  const nodes = new Map<string, Declaration>();
  const edges: Relation[] = [];
  const containers: string[] = [];
  const branches: { start: string; paths: string[]; fork: boolean; hasElse: boolean }[] = [];
  let condition = '';
  const lines = code.replaceAll('\r', '').split('\n');
  let number = 0,
    wrapped = false,
    closed = false,
    time = '0',
    previous = '',
    title = doc.title;
  const append = (node: Declaration, key: string, value: string) => {
    node.fields[key] = key in node.fields ? node.fields[key] + '\n' + value : value;
  };
  function add(kind: string, name: string, alias = name) {
    if (!mode!.kinds.includes(kind)) fail(number, '当前图种不支持 ' + kind);
    if (!alias || nodes.has(alias)) fail(number, '节点别名为空或重复：' + alias);
    const node: Declaration = { kind, name, alias, fields: {} };
    nodes.set(alias, node);
    if (containers.length)
      edges.push({
        kind: 'containment',
        from: containers.at(-1)!,
        to: alias,
        name: '',
        line: number,
        source: '',
        target: '',
      });
    return node;
  }
  function step(kind: string, name: string) {
    const alias = '_step' + (nodes.size + 1);
    add(kind, name, alias);
    if (previous)
      edges.push({
        from: previous,
        to: alias,
        kind: 'flow',
        name: condition,
        line: number,
        source: '',
        target: '',
      });
    previous = kind === 'final' ? '' : alias;
    condition = '';
  }
  function activity(line: string) {
    const branch = /^if\s*\((.+?)\)\s*then(?:\s*\((.*)\))?$/i.exec(line);
    if (branch || line === 'fork') {
      step(branch ? 'decision' : 'fork', branch?.[1] ?? '分叉');
      condition = branch?.[2] ?? '';
      branches.push({ start: previous, paths: [], fork: !branch, hasElse: false });
      return true;
    }
    const alternate = /^else(?:\s*\((.*)\))?$/i.exec(line);
    if (alternate || line === 'fork again' || line === 'endif' || line === 'end fork') {
      const group = branches.at(-1) ?? fail(number, '没有对应的分支起点');
      if (group.fork !== line.includes('fork') || (alternate && group.hasElse)) fail(number, '分支不匹配');
      if (previous) group.paths.push(previous);
      if (alternate || line === 'fork again') {
        group.hasElse = true;
        previous = group.start;
        condition = alternate?.[1] ?? '';
      } else {
        branches.pop();
        if (!group.hasElse) group.paths.push(group.start);
        previous = '';
        step(group.fork ? 'join' : 'merge', group.fork ? '汇合' : '合并');
        for (const from of group.paths)
          edges.push({ from, to: previous, kind: 'flow', name: '', line: number, source: '', target: '' });
      }
      return true;
    }
    if (!/^(start|stop|end|:.+;)$/.test(line)) return false;
    const kind = line === 'start' ? 'initial' : line.startsWith(':') ? 'action' : 'final';
    step(kind, kind === 'action' ? line.slice(1, -1) : symbols.get(kind)!.title);
    return true;
  }
  function addMember(node: Declaration, text: string) {
    const special = /^' @field (attributes|methods) (".*")$/.exec(text);
    if (special) return append(node, special[1], plain(special[2]));
    if (!text || text.startsWith("'") || /^[-_=.]{2,}$/.test(text)) return;
    const method = /^\{method\}/i.test(text) || (!/^\{field\}/i.test(text) && text.includes('('));
    append(node, method ? 'methods' : 'attributes', text.replace(/^\{(?:method|field)\}\s*/i, ''));
  }
  function shorthand(token: string, first: boolean) {
    if (token === '[*]') {
      const kind = first ? 'initial' : 'final';
      const alias = '_' + kind;
      if (!nodes.has(alias)) add(kind, symbols.get(kind)!.title, alias);
      return alias;
    }
    const kind = ({ ':': 'actor', '(': 'usecase', '[': 'component' } as Record<string, string>)[token[0]];
    if (!kind) return plain(token);
    const name = token.slice(1, -1);
    if (!nodes.has(name)) add(kind, name);
    return name;
  }
  function relation(match: RegExpExecArray) {
    let [, a, source, op, target, b, label = ''] = match;
    if (op.startsWith('<') || op.endsWith('*') || op.endsWith('o')) {
      [a, b] = [b, a];
      [source, target] = [target, source];
      op = op.split('').reverse().join('').replaceAll('<', '>');
    }
    const tag = /^<<(\w+)>>\s*/.exec(label);
    if (tag) label = label.slice(tag[0].length);
    const available = mode!.links;
    if (op === '-|>') op = '--|>';
    if (op === '.>') op = '..>';
    if (op === '.|>') op = '..|>';
    if (op === '->' && !available.includes('message') && !available.includes('signal')) op = '-->';
    if (op === '-->' && tag && available.includes('association')) op = '..>';
    if (op === '-->' && available.includes('signal')) op = '->';
    if (!tag && op === '-->' && available.includes('references') && !available.includes('arrow')) op = '..>';
    const symbol = op + (tag ? ' <<' + tag[1] + '>>' : '');
    const kind = available.find((k) => relations.get(k)![1].toLowerCase() === symbol.toLowerCase());
    if (!kind) return fail(number, '不支持的关系 ' + symbol);
    edges.push({
      kind,
      from: shorthand(a, true),
      to: shorthand(b, false),
      name: plain(label),
      source: source ? plain(source) : '',
      target: target ? plain(target) : '',
      line: number,
    });
  }
  try {
    for (let i = 0; i < lines.length; i++) {
      number = i + 1;
      const line = lines[i].trim();
      if (!line) continue;
      const extra = /^' @(module|change) (\S+) (".*")$/.exec(line);
      if (extra) {
        const n = nodes.get(extra[2]) ?? fail(number, '找不到节点 ' + extra[2]);
        append(n, extra[1] === 'module' ? 'module' : 'changes', plain(extra[3]));
        continue;
      }
      if (line.startsWith("'")) continue;
      if (closed) fail(number, '@enduml 后不能再写入内容');
      if (line === '@startuml' && !wrapped && !nodes.size && !edges.length) {
        wrapped = true;
        continue;
      }
      if (line === '@enduml' && wrapped) {
        closed = true;
        continue;
      }
      if (/^title\s+/.test(line)) {
        title = line.slice(6).trim();
        continue;
      }
      const edge = edgePattern.exec(line);
      if (edge) {
        relation(edge);
        continue;
      }
      if (doc.mode === 'timing') {
        const timed = /^(\S+)@(\d+)\s*->\s*([^@\s]+)@(\d+)(?:\s*:\s*(.*))?$/.exec(line);
        if (timed) {
          const [, from, sent, to, received, name = ''] = timed;
          if (!Number.isSafeInteger(+sent) || !Number.isSafeInteger(+received) || +received < +sent)
            fail(number, '消息时间无效');
          edges.push({
            kind: 'signal',
            from,
            to,
            name: plain(name),
            sent: +sent,
            received: +received,
            source: '',
            target: '',
            line: number,
          });
          continue;
        }
        if (/^@\d+$/.test(line)) {
          time = line.slice(1);
          if (!Number.isSafeInteger(+time)) fail(number, '时间值超出范围');
          continue;
        }
        const tick = /^(\S+)\s+is\s+(.+)$/.exec(line);
        if (tick) {
          append(
            nodes.get(tick[1]) ?? fail(number, '请先声明生命线 ' + tick[1]),
            'changes',
            time + ': ' + tick[2],
          );
          continue;
        }
      }
      if (doc.mode === 'activity' && activity(line)) continue;
      if (line === '}') {
        if (!containers.pop()) fail(number, '多余的右花括号');
        continue;
      }
      const property = /^(\S+)\s*:\s*(.*)$/.exec(line);
      if (property && nodes.has(property[1])) {
        const n = nodes.get(property[1])!;
        if (n.kind === 'state') append(n, 'body', property[2]);
        else if (symbols.get(n.kind)?.fields?.attributes) addMember(n, property[2]);
        else fail(number, '此节点不支持成员');
        continue;
      }
      if (/^(:[^:]+:|\([^)]+\)|\[[^\]]+\])$/.test(line)) {
        shorthand(line, true);
        continue;
      }
      const normalized = line
        .replace(/^abstract class /, 'abstract ')
        .replace(/^usecase\s+\(([^)]+)\)(?=\s|$)/, (_, name) => 'usecase ' + quote(name))
        .replace(/^component\s+\[([^\]]+)\](?=\s|$)/, (_, name) => 'component ' + quote(name));
      const m = declaration.exec(normalized);
      if (!m) fail(number, '无法识别这条语句');
      const [, token, first, second, suffix] = m!;
      const tail = !suffix.trim() && lines[i + 1]?.trim() === '{' ? lines[++i] : suffix;
      const kind = kindByToken.get(token.toLowerCase()) ?? fail(number, '未知元素 ' + token);
      const swap = second?.startsWith('"') && !first.startsWith('"');
      const name = plain(swap ? second : first);
      const node = add(kind, name, plain(swap ? first : second || first));
      if (!tail.trim()) continue;
      if (
        tail.trim() === '{' &&
        [
          'package',
          'profile',
          'node',
          'device',
          'component',
          'model',
          'subsystem',
          'system',
          'execution',
        ].includes(kind)
      ) {
        containers.push(node.alias);
        continue;
      }
      if (!tail.trim().startsWith('{') || !symbols.get(kind)?.fields?.attributes)
        fail(number, '无法识别声明后的内容：' + tail);
      let body = tail.trim().slice(1);
      while (true) {
        const end = body.trimEnd().endsWith('}');
        addMember(node, (end ? body.trimEnd().slice(0, -1) : body).trim());
        if (end) break;
        if (++i >= lines.length) fail(number, '缺少成员块的右花括号');
        body = lines[i];
        number = i + 1;
      }
    }
  } catch (error) {
    if (error instanceof SyntaxError) fail(number, '字符串转义或引号不正确');
    throw error;
  }
  if (containers.length) fail(number, '缺少容器的右花括号');
  if (branches.length) fail(number, '活动分支未闭合');
  if (wrapped && !closed) fail(number, '缺少 @enduml');
  const implicit = doc.mode === 'sequence' || doc.mode === 'state' || !nodes.size;
  for (const edge of edges)
    for (const alias of [edge.from, edge.to]) {
      if (nodes.has(alias)) continue;
      if (!implicit) fail(edge.line, '未声明节点 ' + alias);
      add(mode.kinds[0], alias);
    }
  return { nodes, edges, title };
}
