import type { Diagram, Shape } from '../diagram.ts';

export function changes(node: Shape) {
  return String(node.data.changes || '0: 0')
    .split('\n')
    .map((line) => {
      const [time, ...state] = line.split(':');
      return { time: Number(time), state: state.join(':').trim() };
    })
    .filter((e) => Number.isFinite(e.time) && e.time >= 0 && e.state)
    .sort((a, b) => a.time - b.time);
}

export function duration(doc: Diagram) {
  if (doc.mode !== 'timing') return;
  let end = 1;
  for (const node of doc.shapes) end = Math.max(end, changes(node).at(-1)?.time ?? 0);
  for (const edge of doc.links)
    for (const time of [edge.data.sent, edge.data.received])
      if (typeof time === 'number' && Number.isFinite(time)) end = Math.max(end, time);
  return end * 1.2;
}

export function timeX(width: number, time: number, span: number) {
  const margin = Math.min(0.2, width / 8);
  return margin + (time / span) * (width - 2 * margin);
}
