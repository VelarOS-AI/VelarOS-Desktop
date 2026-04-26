# VelarOS 产品定位

> 本文件只定义产品方向、边界和优先级。
> 不负责定义代码结构，不负责定义工程规范。

## 核心定位

VelarOS 的长期目标是成为面向 AI 产品的本地 Agent OS Kernel。

当前阶段必须先把 Electron 桌面应用做出来。它是 VelarOS Kernel 的第一款验证产品，也是第一套 reference product，用来在真实桌面任务里打磨内核能力。

这款桌面应用不是旁支，也不是临时 demo。它承担三个职责：

- 验证 agent runtime 是否能完成真实任务
- 暴露 capability、policy、memory、execution API 的设计缺陷
- 为后续 AirJelly、IDE agent、browser agent、knowledge agent 等产品提供内核集成样板

但 VelarOS 的长期价值不在于只做成这一款桌面产品，而在于从这款产品中沉淀一套可复用的 agent 内核：

- 让 agent 能稳定理解任务、规划、执行、等待、恢复和收口
- 让工具、浏览器、工作区、系统、应用连接器等能力以统一方式接入
- 让记忆、知识、执行记录和产物成为可治理的内核状态
- 让不同 AI 产品可以基于同一个内核实现自己的交互层和产品闭环

AirJelly 这类产品应该能基于 VelarOS Kernel 实现。当前桌面应用则是第一个验证这种内核价值的产品。

## 为什么要转向内核

此前的产品表达经历过几个阶段：

1. AI desktop agent：强调桌面感知和主动陪伴
2. 本地 AI OS：强调本地工作区、记忆、工具和网页执行
3. Agent Runtime：开始把执行、工具、记忆和工作区抽成底座

现在需要进一步收口：

VelarOS 当前要做桌面产品，但做桌面产品的方式必须服务内核沉淀。主线不是无边界叠加产品侧功能，而是把 agent 产品都会重复实现、也最容易失控的部分下沉成稳定内核。

如果每个 AI 产品都自己实现 agent loop、工具权限、执行状态、记忆检索、任务恢复、模型路由和工具接入，系统会越来越重、越来越难维护。VelarOS 要解决的是这层共性复杂度。

## 目标用户

VelarOS 现阶段有两类用户：

- 桌面验证产品的终端用户：他们用当前应用完成真实任务，帮助验证内核是否成立
- VelarOS Kernel 的直接用户：AI 产品、AI 工作流和本地 agent shell

长期来看，VelarOS Kernel 面向：

- 桌面 AI 产品，例如 AirJelly 类主动上下文产品
- 编程 agent 产品，例如 IDE、代码工作区、仓库自动化
- 浏览器 agent 产品，例如网页操作、网页研究、自动填写
- 知识和记忆产品，例如个人知识库、项目记忆、长期上下文系统
- 企业或团队 agent 产品，例如内部工具自动化、流程执行、审批协作

终端用户仍然会通过某个具体产品使用 VelarOS。当前 Electron 桌面应用就是第一款这样的产品，但产品实现不能反向绑死内核边界。

## 核心问题

VelarOS Kernel 需要回答的不是“这个产品界面长什么样”，而是下面这些问题：

1. 一个任务如何进入内核，如何被拆解、执行、暂停、恢复和结束
2. 一个 agent 在任意时刻可以看见哪些上下文、工具和权限
3. 一个工具或外部能力如何注册、授权、调用、审计和下线
4. 一次执行产生的状态、事件、产物和失败原因如何被持久化
5. 记忆如何以可追溯、可分域、可治理的方式写入和召回
6. 上层产品如何通过稳定 API 使用内核，而不是 import 内部实现

## 产品边界

VelarOS Kernel 只做平台内核；当前 Electron 桌面应用负责提供第一套完整产品验证闭环。

两者的边界必须清楚：桌面应用可以推动内核演进，但不能把只适用于单个产品的假设写死进 kernel core。

### 内核应该做

- Agent runtime：模型调用、上下文组装、工具循环、多轮执行
- Execution substrate：执行图、任务状态、事件日志、恢复和重试
- Capability layer：工具、MCP、浏览器、工作区、系统和应用连接器接入
- Policy engine：权限、审批、能力可见性、风险分级和审计
- State layer：会话、执行、记忆、知识、产物和运行日志
- Product API：IPC、local API、SDK、事件流和稳定外部契约
- Observability：trace、token、耗时、工具调用、失败分类和 replay

### 内核不应该做

- 不把持续截屏、主动提醒、日报、画像页等产品功能放进内核主线
- 不把某个上层产品的 UI、增长、订阅、运营逻辑塞进核心 runtime
- 不默认后台观察用户所有活动
- 不为某个单一产品写死 prompt、工具和 memory schema
- 不把 Electron renderer 当成唯一调用入口

产品侧能力可以作为桌面验证产品、plugin 或 reference product 存在。当前桌面应用可以先落地必要体验，但沉淀到内核前必须抽象成 product-agnostic 能力。

## 设计原则

### 1. Kernel First

优先建设可被多个产品复用的内核能力。新增能力时先判断它属于 runtime、capability、state、policy、API，还是当前桌面验证产品。

如果一个能力只服务当前桌面产品体验，可以先放在产品侧；只有当它抽象成多个产品可复用的能力时，才进入 kernel core。

### 2. Agent Execution First

VelarOS 的中心对象是 execution，不是聊天消息。

聊天只是一种输入界面。内核必须能描述一次执行的目标、计划、角色、工具调用、状态迁移、等待点、失败原因、产物和最终结果。

### 3. Capability Native

工具不是零散函数集合，而是带生命周期、权限、作用域、版本和审计信息的 capability。

浏览器、工作区、系统命令、MCP、应用连接器、产品私有工具都应该通过统一 capability contract 接入。

### 4. Durable State

内核状态必须可持久化、可恢复、可审计。Agent OS 不能只依赖内存中的 session 和 Map。

一次长任务应该能在进程重启后恢复；一次失败应该能被定位；一次工具调用应该能被回放和解释。

### 5. Policy By Default

权限、审批、作用域和风险控制是内核默认能力，不是 UI 层的附加判断。

上层产品可以收窄策略，但不能绕过内核策略。

### 6. Product-Agnostic Memory

Memory 是内核服务，但内核不绑定某个产品的记忆形态。

AirJelly 可以有事件、画像、偏好和任务；编程产品可以有项目决策、验证经验和代码约定。VelarOS 负责提供 namespace、provenance、write policy、recall policy 和 schema extension。

### 7. Desktop Validated, Headless Capable

VelarOS 先通过 Electron 桌面应用验证内核，再逐步具备无 UI 运行能力。

桌面应用是第一验证产品；headless runtime 是内核成熟后的必要形态。两者不是冲突关系。

## 推荐能力结构

VelarOS Kernel 分为四层：

### Runtime Core

- Agent loop
- Model runtime 和模型路由
- Context builder
- Tool executor
- Execution graph
- Planner / scheduler
- Verification / recovery

### Capability Layer

- Tool registry
- Capability provider
- MCP provider
- Browser provider
- Workspace provider
- System provider
- App connector provider
- Permission and approval policy

### State Layer

- Execution store
- Event log
- Session store
- Memory store
- Knowledge store
- Artifact store
- Trace and metrics store

### Product API Layer

- IPC facade
- Local HTTP/RPC API
- TypeScript SDK
- Event stream
- Product shell integration
- Plugin and capability manifest

## 当前优先级

### P0：Execution Substrate

目标是让 execution 成为内核第一公民。

需要补齐：

- 持久化 execution store
- append-only execution event log
- tool call event 和 artifact 记录
- crash recovery
- resume / retry / abort 语义
- execution replay 和诊断入口
- execution graph 与 UI/debug 事件解耦

### P0：Capability Registry

目标是把工具系统升级成可扩展能力系统。

需要补齐：

- capability manifest
- provider lifecycle
- permission declaration
- scope declaration
- version compatibility
- enable / disable / uninstall
- provider diagnostics
- MCP、browser、workspace、system、product tools 的统一注册模型

### P0：Policy Engine

目标是把权限字符串升级为内核策略系统。

需要补齐：

- one-shot / session / persistent grant
- workspace、browser、app、system 等作用域
- approval receipt
- risk classification
- audit log
- secret broker
- product-level policy override

### P1：Kernel API

目标是让上层产品通过稳定 API 使用内核。

需要补齐：

- `createSession`
- `runExecution`
- `streamEvents`
- `registerCapability`
- `listCapabilities`
- `queryMemory`
- `writeMemory`
- `getExecutionGraph`
- `approve / reject / provideInput`
- TypeScript SDK

### P1：Product-Agnostic Memory

目标是把 memory 从单一记忆表升级为可被不同产品复用的上下文底座。

需要补齐：

- namespace
- provenance
- confidence
- privacy class
- retention policy
- write policy
- recall policy
- schema extension
- memory graph

### P1：Observability and Eval

目标是让内核复杂度可维护。

需要补齐：

- trace span
- prompt/context snapshot
- token/cost/latency metrics
- tool timeline
- failure taxonomy
- replay harness
- scenario eval
- regression benchmark

## 对外表达建议

### 推荐表达

- AI Agent OS Kernel
- 本地 agent runtime 内核
- 面向 AI 产品的执行、能力和记忆底座
- 可嵌入不同 AI 产品的 agent operating layer
- 让 AI 产品复用同一套 execution、capability、memory 和 policy substrate

### 不推荐表达

- 一直看着你屏幕的 AI
- 自动监控桌面的 AI
- 一个更聪明的聊天框
- 单纯的桌面助手
- 主要依赖截图理解用户的产品

## 一阶段成功标准

如果第一阶段做对了，VelarOS 应该能做到：

- 当前桌面应用可以完成真实 agent 任务，而不是只展示 demo 流程
- 桌面应用的核心执行链路通过稳定 API 调用内核
- execution 可以持久化、恢复、诊断和审计
- capability 可以独立注册、授权、禁用和观测
- 工具权限和审批由内核统一执行
- memory 可以按 namespace 和 policy 被不同产品复用
- Electron 桌面应用成为第一款 reference product，但不是内核唯一入口

## 结论

VelarOS 当前必须先把桌面应用做出来，因为内核需要真实产品来验证。

VelarOS 的长期价值不是停留在这一款桌面应用，而是成为这类产品背后的内核。

AirJelly 证明了 agent 产品会需要主动上下文、记忆、任务、提醒、执行和多入口交互；VelarOS 要做的是把这些产品都会重复建设的底层复杂度沉淀下来。

后续一切新能力都应优先服务于内核：

- 更稳定的 execution
- 更通用的 capability
- 更可治理的 policy
- 更可复用的 memory
- 更清晰的 product API

产品功能可以先在桌面验证产品中生长。只有被验证为通用能力后，才应该下沉为内核能力。
