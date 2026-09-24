# 工具系统

## 核心合同

所有模型工具在 VelarOS 内部使用 `namespace:tool` canonical id。Manifest、注册表、权限策略、
持久历史、工具结果与 UI 展示只保存 canonical id；provider 不支持冒号时，请求编译器临时映射为
`namespace__tool`，并同步改写 system / assistant 模型可见文本中的完整 canonical 引用；响应进入
执行链前立即还原。用户原文不改写。不存在裸名、旧名兼容表或双重注册。

合法性规则由 `@velaros-ai/agent/tool-contract` 单源提供，Mod manifest 在绑定注册前校验，
Desktop `ToolRegistry` 在宿主边界再次断言。名称冲突 fail-closed，不静默覆盖；显式 provider
override 只服务插件生命周期，并保持可逆栈。

## Mod Loader 是装配权威

工具、类别和空间不再由 Desktop 三套表分别拼接。每个职责包贡献：

- 工具实体与 canonical name；
- 工具类别；
- `residentInSpaces` 或空间定义；
- 必要的提示词、技能、子 Agent、回合上下文、执行模式与 hooks。

Agent Mod Loader 生成一份原子的 `AgentModSurfaceSnapshot`。同一 generation 同时投影工具、类别、
空间配方与其余贡献轴；自定义空间可以继承基础空间。Desktop 只消费这份快照，
不得维护另一份 Project/System/Browser 工具白名单。

主要职责包：

| 空间或职责 | 包 | 模型表面 |
| --- | --- | --- |
| Project 文件/代码理解/变更/执行 | `@velaros-ai/project` | `project:*` 八个核心工具与按需代码分析工具 |
| System 文件/执行/进程/桌面 | `@velaros-ai/system` | `system:*` 十一工具 |
| Browser 会话与自动化 | `@velaros-ai/browser` | `browser:*` |
| Office 文档语义 | `@velaros-ai/office` | `office:*` |
| Computer Use | `@velaros-ai/computer` | `computer:*` |
| 联网检索 | `src/mods/web-search/main/tools/**` | `web:search` / `web:read` |
| Memory / Knowledge | `@velaros-ai/memory` | `memory:*` / `knowledge:*` |
| Scheduled Tasks | `src/mods/scheduled-tasks/main/tools/**` | `schedule:*` |
| Flagged Tasks | `src/mods/flagged-tasks/main/tools/**` | `task:flag` |
| Agent 机制 | `@velaros-ai/agent` | `agent:*`、`plan:*`、`goal:*`、`job:*`、`directive:*`、`tooling:*`、`context:*` |

`@velaros-ai/development` 为 `project:code` 提供内置语言服务。CodeGraph 资源插件增强符号、依赖
与调用链查询；安装并启用后，`project:code-analysis` 按需提供图谱分析和索引管理。Desktop Host 仅保留真正跨 Mod 的工具装配、
交互协议、渲染制品等产品壳能力。Flagged Tasks
的交互卡与问题账本归对应官方 Mod，不以“产品专属”为由留在 Host；
Agent Engines 的短命令交给 `src/main/platform/cli/` 管理生命周期，由 `platform/bootstrap/cli.ts` 接入当前 Platform 的 Shell；安装与鉴权探测归 `EngineDriver`。

Desktop 命令校验使用当前 Shell 的 `shellCommandPolicy`；输出文件和验证展示归 `platform/commands`。现有 Mod 的进程执行、后台登记、流水和工具环境位于 `legacy/commands`，由各 Mod 入口连接。

当前具体组合的唯一注册面：Memory、Web Search 与 Scheduled Tasks 在各自
`manifest.ts` 声明 tools / toolCategories / skills，并在同 Mod `bindings` 绑定实体；
Office 与 Flagged Tasks 从各自 Mod 声明工具、类别和权限；Computer Use
只由 `computeruse` 插件 provider 注册工具和系统权限。
Flagged Tasks 的账本、IPC 与 renderer 决策卡由同一 Mod 持有。`computeruse` 插件同时拥有
`computer:*` 注册面与平台 runtime 生命周期。

## 注册与执行

```text
Bundled/installed Mod definitions
  -> AgentModLoader
  -> AgentModSurfaceSnapshot
  -> BuiltinProvider / ToolRegistry
  -> request-local provider transport names
  -> ToolExecutor
  -> canonical tool result and history
```

`ToolExecutor` 是唯一执行路径，负责 schema 校验、可用性、确认、超时、审计与结果归一。
**准入门里没有「权限位」这一档**：工具契约上的 `permissions: [...]` 是**能力声明**（设置页「底层能力」
标签的数据源，未来 mod permission broker 的输入），执行侧不拿它做授权判定——唯一的机械消费点是
`isKernelWriteLikeTool()` 把它当 loop-guard 的「写型」启发式分类。真正的授权门只有一处：
kernel 侧 `manifest.permissions` + Ring 0 permission broker（`DesktopModPermissionBroker`，默认 deny）。
单轮调用先并发执行 `isConcurrencySafe === true` 的只读工具，再串行执行有副作用工具；
`project:file`、`project:edit`、`project:change`、`project:run` 与 System 写/执行工具都不得误标为并发安全。

工具调用与结果必须严格配对。历史里保存 canonical id，因此切换 provider 不会造成持久化名字漂移。
clean break 前的非 canonical 历史名只在当次请求生成不可执行 schema 占位，不进入 transport compiler。

## 工具空间与预算

`tooling:map` 查询工具目录，`tooling:read` 按需读取 Skill，`tooling:replace` 调整后续回合的工具
驻留或能力启用。它们是当前唯一的工具空间控制面；反射代理、批处理管理器和旧的 find/page/read
独立工具已经删除。

`ToolRegistry` 按当前 surface 精确估算 schema 体积。Run Profile 只影响驻留预算和提示词预算，
不授予权限、不绕过 `isAvailable`，也不改变 Mod 声明的空间边界。

## 新增工具判据

新增工具前必须同时满足：

1. 能力无法通过简单命令、稳定 CLI 或现有工具可靠完成，或结构化治理明显不可替代；
2. 职责只有一个明确 owner，放入对应包而非 Desktop 胶水层；
3. 使用 canonical id，并在同一 Mod 中声明类别和空间归属；
4. schema、权限、副作用、并发安全、可用性和返回合同可被机械验证；
5. 应用、文档、i18n、渲染与测试不维护另一套旧名或兼容分支。

## 验证锚点

- Platform：`bun run build`、`bun run check:agent-schemas`、`bun run check:capabilities-schemas`
- Desktop：`bun run typecheck`、`bun run scripts:run check:architecture`
- Mod 装配：`bun scripts/checks/agentModWiring.mjs`
