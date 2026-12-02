<div align="center">

# DimScope

**把 Python 项目展开成可浏览的三维 UML 类图。**

看清类之间的关系，沿着模块依赖与架构职责理解项目。

[![Version](https://img.shields.io/badge/version-0.1.0-177f91?style=flat-square)](package.json) [![Python](https://img.shields.io/badge/Python-3.12-177f91?style=flat-square)](environment.yml) [![Node.js](https://img.shields.io/badge/Node.js-24-177f91?style=flat-square)](package.json)

</div>

[快速启动](#快速启动) · [如何看图](#如何看图) · [模型分层](#可选模型架构分层) · [开发与检查](#开发与检查)

![Requests 项目的三维类图：模块在不同高度展开，跨层关系直接连接类框](docs/images/overview.png)

*真实运行界面：Requests 的 52 个类、94 条已解析关系。截图使用已确认的模型架构方案；首次启动会先显示模块依赖分层。*

DimScope 是面向开发者的本地可视化工具：读取 Git 仓库当前分支的 **HEAD**，从 Python AST 提取类、成员、继承和引用关系，再用 Three.js 展示。ELK.js 负责平面内的自动排布与正交连线；模型分析是可选步骤，不配置密钥也能看类图。

**当前是初版 Demo。** 支持 Python 项目和当前提交，尚未提供 Git 历史时间轴。项目不执行被分析仓库的代码，未提交改动不会进入图中。

## 能做什么

| 能力 | 使用方式 |
| --- | --- |
| 三维总览 | 高度表达模块依赖层次，或确认后的架构职责；跨层关系直接相连 |
| 平面阅读 | 默认水平类框，同模块的类在同一平面，选择单层可按二维 UML 阅读 |
| 类检查器 | 搜索、选择和聚焦类，查看完整成员、关系方向及源码位置 |
| 自动排布 | 模块分组、继承优先、正交连线与类框避让，在 Worker 中计算 |
| 固定布局 | 缓存坐标和路径；刷新、筛选、缩放和方向切换不反复计算 |
| 可选架构分析 | LangGraph 按需读取源码，生成整套模块分层方案，预览确认后应用 |

## 快速启动

以下路径已在 **Windows / PowerShell** 验证。准备 Git、Conda、Node.js 24，以及支持 WebGL 2 的浏览器。本机验证版本为 Python 3.12.16、Node.js 24.16.0；Python 环境建在项目内。

### 1. 获取代码并安装依赖

```powershell
git clone https://github.com/LynxPeng/DimScope.git
cd DimScope

conda create --prefix ./.conda --override-channels -c conda-forge python=3.12 -y
.\.conda\python.exe -m pip install -r requirements.txt
npm ci
```

### 2. 获取样例并构建

样例单独从上游克隆，不包含在本仓库中，也不需要安装样例的 Python 依赖。

```powershell
git clone https://github.com/msiemens/tinydb.git samples/tinydb
git clone https://github.com/psf/requests.git samples/requests
npm run build
```

### 3. 启动并打开项目

```powershell
.\start.ps1 -Repo '.\samples\requests' -Scope 'src/requests'
```

浏览器会打开 **[http://127.0.0.1:8765](http://127.0.0.1:8765)**。看到 Requests 类图、类与关系数量，并能搜索 `Response` 后查看其方法，即完成首次运行。样例上游更新后，节点数量可能变化。

页面顶部可填写其他本地 **Git 仓库根目录的绝对路径**，并用“源码目录”限制分析范围，例如 `src/mypackage`。点击“加载 TinyDB 样例”可切换到更小的项目。

服务在当前终端运行，按 `Ctrl+C` 停止。端口已占用时使用 `-Port 8766`，不自动打开浏览器使用 `-NoBrowser`。如 PowerShell 策略限制脚本，可直接运行相同后端入口：

```powershell
.\.conda\python.exe -m backend.server --repo ./samples/requests --scope src/requests --port 8765 --open
```

## 如何看图

![Requests 的 L3 单层类图：异常继承体系、认证模块和 Cookie 模块在同一平面展开](docs/images/layer.png)

*单层视图适合追踪继承和模块内部关系。类框成员可通过缩放、聚焦或右侧检查器阅读全文。*

- **旋转与缩放**：拖动旋转、滚轮缩放、右键平移；“恢复全图”回到总览。
- **只读一层**：使用层选择器；水平模式下可切换俯视图。
- **查看一个类**：搜索类名或模块名（快捷键 `/`），点击结果查看详情，使用“聚焦此类”放大；检查器的“取消选择”清除选中状态。
- **辨认关系**：紫色实线及空心三角指向基类；青色虚线指向引用目标。可隐藏某类关系，或只显示所选类及邻居。
- **理解空层**：模型可以为没有类的模块分配职责层。这些层保留在架构面板中，点击可阅读模块归属，不绘制空类图平面。

“父类在上”是布局偏好。继承链跨模块往返时，模块边界约束可能导致例外；层提示会显示例外数量，继承方向以箭头为准。一般图不保证完全没有交叉线。

### 一次布局，后续复用

类坐标、模块边界、平面尺寸和完整连线路径保存到浏览器 IndexedDB，保留最近写入的 24 份布局。

| 操作或变化 | 布局行为 |
| --- | --- |
| 刷新、重新打开同一项目与范围 | 直接恢复缓存 |
| 搜索、选择、隐藏关系、切层、切方向、相机或窗口变化 | 复用固定几何 |
| 只改代码正文，类、关系和归属不变 | 继续复用 |
| 增删类或关系、改变模块或层归属 | 重新计算 |
| 类框尺寸、算法版本或布局参数变化 | 重新计算 |

缓存属于当前浏览器和服务地址；清理站点数据、更换浏览器或端口后可能需要重算。缓存损坏会自动重算；存储不可用仍可看图，并在底部提示。布局计算不调用模型。

## 可选：模型架构分层

配置模型后，DimScope 可以从系统职责角度组织模块。当前默认使用 **deepseek-flash**，通过 OpenAI 兼容接口调用；接入由 LangGraph 管理。

**点击“分析架构”会向配置的模型服务发送项目结构摘要，以及工具按需读取的源码片段，并产生服务商计费。** 不会在打开项目时自动发起模型分析。

```powershell
Copy-Item .env.example .env
```

在本地 `.env` 中填写 `DEEPSEEK_API_KEY`，重启服务，再按以下流程操作：

1. 点击“分析架构”。初始发送本地生成的模块、类、函数、签名、文档字符串与关系摘要。
2. 模型通过只读工具查看必要的模块详情、符号或源码片段。
3. 预览完整方案，查看层名称、职责、归属理由和源码证据。
4. 整套“应用方案”或“放弃方案”；所有模块必须确定归属后才允许应用，首版不提供逐模块手动调整。

应用后的方案保存在 `data/architecture.db`。重新打开相同输入、恢复布局或重试显示已保存方案，都不再调用模型。代码变化后需手动重新分析；新完整草稿不会自动替换正在使用的方案。

密钥只在后端读取，不回传浏览器、不写入方案数据库；`.env` 和 `data/` 均被 Git 忽略。请求、工具和文本预算等配置见 [模型配置](docs/model-configuration.md)。

## 系统结构

```mermaid
flowchart LR
    Git[本地 Git HEAD] --> AST[Python AST 与结构摘要]
    AST --> Graph[类与关系图]
    AST --> Agent[可选 LangGraph 架构分析]
    Agent --> Preview[预览与整套确认]
    Preview --> DB[(SQLite 架构方案)]
    DB --> Graph
    Graph --> Layout[ELK.js Worker]
    Layout <--> Cache[(IndexedDB 布局缓存)]
    Layout --> View[Three.js 场景与检查器]
```

| 目录 / 文件 | 职责 |
| --- | --- |
| `backend/analyzer.py`、`backend/repository.py` | 静态提取、Git 对象读取、模块依赖分层 |
| `backend/architecture_*.py` | 源码摘要、模型工具循环、方案校验、后台任务、SQLite 存储 |
| `backend/server.py` | 本地 API 与构建产物服务 |
| `src/elk-layout.ts`、`src/layout-*.ts` | ELK 适配、Worker、缓存与显示几何 |
| `src/scene.ts` | Three.js 渲染、拾取、相机及过滤 |
| `src/architecture.ts`、`src/main.ts` | 架构预览、状态管理与应用界面 |
| `tests/`、`e2e/` | Python、Node 与浏览器回归测试 |

模型只调整模块所属层，不生成、删除或改写静态分析得到的类关系。

## 开发与检查

在项目根目录运行：

```powershell
.\.conda\python.exe -m unittest discover -s tests -v
npm test
npm run build
```

浏览器测试需要本机 Chrome、两个已克隆的样例，以及在另一个终端运行的 8765 服务：

```powershell
# 终端一
.\start.ps1 -Repo '.\samples\requests' -Scope 'src/requests' -NoBrowser

# 终端二
npm run test:e2e
```

标准浏览器测试替换模型接口，不产生模型费用。`scripts/check-model.py` 和 `scripts/analyze-project.py` 会真实调用配置的模型服务，不属于普通回归命令。

前端开发时，保持后端运行并执行 `npm run dev`，使用 Vite 输出的地址访问；`/api` 代理到 `127.0.0.1:8765`。协作约定与目录职责见 [AGENTS.md](AGENTS.md)，样例来源见 [samples/README.md](samples/README.md)。

## 当前边界

- 分析 Python 静态结构；嵌套类平铺，支持方法、属性、继承、类型注解及明确的类引用。反射、动态工厂、运行时修改和部分导入不保证解析；不推断 UML 组合关系。
- 外部基类、无法静态确定的引用等会列入解析提示。图中的关系数量表示已解析关系，不代表所有运行时关系。
- 默认跳过测试、文档、虚拟环境及构建目录；限制为 600 类、1500 个 Python 文件、单文件 2 MB、总源码 25 MB。
- 本地单进程服务一次只分析一个项目。服务重启保留方案，未结束任务标为中断，不做断点续跑。
- 本版是源码运行的本地 Demo，服务仅监听回环地址；没有托管演示、安装包或多人部署方案。

实现与验收记录：[架构分层](docs/architecture-implementation.md) · [ELK 布局](docs/elk-layout-progress.md)。这些文件记录各阶段的快照，当前使用方式以本 README 为准。
