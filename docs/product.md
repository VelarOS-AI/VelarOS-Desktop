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

## 桌面产品核心愿景：记忆树

VelarOS 桌面产品的长期差异化入口是“记忆树”，而不是关系图、时间图或更大的聊天记录列表。

记忆树把用户主动授权采集的任务、沟通、项目、偏好、兴趣、纠错和成果，组织为 Velar 对自身角色的自传式记忆与成长轨迹。根系保存证据，项目和任务成为经历枝条，用户画像、兴趣和偏好作为营养；主干保留 AI 历史身份时期，任意时刻只提炼一条全局主线。后台“记忆生长”任务在用户空闲且设备资源允许时，对新证据进行清洗、归并、压缩、冲突处理和身份综合，再生成可追溯、可回滚的新树版本。

这项能力同时服务两个层面：

- 桌面产品层：用户可以看到自己的项目、任务、画像与兴趣如何随时间生长，并沿任意分支回看完整演化过程。
- Kernel 层：沉淀可复用的 evidence、provenance、lineage、curation、tree projection、recall policy 和 background maintenance 能力，但不把树的视觉表现写死进内核。

产品必须坚持用户所有权：不默认观察 VelarOS 之外的所有活动，不把一次模型推断直接写成稳定画像，任何结论都可查看来源、纠正、忘记、排除和重建。

已冻结产品需求见 [memory-tree-product-requirements.md](./memory-tree-product-requirements.md)；待工程评审的候选技术架构见 [memory-tree-product-architecture.md](./memory-tree-product-architecture.md)。实现开始前仍需冻结数据库表结构、阈值、API、迁移与性能预算。

这份规格也是后续记忆相关产品能力的根基。项目记忆、任务记忆、用户画像、兴趣、偏好、方法、主动建议和跨产品 AI 身份都必须扩展统一的 Evidence / Concept / Episode / Claim / Relation / NutrientSignal / IdentityEpoch 模型，再投影为版本化的 TreeSnapshot / TreeDiff；不得在树之外新增第二套长期画像、摘要或召回真相。

记忆树第一阶段坚持本地优先。未来可以提供可选的 VelarOS Cloud 加密备份、版本恢复和多设备同步，作为付费增值服务；云端不取代本地权威副本，拥有树可视化 entitlement 的用户无需开通云端服务也能完整使用本地树。本阶段不实现云端能力，只在产品路线中保留该方向。

所有用户共用同一套默认开启的自动记忆与 MemoryDream，也都可以关闭、主动忘记或排除来源。普通用户的隐藏树同样在本地生长并参与 AI 召回，只是不展示 Tree 页面；年度与永久 entitlement 只控制可视化资格。树达到成熟阈值后，长期用户才解锁侧栏入口；普通用户升级时若隐藏树已经成熟，可以立即揭晓，形成“原来它一直在成长”的惊喜。

记忆树采用可塑性遗忘，而不是数据库式永久索引：只保留提炼后的关键 Evidence，记忆会随时间和相关性降权、沉睡并退出日常召回；用户明确“用力回忆”时可以扩大检索范围重新唤醒。普通来源删除和用户主动忘记默认只削弱权重，不做日常化的单条永久删除；设置的隐私治理区另保留一条受限的确定性“彻底清除”通道（加密擦除：确认后立即在所有查询面不可见，后台清理应用管理副本并验证，历史中留下 redacted 占位），服务于秘密误入补救、强隐私诉求与法规要求。应用卸载或账户级数据擦除属于独立存储治理。

健康、财务、情绪和关系等敏感生活信息不被类别级排除，它们可以作为高隐私级别的营养影响 AI 理解；但必须区分事实与推断、最小化内容并严格阻断密码、Token、私钥等秘密进入长期系统。

隐私内容优先采用索引式记忆：保存“什么、在哪里、最后何时观察到、来源指针是什么”，不保存截图和完整正文。需要细节时再在当前权限下读取原始来源，使 AI 能记得重要线索而不把用户隐私复制进长期记忆库。

记忆相关模型由用户自行配置。本地或远程 provider 都可以参与整理；用户选择远程模型后，系统只发送最小化 Evidence、脱敏索引和必要权重，不发送原始截图、完整隐私正文或秘密数据。

树的用户界面采用高品质自然形态 Canvas，而不是节点关系图。分支点击后在原位舒展并保持连接主干，时间、亲和关系和发展历史都应编码在树的生长结构里。首次解锁与新的重大 Identity Epoch 播放一次生长动画。全产品首次使用气泡由独立 Onboarding 基础组件负责；记忆树内部的主干、分支、来源与历史引导由 Canvas 自己绘制和播放。

记忆树采用“抽象自然的数字生命”风格，延续 VelarOS 的黑白灰主题并克制使用主题色。主干、主枝、细枝、分叉、枝节、芽、叶、果实和沉睡枝叶具有稳定的产品语义。AI 当前身份不作为固定标语常驻；用户聚焦主干时，才看到当前自我认知及可追溯的历史身份阶段。

用户通过纠正事实和关系影响树的后续生长，而不能自由拖拽树形或直接手写 AI 身份。敏感记忆默认使用模糊名称，主动选择后才展示允许保存的最小详情。MemoryDream 默认自动提交版本化、可回滚的成长；冲突不会打断用户或静默覆盖，而是保留为可追溯的不确定节点。

Settings 提供独立的“记忆”顶层 Tab，集中自动记忆、来源、MemoryDream、模型、隐私、树展示和治理能力。MemoryDream 分为即时整理、空闲整理和深度生长，默认智能调度。模型只提出记忆变化；本地确定性程序始终掌握隐私清洗、结构校验和最终提交，Identity Epoch 等重大成长还必须经过一次隔离复核。

用户界面统一使用“记忆”“记忆树”“记忆生长”“立即整理”“年轮”“深层回忆”和“成长阶段”。`MemoryDream` 与 `IdentityEpoch` 只作为内部技术名；“做梦”保留为理念和动画隐喻，不作为普通设置项名称。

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
- Concept / Episode / Claim / Evidence / Relation 统一意义模型
- 稳定树投影、版本 diff 与树路径召回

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
