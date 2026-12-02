# 模型配置

模型分析为可选功能，不配置密钥也能浏览静态类图。复制根目录 `.env.example` 为 `.env`，填写 `DEEPSEEK_API_KEY` 并重启服务。进程环境变量优先于文件。

| 配置 | 默认值 | 用途 |
| --- | --- | --- |
| `UML_MODEL` | `deepseek-flash` | 模型名称 |
| `UML_API_BASE` | `https://api.deepseek.com` | OpenAI 兼容地址 |
| `UML_THINKING` | `disabled` | 思考模式，接受 `enabled` / `disabled` |
| `UML_MAX_REQUESTS` | `30` | 每次分析模型请求上限，前 28 次可分析，最后 2 次留给提交与校验修复 |
| `UML_MAX_TOOL_CALLS` | `20` | 实际工具执行上限，包含提交方案 |
| `UML_MAX_OUTPUT_TOKENS` | `12000` | 单次输出上限 |
| `UML_REQUEST_TIMEOUT` | `120` | 单次请求超时秒数 |
| `UML_MAX_SUMMARY_CHARS` | `100000` | 初始结构摘要字符上限 |
| `UML_MAX_TOOL_CHARS` | `16000` | 单次工具结果字符上限 |
| `UML_MAX_READ_CHARS` | `80000` | 累计工具读取字符上限 |

切换兼容服务可设置 `UML_API_KEY`，它优先于 `DEEPSEEK_API_KEY`。项目不会读取无关的 `OPENAI_API_KEY`；其他供应商的工具调用兼容性需要另行验证。

初始摘要优先包含模块、类、函数、签名、文档字符串和关系。完整摘要超出预算时，Python 和 Java 都改用模块或包级概览，保留所有目标、证据文件、代表性符号和跨模块依赖。概览仍超限时，发送只含必需信息的目标清单。只读工具仍可查看本次分析登记的提交和源码。

仅当必需的目标清单也超过上限时，才会在请求前停止。可以缩小源码范围或调整 `UML_MAX_SUMMARY_CHARS`。SDK 隐式重试关闭，默认最后两次模型请求留给方案提交与校验修复。轮次或字符上限不是费用上限，界面显示服务商返回的 token 用量；实际价格以服务商为准。

方案写入 `data/architecture.db`，密钥不进入数据库或前端状态。已保存方案与布局恢复不调用模型；普通测试使用模型替身。真实接口验证脚本会产生费用，不作为 README 安装验证步骤运行。

实现依据：[配置加载器](../backend/model_config.py)、[Agent](../backend/architecture_agent.py)。服务商说明：[DeepSeek 定价](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)、[工具调用](https://api-docs.deepseek.com/zh-cn/guides/tool_calls/)、[思考模式](https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/)。
