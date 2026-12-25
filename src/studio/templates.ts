import { blank, connect } from './diagram.ts';
import type { Diagram, Vec, Shape } from './diagram.ts';
import { createShape, palette } from './catalog.ts';
import { defaults, chartSize, type Chart } from './spatial/model.ts';

function network() {
  const doc = blank('卷积神经网络');
  const layers: [string, Vec, number][] = [
    ['输入', [0.4, 3.8, 3.8], 1],
    ['卷积 1', [1.9, 4.7, 4.7], 0],
    ['池化', [1.4, 3.3, 3.3], 1],
    ['卷积 2', [2, 3.6, 3.6], 2],
    ['全连接', [1.1, 2.3, 2.3], 0],
    ['输出', [0.65, 1.4, 1.4], 3],
  ];
  layers.forEach(([name, size, c], i) => {
    const node = createShape('tensor', [(i - 2.5) * 4, 0, 0], name);
    node.size = size;
    node.color = palette[c];
    node.data.dimensions = ['224 × 224 × 3', '224 × 224 × 64', '112 × 112 × 64', '112 × 112 × 128', '1024', '10'][
      i
    ];
    doc.shapes.push(node);
    if (i) connect(doc, doc.shapes[i - 1].id, node.id);
  });
  return doc;
}
function cluster() {
  const doc = blank('GPU 集群拓扑');
  const hub = createShape('switch', [0, 3, 0], '交换机');
  doc.shapes.push(hub);
  for (const x of [-5, 5])
    for (const z of [-3, 3]) {
      const rank = doc.shapes.length - 1;
      const node = createShape('server', [x, 0, z], 'GPU ' + rank);
      node.data.rank = String(rank);
      node.color = palette[x > 0 ? 0 : 1];
      doc.shapes.push(node);
      connect(doc, hub.id, node.id, 'line');
    }
  return doc;
}
function uml() {
  const doc = blank('订单系统类图');
  doc.mode = 'class';
  const add = (at: Vec, name: string, fields: string, methods: string, c: number): Shape => {
    const node = createShape('uml', at, name);
    node.data = { attributes: fields, methods };
    node.color = palette[c];
    doc.shapes.push(node);
    return node;
  };
  const order = add([0, 2, -3], 'Order', '+ id: int\n+ total: float', '+ checkout()', 0);
  const user = add([-4, 0, 4], 'Customer', '+ name: string', '+ placeOrder()', 1);
  const item = add([4, 0, 4], 'Product', '+ sku: string\n+ price: float', '+ inStock()', 2);
  connect(doc, user.id, order.id, 'references');
  connect(doc, order.id, item.id, 'references');
  return doc;
}
function spatial(title: string, type: Chart['type'], three = false) {
  return () => {
    const doc = blank(title),
      chart = defaults(type, three);
    const shape = createShape('spatial.' + type, [0, 0, 0], title);
    shape.data.chart = chart;
    shape.size = chartSize(chart);
    doc.shapes.push(shape);
    doc.view.grid = false;
    return doc;
  };
}
export const spatialTemplates = new Map<string, () => Diagram>([
  ['mesh3', spatial('32 卡三维并行', 'mesh', true)],
  ['mesh4', spatial('16 卡四维并行', 'mesh')],
  ['pipeline', spatial('GPipe 与 1F1B', 'pipeline')],
  ['streams', spatial('计算与通信重叠', 'streams')],
  ['ring', spatial('Ring All-Reduce', 'ring')],
  ['sync', spatial('慢卡与同步等待', 'sync')],
]);
export const templates = new Map<string, () => Diagram>([
  ['network', network],
  ['cluster', cluster],
  ['uml', uml],
  ...spatialTemplates,
]);
