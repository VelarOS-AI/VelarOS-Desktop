# 角色面与子 Agent 类型表

> 类型：现行文档。子 agent 类型已经表化，角色路由死枝已经删除。
> 本文旧版描述的 Intent Router / TaskClassifier / orchestrated 协作模式 / `spawn_agent` /
> 角色升级路由图 / 角色 `modelPreferences` 全部是已死系统（多数从未上线），叙述已删除；
> 需要考古看 git 历史。
>
> **包位置提醒**：`@velaros-ai/agent`、`@velaros-ai/core` 住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/{agent,core}`）；下文 `packages/**` 路径指该仓内结构，
> `apps/desktop/**` 指本仓。

## 一句话现状

**主 surface 没有角色路由**；角色面唯一的活路径是**子 Agent 派发时的锁定角色解析**。
「子 agent 是什么」由 `SubAgentTypeDescriptor` 单表回答（B4 收敛，旧三重分类学已删）。

## 两条执行身份链

### 1. 主 Agent（SoloStreamLoop）——无路由，单一 profile

主聊天执行不经过任何角色选择。`PrimaryAgentProfile.resolve()` 直接产出解析快照：

- 身份恒为 `primary-agent`（`AgentRoleId` 在这里只是**提示词段 / 技能仓库的键**，不是路由目标）。
- 工具面 = 当前 surface 实际注册的全量工具，按空间 / browser mode / hidden 集收窄
  （现行实现见 `apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts` 的 `DesktopSurfaceProfiles`；
  设计由来见已归档的 [agent-surface-profiles.md](./agent-surface-profiles.md)，**是设计史不是现状**）。
- 提示词段 = 技能仓库按 `primary-agent` 键合并的技能 Markdown。

实现：`packages/agent/src/agent/PrimaryAgentProfile.ts`。

### 2. 子 Agent（QueryLoop）——恒锁定角色解析

`agent:dispatch` → `SubAgentDispatcher`（查类型描述符表得 `roleId`）→ `QueryLoop.execute` →
`roleEngine.resolve({ lockedRoleId })`。全仓**唯一** `roleEngine.resolve` 调用点在
`packages/agent/src/agent/QueryLoop.ts`，且**恒携带 lockedRoleId**
（派发器传描述符表的 `roleId`；无显式合约时 LoopRuntime 兜 `'operator'`）。

- 角色定义注册表：内置五角色 `chat / operator / architect / browser / coder`
  （`packages/agent/src/agent/RoleRegistry.ts`），每份定义 =
  默认工具面 + 职责文案 + workflow 类型 + 技能提示词段。
- 锁定解析：`packages/agent/src/agent/RoleRouter.ts` 的
  `resolveLockedAgentRole`——查 roleMap、返回角色 + 主 workflow + routeNote，仅此而已。
  B4 已删除从不触发的死分支：「未锁定 → 初始角色」「工作区策略不满足 → 保守回退」
  （无任何角色声明 `workspacePolicy: 'require'`，策略检查恒真；`lockedRoleId` 恒有值恒命中）。
  `AgentRolePolicy.matchesWorkspacePolicy` 随之删除（零调用者）。
- 解析产物 `AgentRoleResolution`：角色提示词段（skillMarkdown）、按环境收窄的 allowedTools /
  分类、workflowType、routeNote，供子 Agent 系统提示词与工具上下文共用。
  `nextAllowedRoles` 仍作为快照字段随上下文投影，但**不驱动任何路由**（升级路由图随
  `spawn_agent` 时代死亡）。

## SubAgentTypeDescriptor 单表（B4）

「一个内置子 agent 类型是什么」只有一张表：Agent 主干只定义 `SubAgentTypeDescriptor` 形状与
`SubAgentTypeProvider` 端口（`packages/agent/src/sub-agent/SubAgentTypeRegistry.ts`，主干自身无内置
worker 分类学），**内置目录由宿主注入**——Desktop 的那张表是
`apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts` 的 `DesktopSubAgentDescriptors`
（经 `DesktopSubAgentTypeProvider.getDescriptor(id)` 查询；mod 贡献的类型由
`CompositeSubAgentTypeProvider` 与内置目录并列）。每个内置类型一份描述符：

| 字段                           | 含义                                                                              | 消费点                                        |
| ------------------------------ | --------------------------------------------------------------------------------- | --------------------------------------------- |
| `id`                           | 类型身份键（Desktop 内置 7 种：explore/edit/verify/general/browser/shell/review） | 全链                                          |
| `workerType`                   | 团队模型矩阵 worker 轴                                                            | `TeamModelRouter.resolve` 第一参数            |
| `roleId`                       | 子 Agent 锁定角色                                                                 | QueryLoop 角色解析 / worker 事件投影          |
| `routeCategory`                | 模型路由分类                                                                      | 派发 `input.routeCategory` 缺省时的类型默认值 |
| `workerPhase`                  | worker 线程状态相位                                                               | worker 事件投影                               |
| `toolCategories` / `toolNames` | 类型默认工具面 / 固定小面白名单                                                   | 工具裁剪与指令拼装                            |
| `resourceLeaseScope`           | 写租约 scope（null = 只读派发）                                                   | `WriteLeaseCoordinator`                       |
| `readonlyDefault`              | 未显式指定 readonly 时的默认                                                      | 只读模式解析                                  |
| `promptAppend`                 | 类型专属提示词追加段                                                              | 派发指令拼装                                  |

被它取代的旧「三重分类学」（同一问题三套映射，加一种类型改三处）**已删除**：
`SubAgentTypeToWorkerType` 映射表、`mapTeamWorkerRole` / `mapTeamWorkerRouteCategory` 两个
switch 中转、`mapSubAgentWorkerPhase` switch，以及散落的只读默认 / 写租约 / 提示词面小表。
新增内置类型 = 在描述符表加一份声明，零分派点代码改动（参照 `SpaceDescriptor` 先例）。

**自定义 agent（文件式）机制不变**：`storage/agents/<slug>.md` 声明 `base`（内置类型之一），
路由 / 角色 / 相位 / 写租约全部沿用 base 描述符，只覆盖工具分类与只读默认，正文提示词追加在
base `promptAppend` 之后（安全边界文案先行）。解析器：
`packages/agent/src/sub-agent/SubAgentTypeRegistry.ts`
（描述符 → 派发链视图 `ResolvedSubAgentTypeConfig` 的唯一转换器）。

## 执行生命周期（指针）

复杂执行仍走独立 execution 状态机（pending / awaiting_confirmation / running / awaiting_input /
completed / failed），root task + plan 面是活的；delegated-task 委派执行图是死骨架、判删
派发防滥用（并发闸 / 熔断 / 发现黑板）与 resume / relay 由当前 Agent 执行合同直接约束。

## 后续裁决点（B5，本批不做）

- `roleEngine.resolve` 收编进类型表（resolve 调用形状在 B4 刻意保留，随 B5 单引擎合并处置）。
- `workspacePolicy` 字段轴整体删除：`matchesWorkspacePolicy` 删除后该字段零读者，但声明仍在
  `AgentRoleDefinition` / 五内置定义 / `PrimaryAgentProfile` 上，摘除需动 B5 领地。
- `AgentRoleId` 最终降级为纯提示词段键（D5 终态）。

## 规则

- 新增内置子 agent 类型只改宿主的描述符目录（Desktop = `DesktopSubAgentDescriptors`）一处；禁止在
  派发链任何位置重新长出按类型的 switch / 平行映射表。
- 角色能力白名单化不变：子 Agent 工具面 = 描述符工具面 ∩ 授权子集 ∩ 环境可用集。
- 不要给主 surface 重新引入角色路由；执行身份差异走 surface profile 与空间描述符表达。
