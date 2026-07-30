# VelarOS Kernel 与 AI 应用生态演进计划

> 本文件定义 VelarOS 从当前桌面应用形态演进为个人 AI 操作系统与完整 AI 应用生态的路线，
> VelarOS Kernel 是这条路线的共同系统根基。
> 产品定位见 [product.md](./product.md)，工程组织规则见 [engineering.md](./engineering.md)。
>
> **2026-07-23 重生架构修订**：三轮 kernel 架构评审后，本文"长期优先级"中的 headless runtime、
> 多产品共享同一内核实例已**提为主线**；内核边界的裁决权移交 [kernel-contract.md](./kernel-contract.md)
> （四环分层 / module ABI / 冻结与处决清单），仓库拆分节奏与并行工作流见
> [ecosystem-repo-topology.md](./ecosystem-repo-topology.md)，贡献点模型见
> [mod-architecture-blueprint.md](./mod-architecture-blueprint.md)。本文继续管**纵向阶段目标**
> （Durable Execution / Capability Registry / Policy Engine / Kernel API / Memory / Planner /
> Observability 的内容定义），阶段排序以拓扑文档的工作流为准。
>
> **2026-07-29 进程拓扑判决（最新，覆盖 07-25 的进程口径）**：Kernel 是**库优先、进程可选**——
> `new Kernel()` 进程内装载是默认，共享靠 **`velaros serve` 部署模式**而非 daemon 形态。
> 下文（含 07-25 横幅与各 Phase）凡出现「独立共享 Kernel Service / Local RPC 是默认绑定」，
> 除非明确指 serve 部署模式，一律读作**进程内 Kernel 库**；Phase 内容定义与阶段目标本身**不变**。
> 另三条同批判决：**Agent 平台是唯一主干**（无绕过主干的注入路）、**扩展机制收敛为单一 mod 轴**、
> **仓库终局四个**（现存多仓是过渡态）；`@velaros-ai/core` 升格为 **Kernel 库本体**，领域语义逐出 core。
>
> **同批记忆后端判决**：下文「当前基础」章节的「记忆检索以 SQLite + LanceDB 为底座」已被
> [§15.7](./kernel-contract.md#157-记忆后端-mod-化2026-07-29) 取代——向量层降位为**可选派生索引 mod**
> `memory-vector`，默认后端 = `memory-files`（bundled 恒装、权威层），`memory-tree` 是**未来档**。
> 凡本文出现「LanceDB / 向量层是记忆地基」「记忆库本体 = 记忆树引擎」字样，一律按 §15.7 重读。
>
> **2026-07-30 实况**：平台侧七仓已并入 **VelarOS-Platform 单仓**并归档；文中 `packages/<name>` 一律
> 指 `../VelarOS-Platform/packages/**`，旧包名对照见
> [ecosystem-repo-topology.md §2](./ecosystem-repo-topology.md)。
> 裁决全文与被取代表述清单见 [kernel-contract.md §15](./kernel-contract.md#15-进程拓扑判决2026-07-29)。

> **2026-07-25 微内核终裁（覆盖旧路线口径；其进程形态口径已被 §15 取代）**：Kernel 是独立共享服务，Ring 0 只包含 module
> host/lifecycle、protocol/RPC、generic session/run identity、capability registry、permission
> broker、event stream、namespaced state 与 opaque `ScopeRef` / `ResourceRef`。Agent、Model、
> Workspace、Computer、System、Office、Browser、Memory 全是可注入模块；Desktop / Workbench
> 只是产品装配者。下文历史 Phase 中把 Agent execution、Memory 或 Planner 写成“内核能力”的地方，
> 统一解释为**运行在 Kernel Service 上的官方能力模块**，不再解释为 Ring 0。
>
> 当前实施是分阶段兼容迁移：先建立 protocol v2、Kernel SDK/Host，再逐域翻转硬依赖、建立产品
> composition root，最后删除旧直连。除非旧 import 与全局 registry 已被机械门清零，不能声称
> 对应模块拆分完成。

## 演进目标

VelarOS 的最终目标不是停在一款桌面应用，也不是只交付一个开发框架，而是成为属于个人的 AI
操作系统与完整 AI 应用生态。VelarOS Kernel 是生态中可被不同 AI 产品共享的模块微内核服务，
负责提供共同的模块生命周期、能力目录、权限、事件、状态命名空间和 API 根基。Agent 执行、模型、
工作区、记忆等由独立模块提供。

当前阶段仍然要先把 VelarOS Desktop 做成真实可用的首款产品。它既是个人 AI 操作系统当前的
桌面 Shell，也是第一款验证产品和 reference product，用来证明内核能支撑真实用户任务，并暴露
execution、capability、policy、memory 和 API 的设计问题。

最终状态应该是：

- 内核可以 headless 运行
- Electron 桌面应用是第一款 reference product，并通过稳定 API 使用内核
- 上层产品通过稳定 API 调用内核
- 不同 AI 应用可以在同一内核上拥有自己的产品形态、领域能力和策略
- 能力通过 versioned module/capability provider 接入
- 权限、生命周期和通用 run/event 有统一模型；工具、记忆和产物保留各 owner module 的领域模型
- 所有长任务都可观测、可恢复、可审计
- Skills、插件、provider、独立应用与产品 Shell 共同形成可持续扩展的生态

## 当前基础

当前迁移仓已经具备几条重要基础线，但它们多数仍是待能力化的实现，不代表 Ring 0：

- `AgentRunner`：模型调用、工具循环、stream/query turn
- `ExecutionService`：执行生命周期、任务图、等待输入和确认
- `ToolRegistry`：工具注册、分类、权限声明、provider 雏形
- `Memory / Knowledge`：本地 SQLite + LanceDB 的检索和维护底座
- `Workspace / System / Browser`：能力域开始从单一 workspace 拆开
- `TeamExecutionService`：多节点计划、并行 discovery、顺序 mutate、verify/repair/synthesize

这些能力证明了 VelarOS 已具备构建能力模块的基础，但还没有完成微内核化。

## 当前主要差距

### 1. 内核边界还不够独立

当前 Agent/runtime 仍然深度绑定 Electron 主进程、IPC、ChatService、Workspace、Computer、
Model 全局 registry 和 renderer 调试视图。

需要逐步形成：

- `kernel protocol/sdk/host/service`
- `capability modules`
- `product composition shells`
- `domain extension APIs`

四者之间的边界。

### 2. Execution 还不够持久

当前 execution store 仍以进程内状态为主，不足以支撑长任务、恢复、审计和跨产品调用。

需要把 execution 从“运行时对象”升级为“持久执行账本”。

### 3. 工具系统还不是完整 capability 系统

当前 `ToolRegistry` 已经有 provider，但缺少完整 capability manifest、生命周期、版本、作用域和审计模型。

### 4. 权限策略还不够表达复杂场景

当前权限主要是字符串能力声明。未来需要 scope、grant、approval receipt、risk 和 product override。

### 5. Memory 还需要产品无关化

当前 memory 已经能支撑 coding 和知识召回，但还需要成为不同产品可以扩展 schema 的通用上下文服务。

### 6. 缺少稳定外部 API

上层产品不应该 import 内部 domain/service 类。内核需要提供稳定 RPC/SDK/event stream。

### 7. 缺少 replay 和 eval

Agent 内核越复杂，越需要 trace、replay、scenario eval 和 regression benchmark 来控制维护成本。

## 路线图

### Phase 0：文档和边界收口

目标：明确“先做 Desktop 首款产品，以 VelarOS Kernel 为根基，最终形成个人 AI 操作系统与完整
AI 应用生态”的三层路线。

交付：

- 更新产品定位
- 更新演进计划
- 标记过时的单一桌面产品路线
- 明确桌面应用是第一验证产品和 reference product
- 明确 VelarOS、VelarOS Kernel、VelarOS Desktop 与 AI 应用生态的层级
- 在工程规范中明确 kernel 分层
- 后续新设计必须先说明属于 kernel 还是 desktop reference product

完成标准：

- 文档不再把持续感知、提醒、日报等产品功能列为主线
- 文档也不再否定当前桌面应用的验证价值
- 官网和客户端不再把 VelarOS 定义成“AI 工作台”或三个工作区的集合
- 新增能力默认按 runtime、capability、state、policy、API、desktop product 归属

### Phase 1：Desktop Reference Product

目标：先把当前桌面应用做成能真实使用的首款个人 AI 操作系统产品与第一验证产品。

优先任务：

- 保持 Electron 桌面应用作为默认开发和验证入口
- 打通真实任务入口、执行状态展示、工具授权、等待用户输入和结果收口
- 用桌面产品持续验证 execution graph、tool policy、memory recall 和 capability registry
- 桌面产品侧可以先实现必要体验，但必须标注哪些能力应后续下沉到 kernel
- 所有核心执行链路尽量通过 Kernel API 访问，不直接绕过内核调用内部实现

完成标准：

- 桌面应用能稳定跑通典型 agent 任务
- 桌面应用暴露的问题能回流到 kernel backlog
- 产品侧功能和 kernel core 的边界清楚
- 后续其他产品可以参考桌面应用的集成方式

### Phase 2：Durable Execution

目标：让 Agent capability 的 execution 成为可恢复、可审计、可诊断的第一公民；Kernel 只提供
通用 run identity、event stream 与 state namespace。

优先任务：

- 建立持久化 execution schema
- 将 execution event 改为 append-only log
- 记录 tool call start/update/end
- 记录 artifact、stdout/stderr、模型输出和失败分类
- 支持进程重启后的 active execution recovery
- 支持 resume、retry、abort 的明确语义
- 把 UI debug payload 从 store 内部状态中解耦出来

完成标准：

- 一次 execution 可以在重启后恢复或明确标记为 interrupted
- 任意 execution 可以导出完整事件时间线
- 工具调用和模型轮次可以被定位到对应 task / plan step

### Phase 3：Capability Registry

目标：先建立最小 Kernel module/capability ABI，再把工具注册升级为 Agent 模块的能力系统。

优先任务：

- 定义 `KernelModuleDescriptor` 与领域 `CapabilityManifest` 的两级关系
- 定义 module lifecycle：register、activate、ready、suspend、dispose
- 统一 builtin、MCP、browser、workspace、system、project-local、product tool 的 provider 模型
- 给 capability 增加 version、scope、permissions、risk、labels、owner
- 支持 provider diagnostics
- 支持 capability override 和 disable
- 每个 turn 固定 capability generation snapshot，运行中不受 registry 即时修改
- activation context 失效后 stale-reject

完成标准：

- 任意能力都可以通过 manifest 被发现和审计
- 上层产品可以注册自己的 capability provider
- 内核可以按 scope 和 policy 决定某次 execution 是否能看见某个 capability

### Phase 4：Policy Engine

目标：把权限从简单字符串判断升级为 Kernel 集中 permission broker；领域 risk policy 由模块提供，
但最终 dispatch 不可旁路 broker。

优先任务：

- 定义 `PolicyDecision`
- 支持 grant 类型：one-shot、session、persistent
- 支持 scope：workspace path、browser origin、app id、system、memory namespace
- 引入 approval receipt
- 引入 risk classification
- 引入 secret broker，避免工具直接持有长期 secret
- 记录 permission audit log
- 支持 product shell 收窄策略，但不能绕过内核策略

完成标准：

- 高风险能力调用必须产生可审计 decision
- 用户审批结果可以绑定到具体 execution、tool call 和 scope
- 上层产品可以配置默认策略，但最终执行由内核判定

### Phase 5：Kernel API and SDK

目标：让能力模块通过 SDK 注册，让产品装配者通过稳定 Local RPC/SDK 使用同一 Kernel Service。

优先任务：

- 定义 Kernel module ABI 与 capability call surface
- 提供 Local RPC / IPC bridge
- 提供 TypeScript SDK
- 提供 event stream
- 将 ChatService 改造成 Agent capability 的 shell-facing facade
- 支持 headless smoke test

建议 API：

- `handshake`
- `registerModule`
- `activateModule`
- `suspendModule`
- `disposeModule`
- `listCapabilities`
- `callCapability`
- `requestPermission`
- `subscribeEvents`
- `openStateNamespace`

完成标准：

- Agent、Workspace、Computer、Model 任一模块都可独立注册/停用，Kernel 不 import 其源码
- 一个外部产品无需 import 内部类即可经 Agent capability 跑一次 execution
- Electron renderer 通过同一套 API 访问内核
- API 响应和事件格式有版本号
- `bindWorkspace` 不存在于 Kernel protocol；Workspace scope 通过 opaque `ScopeRef` 传递

### Phase 6：Product-Agnostic Memory

目标：让 Memory 成为可被不同产品复用和扩展的独立能力模块，Kernel 对 Memory 永久零领域 import。

桌面验证产品的权威目标形态见 [Memory 产品接入](./memory-product.md) 指向的独立仓规范。Kernel 不写死树的视觉表现，但必须提供让这棵树可信生长的统一 Evidence / Concept / Episode / Claim / Relation / NutrientSignal / IdentityEpoch 模型与确定性 Tree Projection（产出版本化 TreeSnapshot / TreeDiff）。后续项目记忆、任务记忆、用户画像、兴趣与主动上下文都在这套根基上扩展，不再新增平行 memory schema。

优先任务：

- 引入 memory namespace
- 引入 provenance：来源、工具、execution、用户确认状态
- 引入 confidence 和 privacy class
- 引入 retention policy
- 引入 write policy 和 recall policy
- 支持 product-defined schema extension
- 支持统一意义模型：evidence、concept、episode、claim、relation、nutrient signal、identity epoch，以及确定性 tree projection（产出版本化 snapshot / diff）
- 支持 user、project、task、goal、interest、procedure、entity、artifact 等可扩展 concept type
- 支持稳定 identity、时间谱系、冲突覆盖、树投影与树路径召回
- 明确 memory 与 knowledge 的边界

完成标准：

- 上层产品可以实现事件、画像、偏好、任务记忆
- Coding 产品可以实现项目决策、验证经验、代码约定
- 两类产品复用同一套 memory substrate，而不是复制存储和召回链路

### Phase 7：Planner and Scheduler Generalization

目标：把当前 team execution 从固定模板升级为 Agent/Planner 能力模块；它消费 Kernel SDK，
但不进入 Ring 0。

优先任务：

- 定义通用 `PlanGraph`
- 定义 `TaskNode`
- 定义 capability requirement
- 定义 resource lock 和 write lease
- 定义 approval point
- 定义 retry policy 和 verification policy
- 抽出 scheduler，不绑定 coding workflow
- 支持 product shell 提供 plan templates

完成标准：

- coding、browser、document、system、product-specific task 都能映射成 plan graph
- scheduler 能统一处理依赖、并行、顺序、失败修复和最终合成
- 计划图可以持久化并恢复

### Phase 8：Observability, Replay, Eval

目标：让内核复杂度可持续维护。

优先任务：

- Trace span：model、tool、memory、policy、scheduler
- token/cost/latency metrics
- prompt/context snapshot
- tool timeline
- failure taxonomy
- execution replay harness
- scenario eval
- regression benchmark
- prompt and policy change impact report

完成标准：

- 任意失败执行能定位到模型、工具、策略或上下文问题
- 重要场景可以在 CI 或本地一键回放
- 内核重构后能用 eval 判断是否退化

## 非目标

以下内容不是 kernel 演进主线：

- 持续截屏产品体验
- 主动提醒和日报产品闭环
- 用户增长、订阅、运营后台
- 特定外部产品的 UI 或交互复刻
- 将某个产品的 memory schema 写死进核心
- 为单个 shell 优化而牺牲 kernel API 稳定性

这些能力可以作为上层产品、插件或 reference shell 构建。

## 阶段排序建议

短期优先级：

1. Kernel Protocol v2 + SDK + Host/Service
2. Capability Registry + Permission Broker
3. Agent / Model / Workspace / Computer 注入解耦
4. Desktop / Workbench composition profiles
5. Durable Agent Execution

中期优先级：

1. System / Office / Browser / Memory 模块化与独立发布
2. Planner and Scheduler Generalization
3. Observability and Eval

长期优先级：

1. Plugin marketplace
2. 跨设备 Kernel federation
3. 团队级 agent execution coordination

## 设计检查清单

新增能力前先回答：

1. 这是 Ring 0 共同机制、能力模块，还是产品装配
2. 如果是能力模块，它的 descriptor、capability token、scope owner 和 isolation 是什么
3. 它是否需要持久化、恢复和审计
4. 它是否引入新的权限或作用域
5. 它是否需要暴露给外部产品 API
6. 它是否会把某个产品假设写死进内核
7. 它如何被 trace、replay 和 eval 覆盖
8. suspend/dispose 或 generation 更新后，旧 context 如何 stale-reject
9. 是否存在 Kernel 反向 import 具体能力模块或产品域 schema

无法回答这些问题时，先不要把能力放进 core。
