import { escapeHTML as esc } from '../../shared/dom';
import type { Shape } from '../diagram';
import {
  chartOf,
  count,
  members,
  coordinates,
  dims,
  conflicts,
  span,
  streams,
  transfers,
  lateInputs,
  type Chart,
} from './model';

function select(
  label: string,
  key: string,
  value: string | number,
  options: readonly (string | number)[],
  names?: string[],
) {
  return `<label>${label}<select data-chart="${key}">${options.map((o, i) => `<option value="${o}" ${o === value ? 'selected' : ''}>${esc(names?.[i] ?? o)}</option>`).join('')}</select></label>`;
}
function num(label: string, key: string, value: number, min: number, max: number, step = 1) {
  return `<label>${label}<input data-chart="${key}" type="number" step="${step}" min="${min}" max="${max}" value="${value}"></label>`;
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const btn = (op: string, title: string) => `<button type="button" data-action="chart:${op}">${title}</button>`;
function slider(key: string, title: string, v: number, lo: number, hi: number, step: number) {
  return `<label class="sp-range">${title}<output>${v < 0 ? '关闭' : v}</output><input type="range" data-chart="${key}" min="${lo}" max="${hi}" step="${step}" value="${v}"></label>`;
}
function flag(key: string, title: string, state: boolean) {
  return `<label class="toggle">${title}<input data-chart="${key}" type="checkbox" ${state ? 'checked' : ''}></label>`;
}
const hint = (s: string) => '<div class="sp-note">' + s + '</div>';
const pair = (...fields: string[]) => '<div class="sp-pair">' + fields.join('') + '</div>';
const result = (s: string) => '<div class="sp-result">' + s + '</div>';
function controls(c: Chart) {
  switch (c.type) {
    case 'mesh': {
      const p = coordinates(c, c.rank);
      return (
        result('R' + c.rank + '　' + dims.map((a) => a + p[a]).join(' · ')) +
        pair(
          select(
            '焦点设备',
            'rank',
            c.rank,
            range(count(c)),
            range(count(c)).map((i) => 'R' + i),
          ),
          select('通信组', 'group', c.group, dims),
        ) +
        hint(
          '同组　' +
            members(c)
              .map((i) => 'R' + i)
              .join('、'),
        ) +
        flag('isolate', '只看这一组', c.isolate) +
        '<h4>维度映射 · 选取即交换</h4>' +
        pair(...c.axes.map((a, i) => select(['X 横向', 'Y 高度', 'Z 纵深', '外层空间'][i], 'axis' + i, a, dims))) +
        '<h4>各维并行度 · 共 ' +
        count(c) +
        ' 卡</h4>' +
        pair(...dims.map((a) => num(a, 'count' + a, c.counts[a], 1, 8))) +
        hint('每维 1–8，总计最多 128 卡。橙色为焦点，紫线连接同组设备。')
      );
    }
    case 'pipeline': {
      const end = (c.batches + c.stages - 1) * 2;
      return (
        result('X 时间步　Y 阶段　Z 微批次') +
        select('调度方案', 'plan', c.plan, ['both', 'gpipe', '1f1b'], ['上下对照', 'GPipe', '1F1B']) +
        pair(num('阶段数', 'stages', c.stages, 2, 6), num('微批次数', 'batches', c.batches, 2, 8)) +
        select(
          '追踪微批次',
          'batch',
          c.batch,
          range(c.batches),
          range(c.batches).map((i) => 'MB ' + (i + 1)),
        ) +
        flag('paths', '显示前反向路径', c.paths) +
        slider('slice', '时间切面 · 步', c.slice, -1, end, 1) +
        hint('蓝色 F 前向，青色 B 反向。每项占 1 步，不计通信和更新。拖至最左关闭切面。')
      );
    }
    case 'streams': {
      const t = c.tasks[c.task],
        bad = conflicts(c);
      const late = lateInputs(c);
      const taskName = (i: number) => i + 1 + '. R' + c.tasks[i].gpu + ' · ' + c.tasks[i].name;
      const available = range(c.tasks.length).filter((i) => i !== c.task && !t.after?.includes(i));
      const at = c.tasks.filter((t) => t.start <= c.slice && c.slice < t.start + t.duration);
      return (
        result('X 毫秒　Y 设备　Z 执行流') +
        hint('蓝色计算 · 橙色通信 · 青色拷贝') +
        '<h4>载入示例任务</h4>' +
        pair(btn('serial', '串行'), btn('overlap', '允许重叠')) +
        slider('slice', '时间切面 · ms', c.slice, -0.1, Math.max(13, Math.ceil(span(c))), 0.1) +
        hint(
          c.slice < 0
            ? '切面已关闭'
            : at.map((t) => 'R' + t.gpu + ' ' + esc(t.name)).join('、') || '该时刻没有任务',
        ) +
        '<h4>任务区间 · 总长 ' +
        Number(span(c).toFixed(3)) +
        ' ms</h4>' +
        select('选中任务', 'task', c.task, range(c.tasks.length), range(c.tasks.length).map(taskName)) +
        `<label>任务名称<input data-chart="name" maxlength="48" value="${esc(t.name)}"></label>` +
        pair(
          num('开始 / ms', 'start', t.start, 0, 100, 0.1),
          num('时长 / ms', 'duration', t.duration, 0.1, 100, 0.1),
          num('GPU 编号', 'gpu', t.gpu, 0, 7),
          select('执行流', 'stream', t.stream, [0, 1, 2], [...streams]),
        ) +
        (bad.length
          ? '<div class="sp-warning">同一执行流的任务重叠，已标红。请检查第 ' +
            bad.map((i) => i + 1).join('、') +
            ' 项。</div>'
          : '') +
        (late.length
          ? '<div class="sp-warning">第 ' +
            late.map((i) => i + 1).join('、') +
            ' 项启动时，前置任务尚未完成。</div>'
          : '') +
        pair(btn('add', '添加任务'), btn('remove', '删除任务')) +
        hint('单击任务后拖动可改开始时间，按住 Alt 拖动可改时长。') +
        select('前置任务', 'predecessor', -1, [-1, ...available], ['添加依赖…', ...available.map(taskName)]) +
        (t.after ?? []).map((i) => btn('detach' + i, esc(taskName(i)) + '　×')).join('')
      );
    }
    case 'ring': {
      const steps = transfers(c.count).filter((t) => t.shard === c.shard && t.step < c.round);
      const last = steps.at(-1);
      return (
        result(
          '第 ' +
            c.round +
            ' / ' +
            (2 * c.count - 2) +
            ' 轮 · ' +
            (!last ? '初始分片' : last.reduce ? '分散归约' : '全收集'),
        ) +
        slider('round', '显示到第几轮', c.round, 0, c.count * 2 - 2, 1) +
        pair(
          num('设备数', 'count', c.count, 3, 8),
          select(
            '追踪分片',
            'shard',
            c.shard,
            range(c.count),
            range(c.count).map((i) => 'S' + i),
          ),
        ) +
        '<h4>分片 S' +
        c.shard +
        ' 的传输路径</h4>' +
        hint(['R' + c.shard, ...steps.map((t) => 'R' + t.to)].join(' → ')) +
        hint('从下往上读取。蓝色 RS 逐轮归约，青色 AG 分发结果。橙线标出选中分片，点击其他路径可切换。')
      );
    }
    case 'sync': {
      const end = Math.max(...c.arrivals);
      const late = range(16).filter((i) => c.arrivals[i] === end);
      return (
        result('屏障放行　' + end + ' ms') +
        hint('最后到达　' + late.map((i) => 'R' + i).join('、')) +
        pair(
          select(
            '设备',
            'rank',
            c.rank,
            range(16),
            range(16).map((i) => 'R' + i),
          ),
          num('到达 / ms', 'arrival', c.arrivals[c.rank], 0.1, 50, 0.1),
        ) +
        result('R' + c.rank + ' 等待 ' + Number((end - c.arrivals[c.rank]).toFixed(2)) + ' ms') +
        hint(
          'X、Z 为设备位置，Y 为到达时间。橙色实体最后到达，半透明段表示到达后等待全组的时间。此模型忽略屏障自身开销。',
        )
      );
    }
  }
}

export function chartPanel(n: Shape) {
  const c = chartOf(n)!;
  return (
    '<section class="sp-panel" data-chart-id="' +
    esc(n.id) +
    '">' +
    controls(c) +
    slider(
      'gap',
      c.type === 'sync'
        ? '阵列间距'
        : c.type === 'streams'
          ? '执行流间距'
          : c.type === 'pipeline'
            ? '微批次间距'
            : '层间距',
      c.gap,
      1,
      8,
      0.2,
    ) +
    '</section>'
  );
}
