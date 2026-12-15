# 扩展三维图表

编辑器在 `src/studio/` 下。主入口只有两条路径。根页面进入欢迎页和编辑器，`/?workspace=project` 按需加载原项目分析视图。普通图表没有仓库、提交或模型账号依赖。

## 文档与变更

`diagram.ts` 的 `Diagram` 是文件与内存共用的格式，当前 `version` 为 1。尺寸和坐标顺序均为 X、Y、Z，Y 表示高度。图形以自身中心定位，端口以相对图形中心的局部坐标定位。连接的 `from`、`to` 使用图形 ID，可额外指定 `fromPort`、`toPort`。静态布线的 `route` 使用世界坐标。移动或缩放图形时清除相关静态路径，下次渲染重新连接端点。

- 图形、连接和文档都有独立的 `data`，只放 JSON 可序列化的业务字段。Three.js 对象、回调、令牌和后端会话不进入文档。
- `Editor.edit` 在文档副本上执行一次命令。拖动时只预览几何，松手提交一次。应用层的 `edit` 负责刷新场景和持久化。需要在展示模式下变化的临时状态应放在视口或单独的播放控制器中。
- `files.ts` 用 IndexedDB 保存草稿，Electron 通过受限 IPC 调用用户选择的文件。浏览器走上传和下载。新格式增加迁移入口时，应先处理版本，再交给 `parseDiagram` 校验。未知图元使用方块显示，类型及数据保留。
- `camera` 为可选的文档视角，只在执行“保存当前视角”后写入。浏览时旋转、缩放不会改变这个默认值。

## 新增模型算子

可以在单独模块调用 `registerShape` 并在应用初始化时引入它。注册应早于构造插入菜单和模板预览。以下是一个最小算子示例。

```ts
import * as THREE from 'three';
import { registerShape } from './catalog';

registerShape('model.conv2d', {
  category: '模型算子',
  title: '二维卷积',
  size: [2, 3, 3],
  color: '#3175ee',
  defaults: { kernel: '3 × 3', stride: '1' },
  fields: { kernel: '卷积核', stride: '步幅' },
  draw(node) {
    return new THREE.Mesh(
      new THREE.BoxGeometry(...node.size),
      new THREE.MeshStandardMaterial({ color: node.color }),
    );
  },
});
```

形状库、插入菜单、预览和文本属性字段都从定义生成。绘制函数返回以原点为中心的局部对象，外层统一处理位置、拾取和选择框。每个图元独立拥有几何、材质和贴图，替换或关闭时由 `scene.ts` 释放。专有连线可通过 `linkTypes` 增加样式。

## 增加导入器

参照 `project.ts` 实现 `Importer<T>`。输入是导入选项和取消信号，输出是完整的 `Promise<Diagram>`。在新菜单命令中收集输入，完成解析和布局后检查取消信号，最后调用 `open`。失败或取消时不要覆盖已有文档。

Git 导入器读取 HEAD，通过 ELK 生成初始路径，将类声明保留在图形的 `data.source`，将关系的来源证据保留在连接的 `data.evidence`。后续模型导入器可以直接构造算子、张量和端口，独立选择布局策略，无需创建模拟 Git 仓库。

## 多节点 GPU 事件

`events` 是预留的时间数据通道，支持指向图形或连接。以下代码展示从集群导入器关联一个通信区间的方式。

```ts
doc.data.timeUnit = 'us';
doc.events.push({
  track: 'node-1/gpu-3/stream-0',
  start: 120,
  end: 164,
  target: link.id,
  kind: 'all-reduce',
  data: { group: 'workers', bytes: 65536 },
});
```

同一文档使用同一时间基准。导入器负责时钟对齐和单位转换。删除目标图元时也删除相关事件，撤销时恢复。当前版本只负责读写、校验和关联，尚无轨道编辑器、自动采集或播放控制器。新增播放时可按轨道和时间建立索引，将活动目标集合传给渲染层，避免每帧写入编辑历史。

运行 `npm test` 检查文件往返、引用和撤销，运行 `npm run test:e2e -- studio.spec.js` 检查编辑、展示与文件操作。
