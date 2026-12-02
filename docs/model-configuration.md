# 模型配置

模型分析为可选功能，不配置密钥也能浏览静态类图。复制根目录 `.env.example` 为 `.env`，填写 `DEEPSEEK_API_KEY` 并重启服务。进程环境变量优先于文件。

| 配置 | 默认值 | 用途 |
| --- | --- | --- |
| `UML_MODEL` | `deepseek-flash` | 模型名称 |
| `UML_API_BASE` | `https://api.deepseek.com` | OpenAI 兼容地址 |
| `UML_THINKING` | `disabled` | 思考模式，接受 `enabled` / `disabled` |
| `UML_MAX_REQUESTS` | `6` | 每次分析模型请求上限，包含修复请求 |
| `UML_MAX_TOOL_CALLS` | `20` | 实际工具执行上限，包含提交方案 |
| `UML_MAX_OUTPUT_TOKENS` | `12000` | 单次输出上限 |
| `UML_REQUEST_TIMEOUT` | `120` | 单次请求超时秒数 |
| `UML_MAX_SUMMARY_CHARS` | `100000` | 初始结构摘要字符上限 |
| `UML_MAX_TOOL_CHARS` | `16000` | 单次工具结果字符上限 |
| `UML_MAX_READ_CHARS` | `80000` | 累计工具读取字符上限 |

切换兼容服务可设置 `UML_API_KEY`，它优先于 `DEEPSEEK_API_KEY`。项目不会读取无关的 `OPENAI_API_KEY`；其他供应商的工具调用兼容性需要另行验证。

初始摘要包含模块、类、函数、签名、文档字符串和关系。只读工具可查看模块详情、符号、搜索结果及源码片段；仅访问当前固定提交的已索引源码及白名单根目录 README/配置。

摘要超过上限会在请求前停止，需缩小源码范围。SDK 隐式重试关闭，默认最后两次模型请求留给方案提交与校验修复。轮次或字符上限不是费用上限，界面显示服务商返回的 token 用量；实际价格以服务商为准。

方案写入 `data/architecture.db`，密钥不进入数据库或前端状态。已保存方案与布局恢复不调用模型；普通测试使用模型替身。真实接口验证脚本会产生费用，不作为 README 安装验证步骤运行。

实现依据：[配置加载器](../backend/model_config.py)、[Agent](../backend/architecture_agent.py)。服务商说明：[DeepSeek 定价](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)、[工具调用](https://api-docs.deepseek.com/zh-cn/guides/tool_calls/)、[思考模式](https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/)。
