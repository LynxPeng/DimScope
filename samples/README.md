# 样例项目

样例仅作为静态分析输入，不属于 DimScope 的实现代码，不需要安装或执行其代码。单独克隆，保留上游许可证及 Git 信息；样例目录已被本仓库忽略。

| 项目 | 上游 | 上游许可证 | 源码范围 |
| --- | --- | --- | --- |
| TinyDB | [msiemens/tinydb](https://github.com/msiemens/tinydb) | MIT | `tinydb` |
| Requests | [psf/requests](https://github.com/psf/requests) | Apache-2.0 | `src/requests` |

在 DimScope 根目录运行：

```powershell
git clone https://github.com/msiemens/tinydb.git samples/tinydb
git clone https://github.com/psf/requests.git samples/requests
.\start.ps1 -Repo './samples/requests' -Scope 'src/requests'
```

默认样例入口和“加载 TinyDB 样例”按钮使用 `samples/tinydb`。每次打开时读取当前分支 HEAD；没有版本快捷按钮或历史时间轴。

已验证快照如下。上游 HEAD 更新后，统计可能变化；表中的架构层由一次已确认的模型方案产生，不是硬编码结果。

| 项目 | 已验证提交 | 模块 / 类 / 关系 |
| --- | --- | --- |
| TinyDB | `811910ccf6eeb84a76bf5fdd8ce36800737edf22` | 10 模块 / 14 类；模型验证见记录 |
| Requests | `3c7baaa05ab4aa49cc819ce3a819d260de19c157` | 19 模块 / 52 类 / 94 条已解析关系 |

Requests 的已验证架构方案有 9 个职责层，其中 5 层包含类。未运行模型时使用模块依赖层，不能直接把依赖层数量与架构层数量比较。

详细记录：[架构验证](../docs/architecture-implementation.md)、[布局验证](../docs/elk-layout-progress.md)。本地验证截图与报告默认写入不提交的 `artifacts/`；README 展示资产位于 `docs/images/`。
