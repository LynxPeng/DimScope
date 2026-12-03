<div align="center">

# DimScope

**把 Python 和 Java 项目展开成可浏览的三维 UML 类图。**

看清类之间的关系，沿着模块依赖与架构职责理解项目。

[![Version](https://img.shields.io/badge/version-0.1.0-177f91?style=flat-square)](package.json) [![Python](https://img.shields.io/badge/Python-3.12-177f91?style=flat-square)](environment.yml) [![Node.js](https://img.shields.io/badge/Node.js-24-177f91?style=flat-square)](package.json)

</div>

[快速启动](#快速启动) · [如何看图](#如何看图) · [模型分层](#可选模型架构分层) · [开发与检查](#开发与检查)

![Requests 项目的三维类图：模块在不同高度展开，跨层关系直接连接类框](docs/images/overview.png)

*真实运行界面：Requests 的 52 个类、94 条已解析关系。截图使用已确认的模型架构方案；首次启动会先显示模块依赖分层。*

DimScope 是面向开发者的本地可视化工具。它从 Git 提交中的 Python 或 Java 源码提取类型、成员和关系，再用 Three.js 展示。ELK.js 负责平面内的自动排布与正交连线，模型分析可选。

项目默认打开当前分支的 **HEAD**。点击“提交历史”可浏览本地仓库中的分支、标签及合并，类图始终对应选中的提交。项目只读取 Git 对象，工作区的未提交改动不会进入图中。

## 能做什么

| 能力 | 使用方式 |
| --- | --- |
| 三维总览 | 高度表达模块依赖层次，或确认后的架构职责；跨层关系直接相连 |
| 提交历史 | 从提交树选择分支或合并提交，浏览当时的类和关系，各版本共享已保存的架构归属 |
| 平面阅读 | 默认水平类框，同模块的类在同一平面，选择单层可按二维 UML 阅读 |
| 类检查器 | 搜索、选择和聚焦类，查看完整成员、关系方向及源码位置 |
| 自动排布 | ELK 在 Worker 中排布类框和端口，同层模块或包按关系数量靠拢，跨包路径绕开其他包框 |
| 固定布局 | 缓存坐标和路径；刷新、筛选、缩放和方向切换不反复计算 |
| 可选架构分析 | LangGraph 按需读取源码，生成整套模块分层方案，预览确认后应用 |
| 演化城市 | 顶栏「演化城市」切换代码城市视图：建筑=类、街区=包/模块，时间线播放提交演化，颜色/线框/透明表达时间维 |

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

打开 Java 仓库时，语言选 **Java**，源码目录可填 `src/main/java`、某个子项目的源码目录，或留空扫描整个仓库。单一语言的仓库可以使用“自动检测”；同一范围包含 Python 和 Java 时，可切换语言分别查看，它们各自保存分层。Java 项目的历史浏览不需要安装 JDK、运行 Maven 或运行 Gradle。

```powershell
.\start.ps1 -Repo 'D:\Projects\my-java-project' -Scope 'src/main/java' -Language java
```

服务在当前终端运行，按 `Ctrl+C` 停止。端口已占用时使用 `-Port 8766`，不自动打开浏览器使用 `-NoBrowser`。如 PowerShell 策略限制脚本，可直接运行相同后端入口：

```powershell
.\.conda\python.exe -m backend.server --repo ./samples/requests --scope src/requests --port 8765 --open
```

## 如何看图

![Requests 的 L3 单层类图：异常继承体系、认证模块和 Cookie 模块在同一平面展开](docs/images/layer.png)

*单层视图适合追踪继承和模块内部关系。类框成员可通过缩放、聚焦或右侧检查器阅读全文。*

- **旋转与缩放**：拖动旋转、滚轮缩放、右键平移；“恢复全图”回到总览。
- **双击聚焦**：在画布中双击平面或类框，只显示所属层并调整视角。双击画布空白处恢复所有层和总览视角。两种操作都会取消当前类的选中状态。
- **查看历史**：点击顶栏“提交历史”，选择一条提交即可切换。用“加载更早提交”继续翻页，用“刷新提交树”读取更新的本地分支和标签。浅克隆只显示本地已有的历史。如果旧提交没有当前配置的源码目录，可以调整范围后重新打开。
- **悬停突出一层**：鼠标指向平面或类框时，淡化其他层及跨层连线，移开后恢复原有明暗。旋转拖动时，以及相机视线与垂直向下方向的夹角不超过 30° 时，暂停悬停高亮。悬停只影响明暗。
- **选择层级范围**：拖动选择条的两个端点，显示区间内的平面；松手后调整视野。点击 `L…` 刻度只看一层，“恢复全图”恢复全部层。筛选与悬停的显示、隐藏和明暗变化均采用约 120 毫秒的淡入淡出；快速切换时从当前透明度继续过渡。支持 Tab 聚焦端点、方向键逐层调整、Home/End 跳到允许的边界；水平模式下可切换俯视图。
- **查看一个类**：搜索类名或模块名（快捷键 `/`），点击结果查看详情，使用“聚焦此类”放大；检查器的“取消选择”清除选中状态。
- **选择包布局**：默认开启“平面力导向”，同层的 Java 包或 Python 模块按已解析的跨包类关系在平面上靠拢。“空间力导向”也考虑跨层关系，让各包在所属层的高度带内沿三轴移动。两种力导向互斥，再次点击当前按钮会使用基础 ELK 排布。三种布局各自缓存。
- **辨认关系**：紫色实线及空心三角指向基类；Java 接口实现用紫色虚线及空心三角指向接口；青色虚线指向引用目标。可筛选关系类型，或只显示所选类及邻居。
- **理解空层**：模型可以为没有类的模块分配职责层。这些层保留在架构面板中，点击可阅读模块归属，不绘制空类图平面。

“父类在上”是布局偏好。继承链跨模块往返时，模块边界约束可能导致例外；层提示会显示例外数量，继承方向以箭头为准。一般图不保证完全没有交叉线。

首次打开没有架构方案的项目时，DimScope 会保存当前 HEAD 的依赖分层作为初始基准。类以模块名和限定名为身份，跨分支、删除后同名重建时仍复用归属。类改名或迁移模块会产生新身份。新类优先继承已分层模块，未知归属进入“待分层区”，可以继续查看类及其真实连线。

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

1. 点击“分析架构”。初始发送本地生成的结构摘要。完整摘要超出预算时，会发送模块或包级概览，保留所有待分层的目标和证据文件。
2. 模型通过只读工具查看必要的模块详情、符号或源码片段。
3. 预览完整方案，查看层名称、职责、归属理由和源码证据。
4. 整套“应用方案”或“放弃方案”；所有模块必须确定归属后才允许应用，首版不提供逐模块手动调整。

应用后的方案保存在 `data/architecture.db`，同一个项目和源码范围的历史提交共用当前基准。待分层模块可通过“补充分层”进入已有层，也可经确认新增架构层。补充保留已有类的归属，新增层可插入已有层之间，后续层号顺延。

“重新分析架构”会一并考虑已登记的历史模块和类，确认后将新基准用于整个历史。预览中的源码证据带有提交 SHA。切换历史、恢复布局或重试显示已保存方案均无需再次调用模型。

密钥只在后端读取，不回传浏览器、不写入方案数据库；`.env` 和 `data/` 均被 Git 忽略。请求、工具和文本预算等配置见 [模型配置](docs/model-configuration.md)。

## 系统结构

```mermaid
flowchart LR
    Git[所选 Git 提交] --> AST[Python / Java 静态解析与结构摘要]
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
| `backend/analyzer.py`、`backend/java_analyzer.py`、`backend/repository.py` | Python / Java 静态提取、Git 对象读取、模块或包的依赖分层 |
| `backend/architecture_*.py` | 源码摘要、模型工具循环、方案校验、后台任务、SQLite 存储 |
| `backend/server.py` | 本地 API 与构建产物服务 |
| `src/elk-layout.ts`、`src/layout-*.ts` | ELK 适配、Worker、缓存与显示几何 |
| `src/scene.ts` | Three.js 渲染、拾取、相机及过滤 |
| `src/city/` | 演化城市视图：时间线城市引擎、控制面板与时间线（`scene.ts`、`view.ts`、`city.css`） |
| `backend/city_timeline.py` | 按提交读取 Git 对象，生成城市时间线（类度量、增删改事件、churn） |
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

## 演化城市（代码城市 + 时间维）

顶栏「演化城市」按钮在类图与城市视图之间切换。城市视图把同一份提交历史投影为夜景代码城市：
建筑=类/接口/枚举，街区=包/模块（同组共面），楼高=所选度量随时间帧生长或坍缩，底面积取历史峰值保持位置稳定。
时间维在同一视图内用颜色/线框/透明表达：修改新近度热→冷、累计变更频率、类型、街区、对比基准 Δ（钉住任一帧做双时点对比）；
紫色线框=尚未诞生、红色半透明残影=已拆除；光柱与地面环=当前提交的新增/修改/删除事件。

底部时间线支持播放/暂停/单步/循环/0.5–4× 速/拖拽滑杆（刻度高度=churn、颜色=主导事件），并与提交树双向同步：
树中选提交会定位城市帧，城市播放会高亮树中提交。右侧控制面板实时调节颜色语义、新近窗口、幽灵透明度、楼高/底面映射、
高度倍率、街区间距、辉光、夜雾、关系连线、标签、环游与粒子；点击建筑打开详情抽屉（度量条、全时间线 sparkline、可点击跳帧的演化事件）。

数据由 `GET /api/city-timeline?repo=<会话>&sample=<0|20|40>` 实时生成（`backend/city_timeline.py` 复用 `Repository` 按 SHA 读 blob，不 checkout），
会话内按 HEAD+采样缓存。城市视图不改动类图路径与架构基准。

## 当前边界

- Python 支持类、方法、属性、继承、类型注解及明确的类引用。Java 按 `package` 分组，支持类、接口、枚举、record、注解类型、成员嵌套类型、显式构造器、字段、方法、`extends`、`implements` 和可在所选源码内解析的类型引用。
- Java 以 UTF-8 读取源码，使用 [Tree-sitter Java](https://github.com/tree-sitter/tree-sitter-java) 静态解析；第三方库、编译期生成的成员、局部和匿名类、运行时调用和反射不在首版解析范围内。
- 外部基类、无法静态确定的引用等会列入解析提示。图中的关系数量表示已解析关系，不代表所有运行时关系。
- 默认跳过测试、文档、虚拟环境及构建目录。限制为 600 个类型、1500 个源文件、单文件 2 MB、总源码 25 MB。
- 本地单进程服务一次只分析一个项目。服务重启保留方案，未结束任务标为中断，不做断点续跑。
- 本版是源码运行的本地 Demo，服务仅监听回环地址；没有托管演示、安装包或多人部署方案。

实现与验收记录：[架构分层](docs/architecture-implementation.md) · [ELK 布局](docs/elk-layout-progress.md)。这些文件记录各阶段的快照，当前使用方式以本 README 为准。
