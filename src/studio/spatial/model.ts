import type { Shape, Vec } from '../diagram.ts';

export const dims = ['TP', 'CP', 'PP', 'DP'] as const;
export type Axis = (typeof dims)[number];
export type Mesh = {
  type: 'mesh';
  axes: Axis[];
  counts: Record<Axis, number>;
  rank: number;
  group: Axis;
  gap: number;
  isolate: boolean;
};
export type Pipeline = {
  type: 'pipeline';
  stages: number;
  batches: number;
  batch: number;
  gap: number;
  plan: 'both' | 'gpipe' | '1f1b';
  slice: number;
  paths: boolean;
};
export const streams = ['计算', '通信', '拷贝'] as const;
export type Task = {
  name: string;
  start: number;
  duration: number;
  gpu: number;
  stream: number;
  after?: number[];
};
export type Streams = {
  type: 'streams';
  tasks: Task[];
  task: number;
  gap: number;
  slice: number;
};
export type Ring = { type: 'ring'; count: number; round: number; shard: number; gap: number };
export type Sync = { type: 'sync'; arrivals: number[]; rank: number; gap: number };
export type Chart = Mesh | Pipeline | Streams | Ring | Sync;
export const titles = {
  mesh: '并行网格',
  pipeline: '流水线',
  streams: '多流调度',
  ring: '环形归约',
  sync: '同步等待',
};
export const chartKinds = Object.keys(titles) as Chart['type'][];
export function count(c: Mesh) {
  return dims.reduce((n, d) => n * c.counts[d], 1);
}
export function coordinates(c: Mesh, rank: number) {
  const result = {} as Record<Axis, number>;
  for (const d of dims) {
    result[d] = rank % c.counts[d];
    rank = Math.floor(rank / c.counts[d]);
  }
  return result;
}
export function members(c: Mesh) {
  const stride = dims.slice(0, dims.indexOf(c.group)).reduce((n, d) => n * c.counts[d], 1);
  const origin = c.rank - coordinates(c, c.rank)[c.group] * stride;
  return Array.from({ length: c.counts[c.group] }, (_, i) => origin + i * stride);
}
export function swap(c: Mesh, index: number, dim: Axis) {
  const j = c.axes.indexOf(dim);
  [c.axes[index], c.axes[j]] = [c.axes[j], c.axes[index]];
}
export function meshSpace(c: Mesh) {
  const [x, y, z, outer] = c.axes.map((a) => c.counts[a]);
  const width = (x - 1) * 3.5 + 3.8,
    height = (y - 1) * c.gap + 3.2,
    depth = (z - 1) * 3.5 + 3.6;
  return { width, height, depth, outer };
}
export function meshPoint(c: Mesh, rank: number): Vec {
  const position = coordinates(c, rank);
  const [x, y, z, o] = c.axes.map((d) => position[d] - (c.counts[d] - 1) / 2);
  return [o * (meshSpace(c).width + 2.4) + 3.5 * x, c.gap * y, 3.5 * z];
}

export type Job = { stage: number; batch: number; kind: 'F' | 'B'; start: number; end: number };
// Per-stage order plus the data predecessor on the neighbouring stage.
// One unit per operation. Transfer and optimizer costs are outside this model.
export function schedule(stages: number, batches: number, plan: 'gpipe' | '1f1b') {
  const queues = Array.from({ length: stages }, (_, stage) => {
    const warmup = plan === 'gpipe' ? batches : Math.min(stages - 1 - stage, batches);
    const work: Job[] = [];
    const push = (kind: Job['kind'], batch: number) => work.push({ stage, batch, kind, start: 0, end: 0 });
    for (let b = 0; b < warmup; b++) push('F', b);
    for (let b = warmup; b < batches; b++) {
      push('F', b);
      push('B', b - warmup);
    }
    for (let b = batches - warmup; b < batches; b++) push('B', plan === 'gpipe' ? batches - 1 - b : b);
    return work;
  });
  const done = new Map<string, Job>(),
    free = queues.map(() => 0);
  const key = (s: number, b: number, k: string) => [s, b, k].join('/');
  while (done.size < 2 * stages * batches) {
    const before = done.size;
    for (const [s, q] of queues.entries()) {
      const j = q[0];
      if (!j) continue;
      const pred =
        j.kind === 'F'
          ? s
            ? key(s - 1, j.batch, 'F')
            : ''
          : s === stages - 1
            ? key(s, j.batch, 'F')
            : key(s + 1, j.batch, 'B');
      if (pred && !done.has(pred)) continue;
      j.start = Math.max(free[s], done.get(pred)?.end ?? 0);
      free[s] = j.end = j.start + 1;
      done.set(key(s, j.batch, j.kind), j);
      q.shift();
    }
    if (before === done.size) throw Error('流水线任务存在循环依赖');
  }
  return [...done.values()];
}

export function exampleTasks(overlap: boolean): Task[] {
  return [0, 1].flatMap((gpu) => {
    const ready = gpu === 0 ? 4 : 6;
    const base = gpu * 5;
    return [
      { gpu, stream: 2, start: 0, duration: 1, name: 'H2D' },
      { gpu, stream: 0, start: 1, duration: ready - 1, name: '梯度', after: [base] },
      { gpu, stream: 1, start: 6, duration: 3, name: '归约', after: [1, 6] },
      {
        gpu,
        stream: 0,
        start: overlap ? ready : 9,
        duration: 3,
        name: '独立计算',
        after: [base + (overlap ? 1 : 2)],
      },
      { gpu, stream: 0, start: overlap ? 9 : 12, duration: 1, name: '更新', after: [base + 2, base + 3] },
    ];
  });
}
export function conflicts(c: Streams) {
  return c.tasks.flatMap((a, i) =>
    c.tasks.some(
      (b, j) =>
        i !== j &&
        a.gpu === b.gpu &&
        a.stream === b.stream &&
        a.start < b.start + b.duration - 1e-8 &&
        b.start < a.start + a.duration - 1e-8,
    )
      ? [i]
      : [],
  );
}
export function span(c: Streams) {
  return Math.max(...c.tasks.map((t) => t.start + t.duration));
}
export function lateInputs(c: Streams) {
  return c.tasks.flatMap((t, i) =>
    t.after?.some((j) => c.tasks[j].start + c.tasks[j].duration > t.start + 1e-8) ? [i] : [],
  );
}
export function validPredecessors(tasks: Task[]) {
  const visiting = new Set<number>(),
    visited = new Set<number>();
  function visit(i: number): boolean {
    if (visited.has(i)) return true;
    if (visiting.has(i)) return false;
    visiting.add(i);
    const inputs = tasks[i].after ?? [];
    if (
      !Array.isArray(inputs) ||
      inputs.length > tasks.length ||
      new Set(inputs).size !== inputs.length ||
      !inputs.every((j) => int(j, 0, tasks.length - 1) && visit(j))
    )
      return false;
    visiting.delete(i);
    visited.add(i);
    return true;
  }
  return tasks.every((_, i) => visit(i));
}
export function removeTask(c: Streams) {
  if (c.tasks.length === 1) throw Error('请保留至少一个任务。');
  c.tasks.splice(c.task, 1);
  for (const task of c.tasks)
    if (task.after) task.after = task.after.filter((j) => j !== c.task).map((j) => (j > c.task ? j - 1 : j));
  c.task = Math.min(c.task, c.tasks.length - 1);
}
export function transfers(n: number) {
  // r sends shard (r-step) mod n. After n-1 rounds the owner is (shard-1) mod n.
  return Array.from({ length: 2 * (n - 1) }, (_, step) =>
    Array.from({ length: n }, (_, from) => ({
      step,
      from,
      to: (from + 1) % n,
      shard: (from - step + 2 * n) % n,
      reduce: step < n - 1,
    })),
  ).flat();
}
export function defaults(type: Chart['type'], three = false): Chart {
  switch (type) {
    case 'mesh':
      return {
        type,
        axes: ['TP', 'PP', three ? 'DP' : 'CP', three ? 'CP' : 'DP'],
        counts: three ? { TP: 4, PP: 4, DP: 2, CP: 1 } : { TP: 2, PP: 2, DP: 2, CP: 2 },
        group: three ? 'PP' : 'DP',
        rank: 0,
        gap: 3.8,
        isolate: false,
      };
    case 'pipeline':
      return { type, stages: 3, batches: 4, plan: 'both', batch: 0, gap: 2, slice: -1, paths: true };
    case 'streams':
      return { type, tasks: exampleTasks(true), task: 2, slice: 7.5, gap: 3 };
    case 'ring':
      return { type, count: 4, round: 6, shard: 0, gap: 2.6 };
    case 'sync':
      return { type, arrivals: [8, 7, 9, 8, 6, 8, 13, 9, 8, 7, 8, 6, 7, 9, 7, 8], rank: 6, gap: 3 };
  }
}
export function chartSize(c: Chart): Vec {
  switch (c.type) {
    case 'mesh': {
      const { width, height, depth, outer } = meshSpace(c);
      return [(width + 2.4) * outer - 2.4, height + 1.6, depth + 1];
    }
    case 'pipeline':
      return [
        (c.stages + c.batches - 1) * 3 + 5,
        (c.stages * 2.2 + 3.3) * (c.plan === 'both' ? 2 : 1),
        (c.batches - 1) * c.gap + 2.5,
      ];
    case 'streams':
      return [
        Math.max(13, Math.ceil(span(c))) * 1.4 + 5,
        (Math.max(1, ...c.tasks.map((t) => t.gpu)) + 1) * 4,
        2 * c.gap + 3,
      ];
    case 'ring':
      return [14, 2 * (c.count - 1) * c.gap + 2, 12];
    case 'sync':
      return [3 * c.gap + 4, Math.max(...c.arrivals) + 2, 3 * c.gap + 4];
  }
}
export function chartOf(shape?: Shape) {
  return shape && chartKinds.some((k) => shape.kind === 'spatial.' + k) ? (shape.data.chart as Chart) : undefined;
}
const between = (n: number, lo: number, hi: number) => Number.isFinite(n) && n >= lo && n <= hi;
const int = (n: number, lo: number, hi: number) => Number.isInteger(n) && between(n, lo, hi);
export function validChart(c: Chart) {
  if (!c || !between(c.gap, 1, 8)) return false;
  switch (c.type) {
    case 'mesh':
      return (
        !!c.counts &&
        Array.isArray(c.axes) &&
        c.axes.length === 4 &&
        dims.every((d) => c.axes.includes(d) && int(c.counts[d], 1, 8)) &&
        count(c) <= 128 &&
        dims.includes(c.group) &&
        int(c.rank, 0, count(c) - 1) &&
        typeof c.isolate === 'boolean'
      );
    case 'pipeline':
      return (
        int(c.stages, 2, 6) &&
        int(c.batches, 2, 8) &&
        int(c.batch, 0, c.batches - 1) &&
        ['both', 'gpipe', '1f1b'].includes(c.plan) &&
        between(c.slice, -1, 2 * (c.stages + c.batches - 1)) &&
        typeof c.paths === 'boolean'
      );
    case 'streams':
      return (
        Array.isArray(c.tasks) &&
        int(c.tasks.length, 1, 128) &&
        int(c.task, 0, c.tasks.length - 1) &&
        c.tasks.every(
          (t) =>
            t &&
            typeof t.name === 'string' &&
            t.name.length <= 48 &&
            int(t.gpu, 0, 7) &&
            int(t.stream, 0, 2) &&
            between(t.start, 0, 100) &&
            between(t.duration, 0.1, 100),
        ) &&
        validPredecessors(c.tasks) &&
        between(c.slice, -1, Math.max(13, Math.ceil(span(c))))
      );
    case 'ring':
      return int(c.count, 3, 8) && int(c.round, 0, 2 * c.count - 2) && int(c.shard, 0, c.count - 1);
    case 'sync':
      return (
        int(c.rank, 0, 15) &&
        Array.isArray(c.arrivals) &&
        c.arrivals.length === 16 &&
        c.arrivals.every((t) => between(t, 0.1, 50))
      );
    default:
      return false;
  }
}
export function checkChart(n: Shape) {
  if (!chartKinds.some((k) => n.kind === 'spatial.' + k)) return;
  const c = chartOf(n);
  if (!c || !validChart(c) || n.kind !== 'spatial.' + c.type)
    throw Error('三维设备图参数无效，请检查维度、时间和设备编号。');
}

function modify(c: Chart, key: string, value: string) {
  const v = Number(value);
  if (key === 'gap') {
    c.gap = v;
    return;
  }
  switch (c.type) {
    case 'mesh':
      if (key.startsWith('axis')) swap(c, Number(key.slice(4)), value as Axis);
      if (key.startsWith('count')) {
        c.counts[key.slice(5) as Axis] = v;
        if (count(c) > 128) throw Error('最多支持 128 卡，请先缩小其他维度。');
        c.rank = Math.min(c.rank, count(c) - 1);
      }
      if (key === 'group') c.group = value as Axis;
      if (key === 'rank' || key === 'pick') c.rank = v;
      if (key === 'isolate') c.isolate = !!v;
      break;
    case 'pipeline':
      if (key === 'plan') c.plan = value as typeof c.plan;
      if (key === 'batch' || key === 'pick') c.batch = v;
      if (key === 'paths') c.paths = !!v;
      if (key === 'stages' || key === 'batches' || key === 'slice') c[key] = v;
      c.batch = Math.min(c.batch, c.batches - 1);
      c.slice = Math.min(c.slice, 2 * (c.stages + c.batches - 1));
      break;
    case 'streams': {
      const t = c.tasks[c.task];
      if (key === 'serial' || key === 'overlap') {
        c.tasks = exampleTasks(key === 'overlap');
        c.task = 2;
      }
      if (key === 'add') {
        if (c.tasks.length >= 128 || span(c) > 100) throw Error('无法在时间线末尾继续添加任务。');
        c.task =
          c.tasks.push({ ...t, after: [], name: '新任务', start: Number(span(c).toFixed(3)), duration: 1 }) - 1;
      }
      if (key === 'remove') removeTask(c);
      if (key === 'predecessor' && v >= 0) {
        (t.after ??= []).push(v);
        if (!validPredecessors(c.tasks)) throw Error('这条依赖将形成循环。');
      }
      if (key.startsWith('detach')) t.after = t.after?.filter((i) => i !== Number(key.slice(6)));
      if (key === 'name') t.name = value.trim() || '任务';
      if (key === 'gpu' || key === 'stream' || key === 'start' || key === 'duration') t[key] = v;
      if (key === 'task' || key === 'pick') c.task = v;
      if (key === 'slice') c.slice = v;
      c.slice = Math.min(c.slice, Math.max(13, Math.ceil(span(c))));
      break;
    }
    case 'ring':
      if (key === 'count') {
        c.count = v;
        c.round = 2 * v - 2;
        c.shard = Math.min(c.shard, v - 1);
      }
      if (key === 'shard' || key === 'pick') c.shard = v;
      if (key === 'round') c.round = v;
      break;
    case 'sync':
      if (key === 'rank' || key === 'pick') c.rank = v;
      if (key === 'arrival') c.arrivals[c.rank] = v;
  }
}

export function changeChart(n: Shape, key: string, value: string) {
  const c = chartOf(n)!;
  const before = chartSize(c);
  modify(c, key, value);
  checkChart(n);
  const after = chartSize(c);
  n.size = n.size.map((v, i) => (before[i] === after[i] ? v : (v * after[i]) / before[i])) as Shape['size'];
  if (n.size.some((v) => v > 100000)) throw Error('尺寸超出画布范围。');
}
