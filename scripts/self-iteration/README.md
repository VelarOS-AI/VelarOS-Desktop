# Self Iteration Scripts

这组脚本是“外部 AI 监督 VelarOS 内部 AI”的本地控制面。不要把所有逻辑继续堆进单个入口文件，新增能力按下面边界放置。

## 入口职责

| 文件 | 职责 |
| --- | --- |
| `task-client.mjs` | 人类 / 外部 AI CLI 入口：提交任务、观察、repair、追加消息、授权、质量验证、promotion 控制。 |
| `task-tools.mjs` | MCP 风格工具目录和工具调用适配层：把稳定工具名映射到 `task-client` 能力。 |
| `task-server.mjs` | 独立 HTTP artifact gateway：无 app 主进程时生成 plan / dispatch / run / status。 |
| `task-gateway.mjs` | artifact 写入、计划、dispatch prompt 和本地任务状态组装。 |
| `task-schema.mjs` | 外部 AI 可读的 request / status / tool / supervisor schema。 |

## 共享层

`lib/` 只放无业务状态的基础设施：

- `client-options.mjs`：CLI / MCP 共用的 gateway、profile、poll、quality、supervisor option 默认值与校验。
- `arg-parser.mjs`：CLI flag 声明式解析；新增参数时补 flag spec，不在入口里追加 `else if` 链。
- `http-json.mjs`：JSON HTTP client/server 小工具、body 限制和 child JSON 解析。
- `runtime-utils.mjs`：JSON 文件读取、object 校验、`toOptional` 和 undefined 字段清理。

后续新增命令时，优先复用 `client-options.mjs`，不要在 `task-tools.mjs` 重新拼一份 options；新增 MCP 工具时，优先补 `ToolNames`、`CommandByToolName` 和 `ToolCallHandlers` 三处映射；新增 HTTP route 时补 `task-server.mjs` 的 `Routes` 表，不在 `handleRequest` 里追加 pathname 判断。
