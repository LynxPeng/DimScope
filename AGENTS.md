# DimScope 协作指南

本文件适用于整个仓库。修改前先阅读 README 和相关模块；保持现有工作区中的用户改动，不通过重置、清理或重建仓库丢弃它们。

## 产品范围

- 本地开发者工具：从 Python 或 Java Git 仓库的提交树选择提交，查看对应的类型、成员和关系及可交互三维 UML 类图。
- 读取本地分支、远程跟踪引用、标签与 HEAD 可达的提交，保留真实父节点。仓库与源码范围共用活动层级基准，提交内容仍按 SHA 读取。
- 默认水平类框；模块归属决定高度，同模块的类在同一平面。层内 ELK 正交路径，跨层直接连接类框。
- LangGraph 架构分析是用户主动触发的可选功能。模型从结构摘要开始、按需读取源码；完整方案预览后整套接受或放弃，不自动应用。
- 保留 AST 关系及证据；模型分层不得增删关系。无法确定的结构应呈现解析提示，不猜测为确定边。

## 环境与命令

项目 Python 使用仓库内 `.conda`，已有环境必须复用；不存在时按 `environment.yml` 创建 Python 3.12 环境。不要使用系统 Python、全局 Conda 或其他项目环境运行本项目及安装其依赖。

```powershell
conda create --prefix ./.conda --override-channels -c conda-forge python=3.12 -y
.\.conda\python.exe -m pip install -r requirements.txt
npm ci
```

Windows 项目 Python 为 `.\.conda\python.exe`；其他平台对应 `.conda/bin/python`。Node.js 使用 24，依赖以 `package-lock.json` 为准。纯系统命令不需要激活环境。临时辅助任务遵循用户全局约定，使用全局 Conda `Codex`，不往项目依赖里加入无关工具。

常用检查：

```powershell
.\.conda\python.exe -m unittest discover -s tests -v
npm test
npm run build
# 本机 Chrome、样例和 8765 后端就绪后
npm run test:e2e
```

`start.ps1` 服务于生产构建 `dist`；修改前端后需要 `npm run build`。开发热更新使用 `npm run dev`，其 API 代理依赖 8765 后端。避免占用或终止用户已有服务；临时服务选择空闲端口，并只清理自己启动的进程。

## 代码分工

- `backend/analyzer.py`、`backend/java_analyzer.py`：Python AST、Java Tree-sitter、符号解析与共享依赖分层。Java 以包为分组，继承与接口实现分别保留；混合仓库按源码语言隔离分层。
- `backend/repository.py`：Git 对象、固定提交与源码范围；不要执行目标项目代码或 checkout 用户仓库。
- `backend/architecture_source.py`：结构摘要与四个只读源码工具，保持范围与预算约束。
- `backend/architecture_models.py`：方案契约及所有模块唯一归属校验。
- `backend/architecture_agent.py`、`architecture_jobs.py`：LangGraph 模型循环、调用预算、后台任务与进度。
- `backend/architecture_store.py`：SQLite、草稿与已应用方案、事务和恢复。
- `backend/history_store.py`、`backend/history_analysis.py`：共享层级基准、历史类登记、分析目标与证据来源。
- `backend/server.py`：HTTP API、会话及静态资源。
- `src/architecture-data.ts`：架构层到图的纯投影；不改变类关系。
- `src/elk-layout.ts`：ELK 容器、端口、方向与坐标适配。
- `src/layout-cache.ts`、`layout-client.ts`：结构指纹、缓存校验、IndexedDB 与 Worker 生命周期。
- `src/layout-display.ts`、`scene.ts`：显示几何、Three.js 对象、相机、拾取与过滤。
- `src/main.ts`、`architecture.ts`、`history.ts`：提交树、界面状态、异步代次、预览和显示恢复。

## 必须保持的行为

1. 默认显示打开项目时的 HEAD。历史提交从 Git 对象读取，未提交文件不进入分析，不自动拉取远程、切分支或修改目标仓库。
2. 旧项目请求、旧布局或旧模型任务的异步结果不能覆盖当前项目。加载失败应保留上次成功视图。
3. 本次分析的目标模块必须全部获得合法且唯一的归属后才能应用。补充方案保留既有归属，整体替换在事务中切换基准。历史证据必须带来源 SHA。无类模块可参与架构分析，类图只绘制实际存在的类。
4. 区分方案已写入数据库与视图切换成功；布局失败可以重试显示已保存方案，不再问模型。
5. 布局结果包括节点、模块边界和完整路径。筛选、选中、方向切换、相机与窗口变化不调用布局器。
6. 缓存键基于规范化项目路径/范围、图结构、层归属、类框尺寸与算法配置，不能使用临时 API 会话 ID。修改未纳入指纹的布局逻辑时，递增 `LAYOUT_SIGNATURE` 的适配器版本。
7. 正交路由与 UML 箭头方向均需保留；模块约束造成父类上下顺序例外时如实提示，不改继承语义。
8. 释放替换场景的 GPU 资源、完成或失败的 Worker，并保留布局超时与缓存失效恢复。

## 验证与文档

- 根据变更运行相关测试；结构解析、缓存和异步故障应有能复现真实边界的回归用例。纯文案或低影响可逆修改无需编造实现镜像测试。
- `npm run build` 包含 TypeScript 检查。UI 变更需要浏览器验证，注明所测范围；不要从一份截图推断所有平台或规模的性能。
- 普通单元/浏览器测试不调用真实模型。`scripts/check-model.py` 与 `scripts/analyze-project.py` 有真实 API 费用，只用于用户要求的模型验证或分析。
- 更新影响安装、配置、交互或缓存规则的 README。`docs/` 中的历史验收是快照，不覆盖最新代码和 README。
- 截图使用真实界面，发布前去除本机路径、密钥和私有代码；用仓库内相对链接引用资产。

## 提交边界

不要提交 `.env`、凭据、`.conda/`、`node_modules/`、`dist/`、`data/`、日志、`artifacts/` 或样例仓库的嵌套 `.git`。仅提交空值配置示例 `.env.example`；样例从各自上游克隆并保留其许可证。

提交前检查暂存内容和忽略规则。不要自动给项目添加许可证、发布版本或变更公开性；按照用户本次授权执行这些操作。不要在输出中展示凭据值。
