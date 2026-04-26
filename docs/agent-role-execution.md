# VelarOS Desktop 角色与执行架构

## 目标

`VelarOS Desktop` 不再把所有复杂任务都挂在一个统一的 `AgentRunner` 身上，而是拆成：

- `Intent Router`
- `Role Profile Registry`
- `Policy Engine`
- `Execution Service`

这套结构的目标是：

- 不同问题由不同角色处理
- 角色之间有明确升级路径，避免来回互推
- 每次复杂执行有独立生命周期和独立 session
- 后续可以按角色绑定不同模型
- 后续可以扩展到团队协作与并行执行

当前核心主线已经从过去的 `message -> role -> tools` 收到：

- `message -> TaskClassifier`
- `TaskClassifier -> WorkflowType`
- `WorkflowType -> RoleRouter`
- `RoleRouter -> RoleContract`
- `RoleContract -> DelegationContract / Execution Graph`

## 角色层

## 运行模式

当前角色系统有两种运行模式：

- `single`
  保持传统单模型模式。聊天界面允许手动选模，运行时优先使用当前聊天配置，不主动进行团队编排。
- `orchestrated`
  启用协作编排模式。运行时会按角色、工具边界、模型偏好链和 provider 池自动选择角色与模型，聊天界面不再手动选模。

协作编排模式下，模型解析顺序是：

1. 当前角色的 `modelPreferences`
2. `providerRuntimeConfigs` 中该 provider 的默认模型
3. provider 池里第一个可用 provider
4. 当前聊天配置作为全局兜底

约束：

- `modelPreferences` 里的每一步都应该带明确模型版本，不使用模糊的“默认模型”占位。
- 设置页会优先尝试从远端 provider 拉取模型目录；拉不到时再回退到本地建议列表。

当前内建角色：

- `chat`
  轻量聊天、解释、记忆读写和少量日常工具。
- `assistant`
  一般桌面任务、工作区管理、路径/应用打开。
- `architect`
  复杂任务拆解、结构分析、任务分工、结果组装。
- `coder`
  仓库检索、代码修改、验证、工程实现。

每个角色都由 `Role Profile` 定义：

- `id / label / description`
- `systemPrompt`
- `skillMarkdown`
- `toolNames`
- `activationKeywords`
- `workspacePolicy`
- `allowedNextRoles`
- `modelPreferences`

当前内部已经开始收口成 `RoleContract`，除了上面这些基础字段，还会补充：

- `workflowTypes`
- `responsibilities`
- `expectedOutputKind`

当前实现位置：

- [AgentRoleEngine.ts](/Users/mac/vela/src/main/agent/AgentRoleEngine.ts)
- [system.ts](/Users/mac/vela/src/shared/types/system.ts)

## 路由层

当前采用严格单向角色路由：

- 用户先从 `initialRoleId` 对应的联络人进入
- Router 根据任务意图、工作区状态判断目标角色
- 如果目标角色在当前角色的 `allowedNextRoles` 里，则允许升级
- 如果不在允许范围内，则保持当前角色，并记录 `routeNote`

当前原则：

- 允许升级，不允许随意回退
- `architect / coder` 一旦进入主会话，就保持固定职责
- 系统默认就是全能力运行时，不再通过单独的权限模式切角色
- `architect` 通过子任务委派推进，不再自己漂移成 `coder`
- 路由不再直接做 `message -> role`
- 先由 `TaskClassifier` 给出 `WorkflowType`，再按工作流选角色

当前内建单向路由图：

```text
chat -> assistant / architect / coder
assistant -> architect / coder
architect -> assistant / coder
coder -> ∅
```

约束：

- 允许升级，不允许无边界回退
- `architect` 负责拆解与分工
- `coder` 专注实现，不再默认持有团队拆解能力或继续派生下游角色

## 执行图

当前 `execution` 已经从单条状态记录升级为带任务节点的执行图。

每次 execution 默认包含一个 `root task`：

- 记录本次主执行摘要
- 跟随 execution 顶层状态流转
- 持有当前主角色

当 `architect` 调用 `spawn_agent` 时，会创建 `delegated task`：

- 明确目标角色
- 明确子任务标题与指令
- 记录父任务 `parentTaskId`
- 记录开始、完成、失败状态
- 回收最终文本结果

当前任务节点不再只记录：

- `title`
- `instruction`
- `roleId`

而是进一步带上：

- `workflowType`
- `expectedOutput`
- `delegation contract`
- `execution plan`

这样 execution graph 不只是“发生过什么”，而是开始承载“以什么合同边界执行”。  
其中 delegated task 会记录：

- `authorizedContext`
- `authorizedToolNames`
- `delegatedByRoleId`
- `canDelegateFurther`

execution domain 现在还会为每个任务节点产出一份 `execution plan`，用于统一描述：

- 当前节点建议的执行步骤
- 每一步推荐由哪个角色处理
- 每一步的目标与期望职责
- 哪些步骤是必须的，哪些是可选准备步骤
- 这一步是由当前角色自己处理，还是通过下游委派处理
- 这一步依赖哪些前置步骤
- 这一步当前是否已经处于“可执行”状态
- 每一步当前状态（待执行 / 已委派 / 执行中 / 已完成 / 失败）
- 每一步已经绑定到哪个实际子任务

这意味着当前 execution graph 至少支持：

- `root -> delegated`
- 多个 delegated task 指向同一个 root
- 主会话保留组装责任，下游角色只负责完成自己的固定任务
- execution domain 自己负责回答“当前节点下一跳能不能委派给某个角色”，而不是只把 `suggestedNextRoles` 当成调试展示
- execution domain 也负责为当前节点生成推荐执行计划，后续 workflow engine 可以直接基于这份计划推进实际协作
- 当前 delegated task 会尽量绑定到父节点 execution plan 中的具体步骤，这让执行图开始具备“计划步骤 -> 实际任务”的映射关系
- 当前 root/self 步骤也会随执行推进自动变化，例如：
  - `architect` 的“架构拆解”在第一次真正派发子任务后完成
  - `coder` / `assistant` 的自执行步骤会在开始运行时进入 `running`
  - 依赖满足后，后续 self 步骤会自动变成 `actionable`
- execution domain 还会直接为当前节点产出一份 `recommendedAction`
  - `self`：建议当前角色继续执行自己的步骤
  - `delegate`：建议派发给某个下游角色
  - `wait`：当前还在等待依赖满足
  - `done`：当前节点计划步骤已经完成
- 这份 `recommendedAction` 会作为 execution graph 的顶层摘要暴露给调试面板，也会通过 execution tool API 暴露给运行时，避免 UI 或工具层再自行从 plan 推导
- 在 `recommendedAction` 之上，execution domain 还会统一翻译出 `executionAdvice`
  - `auto-continue`
  - `prompt-delegation`
  - `wait`
  - `completed`
  用来表达“当前系统下一步应该如何推进”，而不只是“推荐了哪种动作”

当前执行图实现位置：

- [ExecutionService.ts](/Users/mac/vela/src/main/domain/execution/ExecutionService.ts)
- [ExecutionRoutingCoordinator.ts](/Users/mac/vela/src/main/domain/execution/ExecutionRoutingCoordinator.ts)
- [execution.ts](/Users/mac/vela/src/shared/types/execution.ts)

## 执行层

复杂任务不再只靠聊天 session 维持状态，而是进入独立 `execution`。

当前状态机：

- `pending`
- `awaiting_confirmation`
- `running`
- `awaiting_input`
- `completed`
- `failed`

每个 execution 都有：

- 独立 `executionId`
- 独立 `executionSessionId`
- 源聊天 session 关联
- 当前角色
- 等待确认/等待输入状态
- 错误与最终状态

当前实现位置：

- [ExecutionService.ts](/Users/mac/vela/src/main/domain/execution/ExecutionService.ts)
- [ExecutionStateMachine.ts](/Users/mac/vela/src/main/domain/execution/ExecutionStateMachine.ts)
- [askUserTool.ts](/Users/mac/vela/src/main/domain/execution/askUserTool.ts)
- [requestConfirmationTool.ts](/Users/mac/vela/src/main/domain/execution/requestConfirmationTool.ts)

## 运行时行为

当前每轮运行时会决定：

- 当前角色
- 当前 system prompt 的角色段
- 当前可见工具
- 当前启用的工具分类
- 当前角色偏好模型
- 当前实际运行模型

其中运行时模型不再只看单个 provider/model，而是走：

- `providerRuntimeConfigs`
- `roleModelPreferences`
- `collaborationMode`

调试面板会显示：

- 角色模型偏好
- 实际运行模型
- 如果发生回退，还会显示回退原因

调试面板当前可见：

- 角色信息
- 路由说明
- 角色模型偏好
- 实际运行模型
- 发给模型的原始结构
- 模型返回的原始结构
- 工具调用

## 团队协作

当前团队协作已经具备这些约束：

- `architect` 可调用 `spawn_agent`
- `spawn_agent` 必须显式指定下游角色
- `architect` 派发子任务时，必须显式提供授权上下文与工具子集
- 下游角色必须在当前角色的 `allowedNextRoles` 中
- 子任务执行时会锁定到指定角色，不允许在执行中再漂移到其他角色
- 子角色只能看到被授权的上下文，不会隐式继承父角色完整历史
- 子角色的工具列表与工具分类都会按授权子集裁剪
- 子任务默认不能继续调用 `spawn_agent`
- 当前任务节点的“推荐后继角色”与“实际是否允许委派”统一走 execution domain 的 routing coordinator，不再由角色 prompt 或工具层各自重复判断

当前这条协作链也开始收口成 `DelegationContract`，它不再只是散落的：

- `task`
- `context`
- `tools`

而是统一描述：

- `targetRoleId`
- `objective`
- `authorizedContext`
- `authorizedToolNames`
- `expectedOutput`
- `canDelegateFurther`
- `delegatedByRoleId`

因此当前的团队协作是：

- 主会话中的 `architect` 负责拆解与组装
- 下游 `assistant / coder` 负责固定职责子任务
- 协作可以并行触发，但不会形成来回互推的角色回环

## 后续演进

下一阶段优先级：

1. `architect -> assistant / coder` 团队协作路由
2. 用户自定义角色配置入口
3. 角色绑定不同 provider / model 的更完整策略
4. 并行 execution 与结果组装
5. 插件角色与领域角色接入

## 规则

- 角色能力必须白名单化，不能跨角色随意拿工具
- 复杂状态必须落到 `Execution Service`，不要重新堆回 `ChatService / AgentRunner`
- 新增角色优先补 profile 与路由规则，不要直接在 prompt helper 里堆条件分支
- 角色升级路径要显式，不允许无边界回退
