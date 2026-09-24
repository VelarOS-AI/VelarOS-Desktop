# MCP 接入通道 —— 外部工具服务器 config schema

本文记录 **MCP（Model Context Protocol）接入通道**的落地：kernel-contract §2「四通道一执行路」
第③通道（外部工具经 MCP 适配器注册为标准工具描述符，进程外运行天然隔离，是用户按需自扩工具的
近期主通道）。给出数据根 config 文件里 MCP 服务器声明的 schema、改文件即生效语义、审批策略，
以及适配器结构。**客户端设置 UI 不暴露 MCP**（控制面收口，后续 mod 化走插件市场 / 设置贡献轴）。

> 包位置提醒：`@velaros-ai/core`、`@velaros-ai/agent` 住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/{core,agent}`）；下文 `packages/**` 路径指该仓内结构
> （`packages/ipc/**` 例外，那是本仓路径）。

## 一句话

- 在数据根 config 文件里声明一组 stdio MCP 服务器；启动时逐个连接、列出工具、翻译成标准
  `VelaTool`、注册进 `ToolRegistry`。
- 注册后的 MCP 工具与内置工具**走同一条执行路**：同一 `ToolExecutor` / `ApprovalPort` /
  契约租约 / schema 锁——没有第二类公民、没有旁路。
- 工具名加 server 前缀防撞：`mcp__<server>__<tool>`。
- 默认每次调用走审批确认；`autoApprove` 可白名单免确认。只读工具（annotation `readOnlyHint`）
  按低风险处理，standard-open 策略可自动放行。
- 单个 server 起不来 = 该组工具缺席 + 日志，**不 brick** 主链路。

## config 文件位置

与模型分配同一份数据根 config（`config/settings.json`，electron-store，name=`settings`）：

- 生产：`<userData>/config/settings.json`
- 开发：`<cwd>/.velaros/data/config/settings.json`

顶层形状里 MCP 声明住在 `system.mcpServers`：

```jsonc
{
  "system": {
    "mcpServers": [ /* McpServerConfig[] */ ]
  }
}
```

schema 权威源：`src/main/platform/config/schema.ts`（`PersistedMcpServerConfigSchema`）；
运行时类型：`packages/ipc/src/desktopConfigContracts.ts`（`McpServerConfig`，`SystemConfig.mcpServers`）；
归一化：`src/main/platform/config/normalizeConfig.ts`（`normalizeMcpServerConfigs`）。

## `system.mcpServers` 字段 schema

```jsonc
"mcpServers": [
  {
    "name": "filesystem",                       // 唯一名；工具名前缀 mcp__<name>__<tool> 与 provider id
    "command": "npx",                            // stdio 启动命令（可执行文件或解释器）
    "args": ["-y", "@modelcontextprotocol/server-filesystem", "/data"],
    "env": { "FOO": "bar" },                     // 附加环境变量（与继承的安全默认环境合并）
    "cwd": null,                                  // 工作目录；null=继承主进程 cwd
    "enabled": true,                             // false 时不连接、不注册其工具
    "autoApprove": false                         // 见下（true / string[] / false）
  }
]
```

- `name`：**必填、唯一**。用于工具名前缀与 `mcp:<name>` provider id。缺失或与已有重复的条目
  在归一化时被丢弃（不打碎整份配置）。
- `command`：**必填**。stdio 启动命令。缺失即丢弃该条。
- `args` / `env` / `cwd`：可省略（默认 `[]` / `{}` / `null`）。`env` 与官方 SDK 的安全默认环境
  （PATH 等）合并；`cwd=null` 继承主进程工作目录。
- `enabled`：可省略（默认 `true`）。`false` 时跳过该 server。
- `autoApprove`：自动放行策略，可省略（默认 `false`）：
  - `true`：该 server 全部工具**免确认**。
  - `string[]`：仅列出的**原始工具名**（未加前缀，如 `"read_file"`）免确认。
  - `false` / `[]`：全部工具每次调用走 `ApprovalPort` 确认。

## 审批与 riskClass

- MCP 工具**默认走确认策略**。执行时在工具体内经 `ctx.approval.awaitConfirmationDecision(...)`
  征询，`riskScope = mcp:<server>:<tool>`（会话内批准一次可复用）。
- riskClass 由 MCP 工具 annotation 推断：`readOnlyHint===true && destructiveHint!==true` → 低风险
  （`approvalRisk:'low'`，standard-open 可自动放行）；否则高风险。
- `autoApprove` 命中的工具跳过征询。用户拒绝 → 返回结构化 `{skipped:true, ...}` 信封（不抛，
  会话优雅延续）。
- 进程外运行是 MCP 工具的天然隔离边界；审批是策略层，机制仍是 Ring 0 的 `ApprovalPort`。

## 改文件即生效

- config 每次读取时从磁盘重载并归一化（同 model-assignment-config.md 机制）。
- **连接是进程外 spawn，属结构性变更**：增删 server / 改 command 在**下次应用启动**生效
  （启动时由 `ToolService.warmup()` 连接、`disposeAsync()` 关闭）。这与「模型分配下一次读取即生效」
  不同——后者只是解析参数，前者要拉起 / 关闭子进程。未来可加一个「重载 MCP」命令做热重连。
- 工具目录变化经注册面反映：注册 / 卸载 provider 即改变 `ToolRegistry`，`catalogRevision` 自然递增。

## 适配器结构

| 层 | 位置 | 职责 |
| --- | --- | --- |
| 适配器（host 无关） | `packages/agent/src/tool-library/mcp/` | 连接（`McpClientConnection`，stdio）、翻译（`translateMcpTool`：inputSchema→zod、名字前缀、审批 + 调用 + 结果翻译）、结果信封（`mcpCallResult`） |
| 装配（desktop） | `src/main/tools/mcp/` | `McpToolProvider`（`ToolProvider` kind:`'mcp'`）、`McpServerManager`（读 config → 连接 → 注册 → 生命周期）；由 `ToolService` 持有并在 warmup/dispose 驱动 |

翻译要点：

- inputSchema（JSON Schema）→ zod 用 `z.fromJSONSchema`；编译失败或无法回转成 provider JSON schema
  时降级为宽容 passthrough 对象（宁可模型看不到参数细节，也不让工具变成不可调用桩）。
- 描述纯文本透传：provider kind `'mcp'` 使 `ToolRegistry` 在注册面**跳过内置工具的七段式结构描述
  校验**（`ToolRegistry.ts` 仅 `kind==='builtin'` 才断言），故外部工具无需产出中文七段式描述。
- 类别：MCP 工具默认归 `agent-control`（shared / resident，跨空间可见），**不新增封闭轴枚举**；
  宿主可在 `translateMcpTool` 传 `categoryId` 显式覆盖。2026-08-05 前默认值是 `general`，
  该分类已随「运行时工具分类拆细」退役（拆成 agent-control / context / planning / interaction / auxiliary）。
  未来若要在工具面单独分组，再评估新增专用 `ToolCategoryId`（属封闭轴官方演进）。

## 传输

当前仅 **stdio**。SSE / streamable-HTTP 为 TODO（见 `McpClientConnection.ts` 文末）：接入时新增
`McpConnectionSpec.transport` 判别 + 对应 SDK transport，连接 / 列表 / 调用 / 关闭四动词形状不变。

## 工程级验证（harness）

`scripts/harness/mcp/`（`bun scripts/harness/mcp/run.mjs`，无需 app 运行）：脚本自带一个最小 stdio echo
MCP server（`echo-server.mjs`，两个工具覆盖只读 / 写两种 riskClass），跑通「连接 → 列表 → 翻译 →
注册进真实 `ToolRegistry` → 经与 `ToolExecutor` 同一调用点执行 → 断言结果信封 + 审批三场景（白名单
自动放行 / 确认放行 + riskScope / 拒绝 skipped）→ 卸载」。当前 20/20 通过。

> 等价说明：`ToolExecutor` 真正执行工具的调用点是 `ExecutionPolicy.executePrepared` 里的
> `prepared.tool.execute(parseResult.data, prepared.toolContext)`。harness 从真实注册表解析出同一个
> `VelaTool` 并以相同签名调用其 `execute`，即验证标准单执行路 + `ApprovalPort` 门控，不重复搭建
> 编排层（并发 / 物化 / 事件）——那些非适配器代码。

## 设计注释：MCP-server-as-能力包（随 mod 轴批实现，未落地）

终局形态下，MCP 服务器应可作为 **mod manifest 的一个贡献轴**声明，而非只走数据根 config 文件。
该轴已于 2026-07-30 登记为 `velaros.mod.json` **`agent` 节的第十轴 `mcpServers`**（判决与安全约束
见 [mod-architecture-blueprint.md §8.4](./mod-architecture-blueprint.md#84-改判三--五套扩展系统收敛为单一-mod-轴)）：

- manifest 的 `mcpServers` 贡献点形状与本文 `McpServerConfig` 对齐（name/command/args/
  env/cwd/enabled/autoApprove），外加 mod 元信息（来源、entitlement、签名）。
- **Loader = Agent 主干**（pack 的发现 / 校验 / 装载 / 启停已从 Kernel 收归主干，kernel-contract §15.1
  原则三）：`discover → validate → resolve → activate` 流程在 activate 阶段复用本适配器
  （`McpClientConnection` + `translateMcpTool`）拉起 server 并注册 provider；deactivate 走
  `McpServerManager.stop` 等价路径卸载。
- 与数据根 config 通道并存：config 文件通道是「用户手工声明」，mod 通道是「能力包携带声明」，
  二者最终都经同一注册面进同一执行路。审批策略（autoApprove）在 mod 通道下应受 entitlement /
  信任级约束，不允许能力包静默全放行。
- 本节仅为设计锚点，**不在本批实现**；随 mod-loader 批次落地时以 `mod-architecture-blueprint.md`
  的贡献点模型为准。
