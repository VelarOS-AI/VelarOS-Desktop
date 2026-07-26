# VelarOS 内核宪章（Kernel Contract）

> 状态：内核边界的**唯一裁决依据**。本文记录三轮 kernel 架构对抗评审（共 22 个评审 agent，归档
> wf_48b8797c-93a / wf_96497c04-ba4 / wf_f124f0c9-f5b）定稿的"重生架构"：判决、分层、契约、
> 冻结清单与处决清单。后续任何并行开发实例（人类或 AI）在"某能力属于内核还是产品""某接口是否
> 可动"发生分歧时，以本文为准；本文未覆盖的新判决须先并入本文再落地。
>
> 分工互引：本文管**内核横向边界**（什么进核、契约形状、冻结区）；
> [kernel-evolution-plan.md](./kernel-evolution-plan.md) 管**纵向路线**（Phase 0–8 演进节奏）；
> `ecosystem-repo-topology.md` 管**仓库拓扑**（终局分仓与孵化簇布局）；
> `mod-architecture-blueprint.md` 管**贡献点模型**（声明式 manifest 与 mod-loader）。
> 四者冲突时，边界判决以本文为准，路线节奏以演进计划为准。

> **2026-07-25 微内核终裁（覆盖旧口径）**：此前“Kernel 是纯库而不是服务”“Agent loop /
> ToolRegistry / SessionStore 属于 Ring 0”“`agent-runtime` 改名就是 Kernel”以及执行协议包含
> `bindWorkspace` 的表述，自本裁决起全部失效。Kernel 的正式产品形态是**独立共享 Kernel Service**，
> 以 transport-neutral protocol + Local RPC + SDK 对外；Ring 0 只保留 module host/lifecycle、
> protocol/RPC、通用 session/run identity、capability registry、permission broker、event stream、
> namespaced state 与不透明 `ScopeRef` / `ResourceRef`。Agent、Model、Workspace、Computer、System、
> Office、Browser、Memory 全是可注入模块；Desktop、Workbench 与其他应用只是产品装配者。
>
> 当前代码处于分阶段兼容迁移：新 protocol/SDK/Host 与首批注入端口先落地，旧包和旧直连随后按
> 能力域逐项退出。本文描述的是目标边界；除非对应 import 棘轮、独立构建、运行测试和产品装配验证
> 都已通过，不得宣称旧耦合已经清零或物理拆仓已经完成。

---

## 1. 核心判决记录

下列判决以 2026-07-25 微内核终裁为最高优先级。历史实证继续有效，但由历史实证推出的旧 Ring
归属若与终裁冲突，以终裁为准。

### 判决一：Kernel = 独立共享服务 + transport-neutral microkernel

- **裁决**：Kernel 是可独立启动、被多个官方产品共享的服务。核心实现保持 transport-neutral，
  Local RPC 是 Desktop / Workbench 的默认绑定，SDK 允许测试与受控嵌入；这两种入口必须使用同一
  模块 Host、权限门、事件流和状态语义，不能形成两颗内核。
- **单写者**：Kernel Service 是所属数据根和运行账本的单写者。产品壳不得各自维护一份 Kernel
  状态，再用同步补丁拼一致性。
- **多产品**：web、CLI 或无界面消费者不要求 Electron，但它们连接的是同一份 protocol/SDK，
  不是把 Agent、Workspace 或 Memory 重新编进“另一个 Kernel”。
- **推论**：`requestSingleInstanceLock`、数据根 lockfile、endpoint discovery 和 schema version
  gate 属于 Kernel Host/Service 部署层；它们不是 Desktop 产品协议。

### 判决二：Agent 与上下文治理整体出 Ring 0

轮 2 曾判"上下文治理（注意力路由 / 压缩 / turn-context / 自动召回）是 kernel core 不可拆内脏"。
**本轮推翻**，双实证：

- **活消费者证伪**：web 桥（提交 `c13cbbe30`）是**零治理、零历史、零压缩**的嵌入方。它只消费
  ToolRegistry + ToolExecutor + Policy + WorkspaceRootService，完全绕过 KernelSessionController 与
  ProviderRequestCompiler，切割线干净（粘合仅 `apps/desktop/src/main/bootstrap/Composition.ts:328-405` 约 80 行）。
  若治理真是内脏，这个消费者不可能活着。
- **pi 的刀法**：pi（badlogic/pi-mono → earendil-works，网络实取高置信）的 `agent-core` 连
  SessionManager 与 compaction 都不装——治理住在 `coding-agent` 产品层，形态是"默认实现 +
  `CompactionEntry` 数据契约 + `session_before_compact` 钩子可整体接管 + settings 可整体关闭"。
  60k stars + OpenClaw 证明这个刀法撑得住真实生态。
- **churn 方向性证据**：web 桥单提交掉头删掉的是协议镜像 + ModelHost（上下文归属层），存活的是
  ToolRegistry / Executor / Policy（执行层）。反复重写的层不配进核。

**终裁后的判决**：Agent loop、工具执行语义、请求编译、上下文治理、SessionStore 实现与
`CompactionEntry` 都属于 Agent/Context 模块，不进 Ring 0。Kernel 只提供模块生命周期、通用
session/run identity、权限调用、事件与 namespaced state；它不校验 provider request，也不理解
“压缩”“提示词”“tool result”等 Agent 域概念。需要跨产品稳定的 Agent 数据契约，由 Agent 模块
自己的版本化 capability protocol 提供，不借 Kernel protocol 扩张产品语义。

### 判决三：记忆与上下文是两个域，永不合并

- **依赖图实证**：`agent-runtime` 对 `@velaros-ai/memory` **零 import**，唯一粘合是 Composition.ts
  约 20 行接线。
- **裁决**：上下文治理 = Agent/Context 模块的 provider 请求编译策略；记忆 = 跨会话持久的独立
  能力模块。二者都经 Kernel SDK 注册 capability/service/event，不进入 Ring 0，Kernel 永不知道
  “记忆”或“上下文压缩”的产品含义。判据 = 数据所有权 + 模块生命周期 + scope/permission 契约。
- **红队关键修正**：**冻端口不冻 schema**——memory-tree 第六轮修订模型尚未实施，现行 DDL 是判死刑
  的旧模型；`kernel-protocol` 不得提及任何记忆表形状。

### 判决四：破坏性重建只授权炸结构，不授权炸行为基线

"破坏性重建 / 终极重构 / 多人并行维护"的授权覆盖**结构**，不覆盖**行为**。agent-lab 六套件电池、
friction 门、实测校准常数、孤儿自愈等故障抗体是几十小时真机实验换来的**实验数据**，不是架构意见。
安全边界一句话：**任何一步搬迁，friction 门在搬前搬后都必须绿；常数只能被新实验推翻，不能被新架构
删除。** 重生走绞杀者路线（strangler），不走大爆炸。

**2026-07-25 用户修订（行为资产解冻）**：真机行为未必是好的——行为资产从「冻结」降级为
**「可审可改」**。改动纪律：①改行为必须给判决（当前行为哪里不合理 → 新形态为何更对），落在
提交/报告的「行为修正清单」里，禁静默改;②故障抗体可以重写**形态**，但它所对付的故障场景必须
被显式接住或显式判定已消亡——不许只删不接;③校准常数可以重新推导，变更须标注依据并在下一次
真机批复验;④验收仪器（电池/门/快照）仍然不许删——它们是验证行为改动的手段本身。

---

## 2. 四环分层

**入核判据两条**（任何一项若违反，就出核）：

1. **pi 判据**："if I don't need it, it won't be built"——某能力若存在**至少一个合法产品**不需要它，
   它就出 Ring 0。Agent、模型、工作区、桌控、浏览器和记忆均有合法缺席场景，因此全部出核。
2. **churn 判据**：反复被重写的层不配进核。web 桥掉头杀掉的层（协议镜像 / ModelHost）永久出核，
   只保留所有能力模块共同需要的宿主机制与不透明契约。

### Ring 0 —— Kernel Service 微内核（冻结区，改核是例外事件）

Ring 0 的最小完整集只有：

1. **module host / lifecycle**：descriptor 校验、确定性依赖解析，以及
   `register → activate → ready → suspend → dispose`；激活失败必须回滚。
2. **protocol / RPC / SDK**：协议版本、握手、调用信封、错误与 transport binding。
3. **generic session / run identity**：只标识生命周期与归属，不解释聊天、工作区或 Agent 回合。
4. **capability registry**：`provides` / `requires` / 版本与健康状态；不内建具体 capability。
5. **permission broker**：所有能力调用的集中授权检查，默认 deny，产品策略只能收紧或提供明确
   decision，不能旁路。
6. **event stream**：模块生命周期、能力调用、权限与运行状态的通用事件。
7. **namespaced state**：模块隔离的状态命名空间与 storage projection 接口，不认识业务表。
8. **opaque refs**：`ScopeRef` / `ResourceRef` 只携带 identity 与 owner；解释权属于提供它的模块。

**明确不进 Ring 0**：Agent loop、tool registry/executor、Model、Workspace、Computer、System、
Office、Browser、Memory、Knowledge、SessionStore 实现、上下文治理、提示词、MCP、hooks 产品命令、
任何 UI 或 Electron 假设。

### Ring 1 —— 官方能力模块（按产品注入，可替换 / 可整体缺席）

- **Agent 模块**：Agent loop、tool registry/executor、Agent session、上下文编排与 Agent 事件投影。
- **Model 模块**：provider、模型目录、请求/响应适配与密钥 broker 对接。
- **Workspace 模块**：工作区 scope、文件/项目事务与 workspace 工具；只由它解释对应 `ScopeRef`。
- **Device 模块**：Computer、System、Office 按能力独立注册，可用 sidecar/worker 隔离。
- **Browser / Memory 模块**：保持独立产品与发布生命周期，经 Kernel SDK 接入。
- **SessionStore**：如果某 Agent 产品需要，可作为 Agent 模块依赖或独立 storage 模块注入，不是
  Kernel 的通用会话实现。
- **治理管线六 stage**（ContextAssembler 官方实现，拆 ProviderRequestCompiler 1072 行单体）：
  ①history-sanitize（`repairHistoryStructureForProvider` 孤儿自愈）②attention（ContextAttentionRouter
  整器官平移成 stage，replay 落盘 / outcome 回学保留）③retained-context（ContextWorkingSetOS 的
  provider-visible blocks）④compaction（microCompaction 边界 + distill 折叠，产物写成 `CompactionEntry`
  追加进 SessionStore）⑤tool-result-rewrite / dedupe / reclaim ⑥budget 钳制。stage 契约
  `(draftRequest, sessionView, budget) → draftRequest + rewriteSignals`；**必须带共享 scratch 上下文**
  避免每 stage 重复全量扫描（性能悬崖风险）。
- **turn-context 八源协议**（`memory.recall` 第 8 源、`rendererVisible:false` 是标准形态非特例）、
  **MemoryTurnRecallCoordinator**、提示词组装：全是对话 host 的装配选择。
- **SubAgentDispatcher**：保留但放 Ring 1，不进核。
- **扩展宿主**：文件式扩展加载（对齐 `storage/skills/*.md` 先例）、resources_discover、热重载。
- **权限策略模块**：standard-open 低风险自动放行等策略在此，permission broker 机制在 Ring 0。

**四通道一执行路（2026-07-23 用户裁决，经 2026-07-25 微内核裁决校正归属）**：工具接入通道有
四——①内置包 ②能力 mod（ModManifest 贡献轴）③**MCP 服务器**（外部工具经 MCP 适配器注册为
标准工具描述符，进程外运行天然隔离，是用户按需自扩工具的近期主通道）④用户本地定义（local-dev
信任级，外部代码执行门控随成交稿 M5，不提前）。四通道进入同一个 **Agent capability module**
执行面，由该模块统一 ToolRegistry / ToolExecutor / schema 锁与 generation snapshot；Kernel Ring 0
只负责模块生命周期、能力路由、默认拒绝的 permission broker、通用引用和事件，不持有工具语义。
所有危险操作仍须通过 Kernel permission broker，因此没有安全旁路。**hooks 命令面同等立住**：
velaros-hooks 属于 Agent/产品能力模块的正式命令面，hookCommands 是模块贡献轴
（kind+schema+handler+gate），不是 kernel-host 内建能力，也不是调试后门。

**设置贡献轴（2026-07-23 用户裁决）**：插件/mod 可向设置页注册控件——数据半壁走 `settingsSchema`
（内核轴，声明式），渲染半壁走 `settingsRenderers`（壳级轴，不透明信封透传）；**Desktop 提供
基础分类框架**（模型 / 权限 / 插件 / 外观等基类），mod 的设置区挂进既有分类，不自立顶级分类
（分类新增是壳的产品决策）。与"模型分配控制面收口"并行不悖：基础面只留开关，扩展面按 mod
划分注册。

**空间可组装是核心验收（2026-07-24 用户裁决："最核心的是那几个工作区"）**：工作区必须做到
**随时创建组装出新的工作区**——机械定义：新增空间 = 一份 descriptor 声明（文案/图标/工具面
策略/常驻工具集/turn-context 源集/绑定语义 root|site|none）+ 既有能力组装，**零分派点代码
改动**。既有三空间（system/project/browser）**保留并做成预制菜**——重表达为首批官方预制 descriptor
（行为一丝不变，只换身份：硬编码枚举 → 预制声明；既是组装能力的存在性证明，也与双色 preset、
整合包同构：官方预制 + 用户可组装）。实施三阶段：①descriptor 模型+注册表+会话声明式 spaceId（随 WS2
会话模型落）②190 分派点改查表（noEnumDispatchRegression 棘轮分批）③注册轴开放（browser
空间由浏览器能力包贡献，随 mod-loader 批）。

**Workbench 独立 IDE 化（2026-07-25 用户裁决）**：desktop **不再保留 workbench 工作台页面**
（/workbench 平级页整体摘除；聊天页内嵌编辑器按聊天页组成部分另论）；workbench 自建
**起手页**（VS Code / IDEA 式欢迎页：新建项目 / 打开项目 / 最近项目），以 sibling 仓
`../VelarOS-Workbench/apps/workbench` 独立应用为主体**做成真正的 IDE 产品**。desktop 侧
依赖 workbench 页面的链路（hook workbench 窗口先行 / 侧边栏入口 / 定时任务投递面）随摘除
逐一改判去向（迁独立 app 或退役），摘除前先做依赖侦察。

**宿主×空间按需注入矩阵（2026-07-25 用户裁决）**：三个工作区（system/project/browser）都是
**按需注入的能力包**——每个宿主产品自己组装空间集，这是空间可组装地基（SpaceRegistry 开放 id

- descriptor 声明式）的产品兑现：

* **Desktop**：注入全三空间；未来可注入自定义工作区或更多空间（空间市场方向）。
* **Workbench**：专门做项目的**增强项目工作区**（IDE 级设施独占），可能再注入**浏览器工作区的
  简化版**（子集能力包——descriptor 组装天然支持子集）。
* **浏览器插件**：注入**日常（system）工作区** + 保留**轻量写代码编辑能力**（project 空间的
  轻量子集）。
* **浏览器插件单开一个项目**，与内核绑定成为一个整体（kernel-bound 独立仓，见拓扑）。
  推论：空间不是产品的属性而是**可分发的能力包**；「简化版 / 轻量子集」说明 descriptor 的组装
  粒度要支持按能力位裁剪（同一空间在不同宿主注入不同子集），这与整合包 lockfile 模型同构。
  **铁律（用户强调）：上表只是初始组装，不是封闭集合——每个宿主的空间注入轴必须保持开放可拓展**
  （extension 未来可注入更多空间、workbench 可增注入、desktop 可装自定义空间）；任何宿主不得把
  空间集烧死成编译期封闭枚举，注入面走注册表（SpaceRegistry 先例），拓展=装包不改宿主代码。

**Desktop 项目工作区收窄为纯粹面（2026-07-25 用户裁决补充，当日二次收紧为终形）**：desktop 的
project 工作区只保留**最基本能力**——对标 codex / Claude Code 的纯 coding-agent 形态。
**终形（用户二次裁决）**：desktop **内嵌 workbench 完全去掉**（WorkbenchEmbeddedKernel 及其
共享闭包整体退出 desktop）；/light 轻量编辑窗**也归 workbench**；desktop 只剩**一个轻量的
代码查看侧边栏**（文件树 + 代码查看）——**编辑能力保留架构可能性但当前不接线**（查看器组件
留 editable 开关，不接保存/变更链）；**自动补全、格式化、重命名等重能力全部只在 workbench**。
agent 工具链零损失不变：codegraph 后端 + code_* 工具 + TypeScriptProjectHost 等 agent 依赖
全留（它们服务 agent 不服务 UI）；AI 改动审阅走聊天卡（conversation-ui 的 diff 卡），不再有
IDE 式 aiChanges 面板。终局效果 = desktop 对 @velaros-ai/workbench 的 UI 依赖清零。
**落地（2026-07-24 执行片 2）**：内嵌闭包 + `/light`/`/file-history` + `runtime/workbench`
适配层整体删除；新查看器 = `features/codeViewer/**`（纯读四通道 + workspace git 装饰,零
@velaros-ai/workbench import）；desktop `package.json` 依赖已清零；main 侧 Workbench_* 通道收窄为
`Workspace_Project*` 通道：纯读目录/文件/搜索 + RunCommand（聊天控制台）+
SyncCodeGraph（codegraph 同步），并统一执行 `sessionId + projectRoot` 授权。
**修订（2026-07-24 用户裁决,撤销片 2 行为修正 5）**：office 内嵌预览（docx/xlsx/pptx）**保留
在 desktop**——但不硬编进查看器内核,以**预览渲染器拓展面**承载：codeViewer 增
`CodeViewerPreviewRendererRegistry` 声明式注入点（§12.9 封闭形态 + ToolRenderRegistry 同款
静态注册表,按扩展名/mediaType 匹配 pane 渲染器）,office 预览 = 首个注册的拓展渲染器
（desktop 装配点注册,lazy 引中立包 `@file-viewer/*`,字节走 System_ReadLocalAttachmentFile）;
未命中注册器走既有降级链（文本/二进制提示）,命中后渲染失败/超大降级系统默认应用打开
（System_OpenPath）。拓展面未来可注册更多预览器（pdf/notebook 等）,其他宿主可不装或另装——
与「宿主×空间按需注入」「拓展=装包不改宿主」铁律同构。agent office 工具族
（@velaros-ai/office-tools）与此无关,一直零损保留。composer 做成 conversation-ui 的可移植原子——功能全面
（技能提示 / @ 提及 / 命令菜单 / 附件 / 语音 / 模式切换），全部扩展面为**具名注入点**（§12.9
封闭集合：SkillHintProvider / MentionSource / CommandMenuItem / 动作按钮 slot 等，宿主注入
实现），状态经 props/投影零 store 耦合——**随时复制到别的地方用**。随 conversation-ui 四原子
之后作第五原子入包。

**可观测性重构（2026-07-24 用户裁决）**：agent 执行的可观测性收敛为 kernel observability 域——
**脊柱 = 会话账本 + 执行账本**（append-only、全类型 entry，天生可审计重放）；散装机制收敛其上
（context-replays / 注意力 outcome 回学 / StreamSnapshots→WS2 持久账本 / get_debug 钥匙 /
agent-lab 全量归档）；span 模型覆盖 model/tool/memory/policy 四类 + token/cost/latency 指标；
**数据契约走协议开放数据面**（观测 entry = custom entry 类型学，自带渲染）；消费面三个：
get_debug / agent-lab / 未来 UI 执行时间线（新界面组装件）。对应 kernel-evolution-plan
Phase 8 提前为主线，随 WS2-B 之后落。

**执行模式能力化（2026-07-24 用户裁决）**：计划模式 / 目标模式 / 方案模式等执行模式做成**小的
能力拓展**——一个模式 = ExecutionModeDescriptor 声明式捆绑（提示词段 + 工具面投影 + 会话粘性
规则 + 完成语义，如方案模式"批准后自动退出"），经注册表装配；三个官方模式重表达为首批预制
descriptor（行为不变），新模式=纯声明零改码。抽取时顺带优化去重（模式逻辑现散在提示词构建 /
工具门控 / promptFeatures 粘性三处）。实施乘 prompt-context-assembly 吸收单元（kernel 吸收的
最后一块）同批。

**装配即注册（2026-07-23 用户裁决）**：工具合集与空间集合一律经**注册面**装配——工具包出
manifest 声明（名字 / 分类 / 空间可见性 / 常驻性），空间由 descriptor 注册轴声明（browser 空间
由浏览器能力包贡献）；**禁止硬编码合集清单与枚举硬分派**（`ToolCollections` 手工合集与
`WorkspaceSpaceKind` 分派点是处决对象，`noEnumDispatchRegression` 棘轮护航）。注册语义按
成交稿 v4：VS Code 式声明贡献点、discover→validate→resolve→activate、封闭轴集合官方演进——
可注册 ≠ 运行时插件乱插。

### Ring 2 —— 卫星产品（独立生命周期）

- **记忆库**（升格独立产品，"AI 应用的数据库"，见 §8）。
- **浏览器运行时**（4 engine + kernel 契约，CDP 超集 + catalogRevision 续租）。
- **Workbench**、**Agent 产品包**、**Workspace 能力包**与 **Computer/System/Office 设备能力包**。

Ring 1 与 Ring 2 的区别是发布和部署生命周期，不是“能不能注入”：二者都必须是 Kernel SDK
消费者，都不得被 Kernel 反向 import。

### Ring 3 —— 产品装配者（shell）

Desktop Electron、Workbench、web 桥浏览器插件与其他应用只负责选模块、给配置、提供权限交互 UI，
再通过 SDK/Local RPC 连接 Kernel Service。产品可以选择不同的 Agent/Workspace/Browser 组合，
但不能自行复制 module host、权限门或共享状态成为第二真相。

---

## 3. 单一 Kernel API：模块 ABI + 能力调用

Kernel API 不再把 Agent 的“执行层 / 会话层”提升为内核分层。它只暴露两组正交、产品无关的契约：

- **模块 ABI**：module descriptor、依赖解析、生命周期、service registration、health 与 dispose。
- **能力调用**：`callCapability`、permission decision、event subscription、namespaced state，以及
  `ScopeRef` / `ResourceRef` 的不透明传递。

Agent 模块可以在自身 capability 下提供 `runTurn`、会话六动词、工具目录与 Agent 事件；Workspace
模块可以提供文件事务；Computer 模块可以提供桌控。它们的领域协议由各模块拥有，Kernel 只路由
信封并执行共同权限与生命周期规则。

### 核心动词

- `handshake() → { protocolVersion, kernelVersion, modules }`
- `registerModule(descriptor)` / `activateModule(id)` / `suspendModule(id)` / `disposeModule(id)`
- `listCapabilities()` / `callCapability({ capability, operation, scope, input })`
- `requestPermission(...)` / `subscribeEvents(...)`
- `openStateNamespace(moduleId)` / `resolveResource(ref)`

`bindWorkspace` **从 Kernel protocol 删除**。Workspace 是具体能力模块，不是 Kernel 概念；调用方
把 Workspace 模块签发的 `ScopeRef` 传给需要该 scope 的能力，只有 owner module 可以解释它。

### 快照与失效规则

- 模块注册阶段只声明 capability 与依赖；进入 runtime 阶段才得到受限的 activation context。
- 每个 Agent turn 或能力批次固定一份 generation snapshot。注册表变化只影响下一批，不修改运行中批次。
- suspend/dispose、lease 过期或 generation 更新后，旧 runtime context 必须 stale-reject。
- 模块状态写入自己的 namespace；需要产品数据库视图时由模块做 storage projection，Kernel 不拥有
  Workspace/Agent/Memory 表结构。

---

## 4. ApprovalPort 安全契约

三层分立，机制不可旁路：

- **机制（Ring 0，不可旁路）**：任意 capability 调用在 dispatch 前进入 permission broker；
  destructive 调用无已解析 approval decision 即拒绝执行。旧 Agent `ApprovalPort` **已落地**
  （2026-07-23，`@velaros-ai/core` 的 `src/tool-contract/approval.ts`，
  已迁出至 kernel 仓 `../VelarOS-Kernel/packages/core/src/tool-contract/approval.ts`）：
  两动词 `awaitConfirmationDecision(message, abortSignal?, options) → ApprovalDecision` +
  终止型 `awaitConfirmation(…) → void`（拒绝抛 PERMISSION）；风险分类复用
  `ToolConfirmationDecisionOptions`（approvalRisk / riskScope / requireManualApproval），未造平行
  风险模型。Desktop 适配器 = execution 本体（`ToolExecutionApi` 结构上即满足端口）；headless =
  `defaultDenyApprovalPort`。全仓审批读取已零 `ctx.execution` 残留（顺带堵住 ScheduledTask
  headless 静默删除洞）。
- **策略（Ring 1）**：standard-open 低风险自动放行等策略；Agent `tool_call` 钩子或任意模块策略
  **只能收紧不能放宽**，不能越过 permission broker。
- **UI（Ring 3）**：Desktop = 确认卡对话框；无审批通道的 host（web 桥）= **设计式 deny**，
  不是今天 `ctx.execution!` 的 null 崩溃事故式拒绝。

**默认实现 = deny。** 与 pi 不矛盾：核不内置权限**策略**（学 pi），但内置不可拆的**决定检查点**
（VelarOS 是消费级桌面，破坏性命令硬门化是用户已裁决 `e5189559`，在此端口上表达，不在内核枚举 UI）。

**现行两处雷点点名处决**：`Execute.tool.ts:279` 的 `ctx.execution!` 非空断言，与 `@velaros-ai/workspace`
（Capabilities 仓内独立包 `../VelarOS-Capabilities/packages/workspace`）的 `approval-context.ts` `withApprovalContext` 的
AsyncLocalStorage null 陷阱。迁移期须审计所有
`buildToolContext` 调用点（尤其 `WebConversationToolService` 的 null execution 路径），否则默认 deny
上线即摩擦电池全红。

**单路不变量电池**（常设回归门）：同一危险操作脚本分别从会话层与执行层进入，断言二者走的是
**同一条执行路径**、拒绝行为逐字一致。分层严格化后这应是恒真式——电池的职责是防止未来有人给
会话层开第二条执行路。绕过压缩 / 注意力路由是合法的（治理不是安全层），安全不变量只在执行层
一处表达。

---

## 5. Agent 模块钩子拓扑（约 15 个，pi 蓝本）

以 pi 的 15 钩子为蓝本收敛 Agent 模块内部扩展点，替代 293 频道级细粒度暴露。它们**不属于
Kernel Ring 0**：Agent 模块负责派发与 generation snapshot；Kernel 只提供模块生命周期、权限门和
通用事件。权限相关 hook 只能收紧 Kernel permission decision。

| 钩子                                                                    | 语义                                                    |
| ----------------------------------------------------------------------- | ------------------------------------------------------- |
| `input`                                                                 | 三态 `continue \| transform \| handled`                 |
| `tool_call`                                                             | 可阻断 + input 可改参（**权限门挂这里**）               |
| `tool_result`                                                           | 可改写                                                  |
| `context`                                                               | 每次 provider 调用前改消息                              |
| `before_agent_start`                                                    | 会话启动前                                              |
| `session_start`                                                         | 带 reason：`startup \| reload \| new \| resume \| fork` |
| `session_shutdown`                                                      | 会话关闭                                                |
| `session_before_compact`                                                | **治理接管点**（可整体替换压缩）                        |
| `before_provider_request` / `after_provider_response`                   | provider 请求前后                                       |
| `resources_discover`                                                    | mod 贡献资源路径                                        |
| `tool_execution_start` / `tool_execution_update` / `tool_execution_end` | 工具执行生命周期                                        |

---

## 6. 模块数据契约

### 会话树 entry 类型学（进 Agent capability protocol，不进 Kernel protocol）

`MessageEntry` / `CompactionEntry` / `CustomEntry` / `CustomMessageEntry` / `ModelChangeEntry` /
`BranchSummaryEntry`，均含 `parentId` 树形指针。一切治理产物（压缩 / handoff / 蒸馏折叠 / branch
summary）都是**带类型的会话条目**，可审计可重放——把现有散装机制统一成 entry 类型学。
entry 类型集**开放追加，不开放修改**。这些是 Agent 模块契约，不得污染通用 Kernel wire。

### 转录形状锁定

`ModelMessage` 形状 + `toolCallId` 身份在 **Agent 模块协议**锁定——工具调用与结果的配对身份是
Agent 消费者之间的稳定契约，不是所有 Kernel 模块必须理解的类型。

### 开放数据面（"为用户还没想到的东西留空间"）

三层机制，不是预留抽象接口：

- **`appendEntry(customType, data)`**：custom entry，落盘不进上下文，`session_start` 可重建。
- **`sendMessage({customType}, {deliverAs})`**：custom message，进上下文参与推理。
- **`registerEntryRenderer`**：新数据类型自带渲染。类型自 declare，内核不枚举用途，壳层当不透明信封
  透传。**渲染需壳层沙箱边界**（custom entry 任意类型 + 自带渲染是 XSS / 注入面，"为未知留空间"不能
  变成"为攻击留空间"）。

### 工具契约演化垫片

工具定义契约新增 `migrateInput(oldSchemaHash, input)` 迁移点（pi `prepareArguments` 教训）：会话一旦
树形化成长寿命资产，恢复旧会话时新旧 schema 桥接是一等公民问题。现有 `check:schemas` 保形基线只防
退化，不解决桥接。

### wire 形状裁决记录（kernel-protocol v0 落地时，2026-07-23）

泛化 web 桥实测形态进协议包时的六项裁决：①**版本双轴**——KernelProtocolVersion（契约语义轴，
协议包持有）与各 transport 绑定版本（如 web 桥 BridgeTransportProtocolVersion，帧/重连细节）
是两根轴，不合并；②租约字段正名 `id`→`contractId`、`revision`→`catalogRevision`（宪章词汇表
为准）；③`acknowledgedAt` 不进泛化租约（ack 是 transport 会话态，非契约形状，web 桥内部保留）；
④**两种 denied 分立**——租约层拒绝（revision 失配，派发前，`LeaseDeniedResponse` 携最新
revision）与结果信封 `status:'denied'`（权限拒绝，派发后）是两个 wire 类型；⑤strict
`ModelMessage`（role 枚举 + text/toolCall/toolResult parts，toolCallId 身份）定为 §6 转录锁定
的规范 wire 形，`DebugModelMessage` 降为内部调试形；⑥协议面一律 `z.strictObject`——Forgiving
是模型输入边界的宽容，协议是版本化契约，两者不混。

### per-host 目录投影

`projectCatalog(hostId) → 窄化 schema + 改写描述 + 按宿主已有能力剔除工具族`。工具目录不再是全局唯一。
先例：`dispatch_agent` 在官网目录被窄化（白名单 9 入参 + `additionalProperties:false`）——转正为
可编程投影层，"没想到的嵌入方"靠投影接入，不改核。

---

## 7. 记忆三端口（冻端口不冻 schema）

记忆库对 kernel 的**全部接口 = 三端口**：

1. **turn-context 源注册**（`memory.recall` 是 turn-context 的一个源）；
2. **工具注册**（`save_memory` 等经 ToolContext DI，web 桥上外部大脑已实际消费）；
3. **会话事件订阅**（capture 端口）。

**永久不变量**：kernel 对 `@velaros-ai/memory` **零 import**（arch-guard 棘轮锁死，今天已为真）。
memory-tree 第六轮模型 DDL **永不进协议包**。三端口之外一定会有人想加"第四个口"（如治理管线直接
查记忆）——必须守住：任何记忆参与上下文都走 turn-context 源这一个口，否则两域重新长死。

---

## 8. 记忆库独立产品

- **形态**：双态一核。本体 = 嵌入式引擎（in-process 库，像 SQLite/DuckDB），打开一个 `memoryDataRoot`
  （五物理根布局，单写者）；薄壳 = `velaros-memory serve`（回环 HTTP/WS，同一动词面）+ `--mcp` 投影。
  两 app 同嵌一数据根 = 文件锁拒绝 + 引导走 serve 模式。
- **六动词族 + 管理面**：capture / recall / dream / inspect / erase / govern + open/migrate/backup/
  verify/stats；事件订阅 `tree.diff.committed` / `dream.completed` / `memory.captured` / `erase.verified`。
- **差异化**（非向量库，是记忆引擎）：Evidence 溯源 + Dream 消化器 + TreeDiff 版本化投影 + 可证明擦除
  （crypto-shred，`ContentKeyService` 必须进第一版实现，**密钥体系不可后补、禁"先明文后加密"伪分期**）。
- **BYO-Model 端口**：Dream / Sanitize / SemanticExtraction / embedding 全走 ModelProvider 端口，
  产品零模型依赖；缺席时 recall 降级 FTS + 树路径、dream 停摆。
- **适配器归属翻转**：`@velaros-ai/memory-adapter-kernel` 归**记忆产品仓**（数据库驱动随数据库发行），
  内含 EvidenceBridge / TurnRecallCoordinator / DreamScheduler / 工具族注册。
- **knowledge 降级**：LanceDB 向量层 = 产品内部可选派生索引（optional peer + 动态加载缺席降级 FTS），
  不是平级"域"。
- **时机**：架构现在独立（立边界不立公开 API），市场现在不独立——**先修 memory-tree P0 砖化再产品化**。
  web 桥官网模型 `save_memory` 已是外部大脑消费实证，先于裁决发生。

---

## 9. 从 Pi 吸收什么，以及明确不吸收什么

引用 pi 做减法论证时**必须逐条核对前提**（pi 是单用户单机单信任域工具，VelarOS 有多会话并发 / 后台
会话 / hooks 驱动 / 跨信任边界 / 记忆产品裁决 / 七门权限裁决）：

**吸收的边界刀法**：

1. **显式依赖注入**：tools、models、session、context 都由产品/模块装配传入，Agent core 不反向
   import Workspace、Computer 或某个模型全局单例。
2. **per-turn generation snapshot**：每个回合固定 tools/context/model 快照，运行中的回合不被
   注册表即时修改；新注册只影响下一回合。
3. **registration / runtime 两阶段**：注册期声明贡献，activation 后才获得 runtime context；
   reload/dispose 后旧 captured context 必须 stale-reject。
4. **storage projection 分离**：Agent runtime 不拥有产品存储，session persistence 与资源路径由
   注入的 storage/service 投影提供。
5. **钩子与开放数据面**：Agent 模块采用有限生命周期 hook、custom entry/message 与 schema
   migration seam，不把所有扩展需求塞进一个声明表。

**不照搬的实现选择**：

1. **不抄 YOLO 无权限**：pi 场景 = 单用户终端 + 外部容器隔离；VelarOS 是消费级桌面，破坏性命令硬门化
   是用户已裁决。取法 = permission broker 机制入核、策略与 UI 在模块/壳。
2. **不抄零记忆**：只取"内核不知道记忆存在"这一课，三端口保留。
3. **不拒子 agent / MCP**：pi 拒的理由是可观测性成本，VelarOS 已用 tool_map 换页 + 防滥用熔断解决同款
   成本；SubAgentDispatcher 留 Agent 模块。
4. **不靠单人独裁冻核**：pi 的"核几乎不动"靠 Mario 一人；VelarOS 并行团队必须靠**机械门**
   （arch-guard 棘轮 + 契约产物）替代人格权威。
5. **不抄 giant ExtensionContext、同进程无沙箱、加载顺序覆盖、全局 registry 即时修改**：VelarOS
   用 capability-scoped activation context、隔离级别、确定性依赖解析和 generation snapshot 替代。

**pi 没有而我们必须一等公民的**：**跨信任边界**——契约租约 / 不透明 ID / per-host 目录投影。
pi 全栈在一个信任域里，这是最容易被极简主义话术掩盖的差异。

这些模式落在对应能力模块，不扩大 Ring 0。Kernel 只保证它们所需的通用生命周期、权限、事件、
状态命名空间和不透明引用。

---

## 10. 守护清单（行为资产，结构可炸这些不许丢）

破坏性重建授权不覆盖以下资产。搬目录 / 换结构可以，删断言 = 自废验收能力。

- **验收仪器**：agent-lab 六套件电池 + friction 门 + `baselines/` 快照 + `check:schemas` 保形快照。
  电池断言的是**行为契约**不是结构。
- **实测校准常数**（几十小时真机实验数据，**只准被新实验推翻，不准被新架构删除**，迁移时原样带走、
  禁"顺手重估"）：
  - 治理窗口 `min(模型窗口, 200K)`
  - handoff 阈值 **35**（两簇实测校准，原 70 是拍的）
  - 压缩水位数学（80 / 50，16 个触发数学 check）
  - 契约租约 10min / 6 轮
  - web 桥会话上限 32 / LRU / 消息镜像 200 条
  - 幂等去重 256 条
- **故障抗体**（新权威侧必须先长出等价物才许拆旧的）：`repairHistoryStructureForProvider` 孤儿自愈
  （4 次 mid-tool-call 中止 0 brick 的唯一保障）、Vite 陈旧 chunk 四层防御、历史孤儿 / 搁浅种子等
  竞态修复。
- **UX 铁律直接写进执行层工具定义契约**（kernel 对所有 host 的质量承诺）：可引用句柄 / 钳制不拒绝 /
  strip 不 strict / 缺参给默认 / 字段无歧义推断 action。
- **安全裁决语义一条不减**（从 UI 假设重构为 ApprovalPort 实现，语义不变）：破坏性命令硬门化 +
  登录墙四层 + 权限确认模式。

---

## 11. 处决清单

以下结构被本轮判决处决（绞杀者路线：新面先立、旧面后拆、每步过门）：

- **renderer 会话权威全套**：`ChatSendRequest` 全量 `messages[]` 契约、hooks `send_task` 回旋镖、
  `useChatStreamingListen` 的 pending 积压回放补丁链（在错误权威模型上打的补丁，权威搬家后整链拆除）。
  SessionStore 成唯一权威，所有前端降级为事件订阅 + 意图提交客户端。
- **293 IPC 频道作为公开面**：收敛进 `kernel-protocol` 动词 + 事件流 + 15 钩子拓扑，`ipc` 包降级为
  transport 适配层。**频道数设只降棘轮**；收敛必须伴随删减，否则协议包自己变新上帝、成全簇共改热点。
- **ProviderRequestCompiler 1072 行单体**：拆 Ring 0 地板（invariants / fingerprint）+ Ring 1 六 stage。
- **Composition.ts 单体装配**（1397 行）：拆 `composition/<domain>.ts` 每簇一文件（既清架构也做并行
  防踩踏热区收缩）。
- **两颗库化毒丸**：`core/extensions` 全局原型污染 + `ContextAttentionSessionRuntime` 模块级全局 Map
  （多 host 同进程装配即互相污染，WS1 抽执行层前必须先拔）。
- **`ctx.execution!` 全路径**非空断言 + `withApprovalContext` 的 AsyncLocalStorage null 陷阱：
  ApprovalPort 默认 deny 替代事故式拒绝。
- **`MemoryDatabaseProvider.getInstance()`**（历史 `packages/memory/src/Types.ts`，把 host 的 SQLite
  实例递进记忆库）：换 `dataRoot` 路径 + 产品自开自管的库，这是五物理根落地第一前提。
- **死文档 + 死代码同清**：`docs/web-agent-bridge.md` 的 desktop-owned 双模式表（代码已死，
  `WebConversationSurfaceOwner='provider'` 独值）+ 插件端 `@deprecated conversation_message` 回滚保留段。

---

## 12. 命名与包组织原则（用户裁决，2026-07-23）

三条常设法则，新包立项与既有包重组一律先过这三问：

1. **一包一义**：一个包只承载**一个概念**，包名与概念一一对应；禁止同名异义（一个词在仓内多个
   不相干含义）与一包多义（一个包装多个域）。已按此定案：`@velaros-ai/memory` 只装记忆树（knowledge
   劈出为独立包）；`ContextMemory*` 器官**直接改名**（如 `ContextWorkingSet*`），不靠文档注释
   澄清——名字本身就不该需要解释。
2. **组合式装配**：原子包各持单一职责，经依赖树**组合**成产品。Kernel Service 只装 module host
   与共同机制，不提供 Agent/Workspace 的“默认全家桶”；Desktop / Workbench 的 composition root
   选择模块。依赖方向由 arch-guard 锁死：产品 → 能力模块 → Kernel SDK/Protocol，Kernel 不反向
   import 具体模块。
3. **门面收口**：对外只保留**少数重要分区**（终局即 Kernel SDK/Protocol、Agent capability、
   Workspace capability、Memory、Browser、UI 等独立门面），内部原子是实现细节——不进公开
   文档、不背 semver 承诺、外部消费者禁止直依（arch-guard + publishConfig 双锁）。semver 纪律
   只压在门面上，原子在门面之内自由演化。内部复杂度不对外暴露，是"原子化不变成版本地狱"的
   前提条件。
4. **类型朴素**（TypeScript 保留裁决，2026-07-23）：TS 是本仓在无单测层下的唯一静态防线与契约
   执法媒介（端口非空/协议快照/多实例并行咬合全靠它），**不去除**；代价控制靠纪律：禁类型体操，
   推断能兜住的不写注解，写不出朴素类型说明设计有问题——改设计，不加类型技巧。
5. **边界收敛类型**（2026-07-23）：unknown/外来数据（IPC 入参、磁盘读取、模型输出、第三方返回）
   只在**边界解析一次**（zod / ForgivingSchema / 共享守卫），解析器与守卫跟类型定义**同居单源**
   （`isFoo`/`parseFoo` 只在 `Foo` 旁存在一份）；边界之内信任类型系统，**禁止内联判定堆**
   （散落的 typeof/in/instanceof 复制块）。`as` 只允许白名单场景（解析后桥接、测试夹具），
   **`as unknown as` 全仓禁绝**——`as` 不是判定堆的药方，是骗编译器。无域语义的一行转发函数
   禁止：有含义才配有名字，否则内联。
6. **缺席值单一**（2026-07-23）：仓内"值的缺席"只用 `null` 表达（`Nullable<T>` 是既有标准，
   arch-guard 已执法 `toNullable`）；`undefined` 只保留语言原生语义——可选参数/可选属性的
   "未提供"、与外部 API 的交界——**不当值传递**。undefined→null 归一化只在边界发生一次
   （`toNullable` 是唯一合法转换点），**`?? undefined` 全仓禁绝**；出现 null↔undefined 来回
   转换链 = 相邻两层约定不一致的信号，**修约定，不加转换**。
7. **文件按域组织，不按语法形态堆积**（2026-07-23）：类型/常量/函数住进所属域的文件，禁止
   "杂物箱文件"（无主题的 types.ts / constants.ts / utils.ts 什么都收）；域契约文件（如
   browser-tools 的 Types.ts 权威契约）合法——判据是"一个主题"而非文件名。文件内固定次序：
   imports → 类型 → 常量 → 主导出 → 私有辅助。两个表示之间**最多一个转换器**且与目标类型
   同居；禁转换链（A→B→C 而 A→C 应直达）与各调用点自写重复映射。
8. **对象与状态纪律**（2026-07-23）：对象**按域分片，不按时间生长**——给已有 N 字段的扁平对象
   追加字段前必须先归域（进既有分片或立新分片），"加个东西就往里堆"是被 arch-guard
   大对象/扁平解构检查抓的行为（存量违规数以 [debt-census-2026-07.md](./debt-census-2026-07.md)
   数字看板为活账本，棘轮只降不升）。状态**单一所有者**：一份
   状态只有一个权威源，组件接收**按域投影**而非整桶透传；穿传超过两层 = 该状态放错了家的
   信号，搬家不加中继。**禁重复状态**：能从权威源推导的一律推导（派生/selector），不复制
   副本；冗余字段随分片清理一并处决。类型维护量是架构质量的函数——对象分好片、状态归好家、
   边界用 zod infer 之后，手写类型面自然收缩，这是"类型烦恼"的正解，不是去 TS。
9. **组件形态封闭**（2026-07-23，UI 法条，实施域=@velaros-ai/ui 与聊天组件层）：组件库**不搞通用、
   只做统一、可组合**。每个组件预设有限形态（variant 枚举），全仓共用一套；**不开
   className/style 逃生口**，不为单点需求加形态 prop（prop 爆炸=通用病征）。库分**能力层**
   （headless 状态机/交互逻辑/可组合零件，CardKit 即先例）与**外貌层**（固定形态）；单点特殊
   设计=消费方本地写外貌+复用能力层，**禁止回灌组件库**。tone/主题走 CSS 变量单源
   （--action-card-accent 先例）。**双色种子体系（2026-07-24 用户裁决）**：全产品颜色只有两个
   可配置种子——主题色 + 副色；其余全部颜色（表面/边框/文字/状态 tint）从双种子**派生**为语义
   令牌，组件只引语义令牌**禁裸色值**（守卫棘轮）；双种子用户可配置，官方预置若干组合（preset）；
   样式统一 = 换两个色，全产品跟着走。

### 存量清理（分阶段兼容迁移）

- **kernel 四义撞名**：`WorkbenchKernelPort` / `WorkbenchEmbeddedKernel` / workspace 的 `Kernel.tool` /
  `agent-runtime/src/kernel/`。终裁：它们都不是真正的微内核；`agent-runtime` 改为 Agent capability，
  真 Kernel 由 `kernel-protocol` + `kernel-sdk` + `kernel-host` + service 组成。旧目录名在迁移时
  正名，但不靠“改包名”伪装职责已经拆开。
- **memory 三义撞名**：memory-tree（记忆库产品）/ `ContextMemory*`（上下文治理器官，属 Ring 1）/
  `agent-runtime/src/agent/memory/` 编码记忆辅助器（**判删**）。

---

## 13. 已裁决产品政策

- **窗口先行 mandate 按 surface 分档**：Desktop host 保留原 mandate 不变（hook 发 workbench 任务须
  注册工作区 + 开窗聚焦 + ready 握手）；headless / 执行层 host **豁免**（不改变原 mandate 的 Desktop
  范围，只是明确它不外溢到无界面 host）。
- **BYOK 免登录 + 登录解锁托管面混合制**：纯 BYOK 免登录会掏空托管定价权，故 BYOK 可免登录使用，
  托管模型额度 / 云能力需登录解锁。BYOK 明文 `settings.json` 从不进 safeStorage（headless 零新增债）。
- **破坏性命令硬门化经 ApprovalPort 表达**：不在内核枚举 UI，机制在 Ring 0、策略在 Ring 1、UI 在 Ring 3。
- **商业模式（2026-07-23 用户裁决）**：**软件本体免费**——kernel 与全部基础功能免费开放；
  收费面只有两个：①云端服务（托管模型 / 同步 / 座位等，用户自愿选择）②**特殊付费插件**
  （marketplace 层 entitlement 门控，走云账户）。**kernel 内零商业逻辑**——付费判定住在
  Cloud + marketplace 层，mod manifest 的 entitlement 轴只声明"需要什么资格"，验证在云端；
  BYOK 免登录全功能核心的既有裁决不变。对外材料（官网 / 定价文案）需按此口径梳理。
- **模型分配控制面收口**（2026-07-23）：辅助模型任务（tab 补全 / web 桥派发 / 召回重排 / 转交
  简报等）**默认全部跟随主模型**（缺省配置 = follow main）；客户端设置 UI **不再暴露模型分配**，
  只留功能启用开关；高级修改走**数据根 config 文件**（schema 有文档，改文件即生效）；server host
  同一 config 机制（文件 / env），服务器部署方在此层做模型分配。控制面简化是产品承诺：
  设置页面积只准降不准升。

---

## 14. 迁移总纲（详见 `ecosystem-repo-topology.md`）

**拆封后终局（2026-07-24 用户裁决）**：全部拆封完成后进入**各包区域自治**——每包独立并行地
重构/优化/整理（自治 backlog 归包，workstreams.json owner 认领制）；**Desktop 终态 = 冻结蓝本（2026-07-24 修正）**：
不删除、停止维护，冻结为**参考蓝本**——后续新产品各自以它为组装范本，用组件库
（@velaros-ai/ui 双色种子+形态封闭零件）+ conversation-ui（会话渲染件）+ kernel-protocol
（数据面）**组装新界面**；蓝本零投入（不修 bug 不加功能），页面壳不迁移不清扫、随蓝本封存。
**聊天页 = Desktop 核心资产（用户裁决，2026-07-24）**："整个 desktop 最核心的就是聊天页中的
全部内容"——收割验收线：**聊天页整页可由包件重组**（会话面板 + 消息管线 + 全部卡片 + composer +
侧边栏会话区 + worker 线程面板，全部经 conversation-ui/@velaros-ai/ui 组装复原，蓝本页面只剩装配
调用）。这是 conversation-ui 管线（四原子+composer+侧边栏行）的终点定义。
**可移植大件清单（用户点名，2026-07-24）**：通用聊天框（composer，第五原子）与**通用侧边栏**
——侧边栏按能力/外貌两层切：列表骨架机器（文件夹分组/拖拽/键盘导航/搜索）归 @velaros-ai/ui
通用能力，行渲染经具名 item-renderer 注入（会话行归 conversation-ui/宿主）；随收割批执行。

**抽取即清扫（2026-07-23 用户裁决，主执行策略）**：仓库中一切有价值的代码**重构成新包入库**，
跨界即过 §12 九条法审查——脏代码进不了包；每个包自治内部清扫、保证职责单一与架构质量、单独
维护。**包外残留 = 污染区**：不投入任何清扫，随壳整体摘除。`src/` 终态只剩**胶水**（Electron
装配、transport 绑定、窗口管理、临时页面壳）。卫生波（原 #13/#14/#15/#17）不再全仓扫除，
折叠为各包的 **intake 标准**在抽取批次内执行。抽取地图见
`docs/package-extraction-map.md`（价值清单 → 包清单 → 每包 intake 范围与顺序）。

绞杀者路线，不走大爆炸。现行迁移按以下能力边界推进，交叉点只允许是发布产物、
Kernel SDK/Protocol 与模块 capability protocol：

- **WS1 微内核基础**：`kernel-protocol` v2、`kernel-sdk`、`kernel-host` 与 service；先完成 module
  descriptor、依赖解析、生命周期、permission broker、event/state/ref 契约。`bindWorkspace` 从
  Kernel wire 删除。
- **WS2 Agent 能力化**（最危险）：AgentRunner、ToolRegistry/Executor、Agent session、上下文治理
  迁入 Agent capability；Workspace/Computer/Model 直依改成显式注入。renderer 降级为 Agent
  capability 客户端，`ChatSendRequest` 增量意图化。影子双跑 diff 一致才切写，chaos 电池每步必过。
- **WS3 memory-tree 落地**（已完成并迁至 `../VelarOS-Memory`）：`@velaros-ai/memory` 完成 S0–S8，
  `@velaros-ai/knowledge` 独立承载工作区知识，`@velaros-ai/memory-adapter-kernel` 是唯一三端口接线；Desktop
  不再拥有产品源码、DDL 单源、CLI 或探针。
- **WS4 能力模块化**：Workspace、Computer、System、Office、Browser、Memory 分别注册 module；
  Desktop / Workbench 各自建立 composition profile。压缩、ContextAttentionRouter、turn-context
  等归 Agent/Context 模块，`CompactionEntry` 进入 Agent protocol，不进 Kernel protocol。

**防踩踏三层机械门**（不靠默契）：①`workstreams.json` 簇所有权对 `git diff --cached --name-only`
跑机械拦截（把 codex WIP 暂存坑变成机械红）；②每簇一个 `workbenchProductBoundary` 式 import 方向棘轮
（数值基线只降不升）；③跨簇消费只走 dist 产物 + 协议包版本，禁 src 深路径 import。
**合流铁律**：任何簇进 main 主线合并点必过一次全量 friction——两实例各自绿不等于合起来绿。
