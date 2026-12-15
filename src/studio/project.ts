import type { Graph, Repo, LanguageChoice } from '../types.ts';
import type { Point } from '../layout.ts';
import { edgeKey } from '../elk-layout.ts';
import { getLayout } from '../layout-client';
import { blank, connect, makeShape } from './diagram.ts';
import type { Importer, Vec } from './diagram.ts';
import { palette } from './catalog.ts';

export type Project = { path: string; scope: string; language: LanguageChoice };
async function api<T>(url: string, signal: AbortSignal, body?: Project): Promise<T> {
  const response = await fetch(url, {
    signal,
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || '读取项目失败');
  return result;
}
export const samplePath = async (signal: AbortSignal) =>
  (await api<{ samplePath: string }>('/api/config', signal)).samplePath;

export const projectImporter: Importer<Project> = {
  name: 'Git 项目',
  async load(options, signal) {
    const repo = await api<Repo>('/api/open', signal, options);
    const graph = await api<Graph>(
      '/api/graph?repo=' + encodeURIComponent(repo.id) + '&sha=' + repo.head,
      signal,
    );
    if (!graph.nodes.length) throw Error('没有可导入的类，请检查源码目录和语言。');
    const { layout } = await getLayout(JSON.stringify([repo.path, repo.scope, repo.language]), graph, 'elk');
    signal.throwIfAborted();
    const doc = blank(repo.name + ' 类图');
    doc.data = {
      project: { path: repo.path, scope: repo.scope, language: repo.language },
      commit: graph.commit,
      diagnostics: graph.diagnostics,
    };
    // Separate the layer footprints in plan view as well as in elevation.
    const offsets = new Map<string, number>();
    let front = 0;
    for (const board of [...layout.boards].sort((a, b) => a.layer - b.layer)) {
      const shift = front - board.depth / 2 - board.z;
      for (const id of board.ids) offsets.set(id, shift);
      front -= board.depth + 2;
    }
    const xyz = (p: Point, id: string): Vec => [p.x, p.y, p.z + (offsets.get(id) ?? 0)];
    const ids = new Map<string, string>();
    for (const n of graph.nodes) {
      const shape = makeShape(
        'uml',
        n.name,
        xyz(layout.positions.get(n.id)!, n.id),
        [6.4, 0.24, 4],
        palette[n.layer % palette.length],
        {
          module: n.module,
          attributes: n.attributes
            .map((a) => (a.visibility || '') + ' ' + a.name + (a.type ? ': ' + a.type : ''))
            .join('\n'),
          methods: n.methods.map((m) => (m.visibility || '') + ' ' + m.signature).join('\n'),
          source: n,
        },
      );
      ids.set(n.id, shape.id);
      doc.shapes.push(shape);
    }
    for (const e of graph.edges) {
      const edge = connect(
        doc,
        ids.get(e.source)!,
        ids.get(e.target)!,
        e.kind,
        e.kind === 'references' ? '#63799d' : '#2776c4',
      );
      edge.data = { evidence: e.evidence };
      const points = layout.routes.get(edgeKey(e));
      if (points)
        edge.route = points.map((p, i) =>
          xyz({ ...p, y: p.y + 0.15 }, i === points.length - 1 ? e.target : e.source),
        );
    }
    return doc;
  },
};
