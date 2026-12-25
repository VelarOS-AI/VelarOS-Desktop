# VelarOS MCP 服务

Desktop 作为 MCP 服务端运行。本机的 Agent 或其他 MCP 客户端可以发现和调用用户授权的工具。编写侧栏页面或聊天动作的开发者请参阅 [Feature 开发者接口](features.md#开发者接入)。安装本地 Feature 无需开启 MCP 服务。

## 连接

1. 在「设置 → 能力」中启用「MCP 服务」。Lite 和 Pro 首次安装时都默认关闭。
2. 登录后打开该卡片的「管理应用授权」，复制 MCP 地址。默认地址为 `http://127.0.0.1:48742/mcp`。
3. 为每个客户端分别填写应用 ID 和名称，选择操作和资源并签发令牌。例如，只想让启动器打开聊天时，勾选「打开聊天或设置页面」即可。令牌只展示一次。
4. 在客户端选择 [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)，填入复制的地址。通过客户端的密钥配置为每个请求添加 `Authorization: Bearer <token>`。不要将令牌写入 URL、对话或仓库。只支持 stdio 的客户端无法直接连接。
5. 客户端初始化后使用 `tools/list` 查看可用工具。修改权限或启停 Feature 后重新获取列表。执行时服务端始终复核当前授权。

服务使用独立的 Feature ID `mcp-server` 和授权文件 `mcp-grants.json`。旧的启用偏好、令牌和 `/v1` 路由不再使用。调试 Hooks 有独立的凭据与端点。

## 工具

| 工具 | 授权 | 参数和效果 |
| --- | --- | --- |
| `velaros_capabilities` | `capabilities:read` | `{}`，返回 `capabilities`，包含获准工具的 `tool`、`feature`、`scope` 和可枚举的授权资源 `options` |
| `velaros_focus_window` | `windows:focus` | `{"page":"chat"}` 或 `{"page":"settings"}`，前置主窗口并切换到指定页面 |
| `velaros_list_tasks` | `tasks:read` | `{}`，仅返回授权任务的 `id`、`name`、`enabled`、`readiness`、`nextAt` |
| `velaros_pause_task` | `tasks:pause` | `{"id":"任务 UUID"}`，暂停授权计划，重复暂停保持相同状态 |
| `velaros_invoke_feature` | `feature-operations:invoke` | `{"id":"已授权操作 ID","input":{...}}`，在隔离环境中运行受控作者包声明的纯操作。无参数操作传 `null` 作为 `input` |

计划任务读取与暂停分别授权，还需选定任务 ID 或显式允许现有和未来的全部计划。停用定时任务时，两个工具都会从工具列表和授权编辑器中消失。现有授权可查看或撤销，编辑其他权限不会改变停用项的授权。作者操作需逐项授权。客户端可通过 `velaros_capabilities` 读取相应 `options[].id`，直接使用其值即可。作者包重装或升级后需要重新选择操作。

下面是完成初始化后，客户端发送的 [MCP 工具调用](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) 示例。

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "velaros_focus_window",
    "arguments": { "page": "chat" }
  }
}
```

工具结果是 `content[0].text` 中的 JSON 文本。打开页面和暂停成功返回 `{"ok":true}`。先检查 JSON-RPC 错误和 `isError` 再读取成功结果。工具不可用或未授权时可能返回 `-32602`，资源拒绝或输入校验失败时工具返回 `isError: true` 和错误码。客户端应重新发现工具或请求用户调整授权。

## 运行边界

监听器只绑定 IPv4 回环地址，验证请求来源和 Host，拒绝浏览器来源请求。只接受 `POST /mcp` 单条 JSON 消息，使用无状态 HTTP 请求及 JSON 响应，不提供独立 SSE 订阅。请求头须包含 `Content-Type: application/json` 和 `Accept: application/json, text/event-stream`。消息体最多 65,536 字节。无有效凭据返回 HTTP 401。

应用授权绑定当前账号、登录会话族和数据根。磁盘只保存令牌摘要。轮换、撤销或退出后，旧令牌失效。停用 MCP 服务即释放端口，用户仍可撤销已签发的授权。重新启用后，同一登录会话的有效授权可继续使用。

主进程在 `PublicApiAssembly.ts` 组装工具，每个工具有唯一工具名、独立 scope、输入合同和明确的资源范围。工具不得接收任意路径、脚本或 IPC 通道作为命令。异步写入应在业务提交点调用 `recheck`，读取集合时通过 `view.allows` 筛选授权资源。HTTP 传输不向客户端暴露内部异常详情。
