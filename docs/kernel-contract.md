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

> **2026-07-30 外部 agent 引擎判决**：Claude Code / Codex 作为会话执行体接入；主进程绑定权威、
> 单 driver/互斥/流、审批 WAL 与 fail-closed 恢复等安全档见
> **[§17 外部 agent 引擎判决](#17-外部-agent-引擎判决2026-07-30)**。

> **2026-07-29 进程拓扑判决（最新，覆盖 07-25 终裁的进程口径）**：Kernel 的正式形态是
> **库优先、进程可选**——`new Kernel()` 进程内装载是默认，`velaros serve` 是同一栈的部署模式，
> 不是另一个内核。「Kernel = 独立共享服务 / daemon」作为**架构形态**的表述**自本判决起被取代**；
> 07-25 终裁的其余内容（Ring 0 最小集、Agent 与上下文治理出核、能力全模块化、宿主只是装配者）
> **原样成立**。全部裁决、五原则、五层与被取代表述清单见 **[§15 进程拓扑判决](#15-进程拓扑判决2026-07-29)**。
> 这是最早三轮 kernel 评审「kernel = 纯库，不是 Local RPC 服务」判决的**回归与现代化**：只翻
> 进程拓扑，不翻契约成果——module ABI / 九轴 / seams 全部保留。§13 商业模式判决不受影响。

> **2026-07-25 微内核终裁（覆盖更旧口径；其进程形态一条已被 §15 取代）**：此前“Agent loop /
> ToolRegistry / SessionStore 属于 Ring 0”“`agent-runtime` 改名就是 Kernel”以及执行协议包含
> `bindWorkspace` 的表述，自本裁决起全部失效。Ring 0 只保留 module host/lifecycle、
> protocol/RPC、通用 session/run identity、capability registry、permission broker、event stream、
> namespaced state 与不透明 `ScopeRef` / `ResourceRef`。Agent、Model、Workspace、Computer、System、
> Office、Browser、Memory 全是可注入模块；Desktop、Workbench 与其他应用只是产品装配者。
> ~~Kernel 的正式产品形态是独立共享 Kernel Service，以 transport-neutral protocol + Local RPC + SDK
> 对外~~ —— **此句被 2026-07-29 §15 取代**：形态是库，transport-neutral protocol / RPC / SDK 降级为
> `velaros serve` 部署模式的配件（保留不删）。本文下文一切 “Kernel Service” 字样，除非明确指
> serve 模式，一律读作**进程内 Kernel 库**。
>
> 当前代码处于分阶段兼容迁移：新 protocol/SDK/Host 与首批注入端口先落地，旧包和旧直连随后按
> 能力域逐项退出。本文描述的是目标边界；除非对应 import 棘轮、独立构建、运行测试和产品装配验证
> 都已通过，不得宣称旧耦合已经清零或物理拆仓已经完成。

---

## 1. 核心判决记录

下列判决以 **2026-07-29 进程拓扑判决（§15）** 为最高优先级，其次是 2026-07-25 微内核终裁。
历史实证继续有效，但由历史实证推出的旧 Ring 归属若与终裁冲突，以终裁为准；终裁的**进程形态**
口径若与 §15 冲突，以 §15 为准。

### 判决一：Kernel = 库优先的 transport-neutral microkernel（进程可选）

> **2026-07-29 修订**：本判决原标题「Kernel = 独立共享服务」及「Kernel 是可独立启动、被多个
> 官方产品共享的**服务**」的形态表述**已被 §15 原则一取代**。共享不再靠 daemon，靠 `velaros serve`
> **部署模式**。以下条目按新形态重述，单写者与多产品语义不变。

- **裁决**：Kernel 是**库**——默认 `new Kernel()` 进程内装载，与宿主同生命周期；跨进程共享是
  `velaros serve` 这一**部署模式**的产物，不是 Kernel 的架构形态。库入口与 serve 前脸必须使用
  同一模块 Host、权限门、事件流和状态语义，**不能形成两颗内核**。
- **单写者**：持有数据根的那**一个** Kernel 实例是所属数据根和运行账本的单写者（进程内装载时
  即宿主进程自身）。产品壳不得各自维护一份 Kernel 状态，再用同步补丁拼一致性。
- **多产品**：web、CLI 或无界面消费者不要求 Electron。**完整宿主**（Desktop / Workbench /
  velaros serve）各自进程内装同一栈；**瘦客户端**（Extension / Web / 移动）经远程协议连一个完整
  宿主——这是唯一必然跨进程点。二者都不是"把 Agent、Workspace 或 Memory 重新编进另一个 Kernel"。
- **推论**：`requestSingleInstanceLock`、数据根 lockfile、endpoint discovery 和 schema version
  gate 属于**部署层**（进程内装载时归宿主，serve 模式时归 serve 前脸）；它们不是 Desktop 产品协议。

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

> **2026-07-29 指称更新（裁决语义不变）**：四环仍是四环，**分的是职责不是进程**。Ring 0 读作
> **Kernel 库**（不是 daemon）；Ring 1/2 能力模块默认**进程内装载**（isolation 轴另有声明时才
> worker/remote）；Ring 3 收窄为 §15.2 的**宿主层**，只有「完整宿主」与「瘦客户端」两种角色。
> 环的成员归属、入核判据与冻结区一条未改。

**入核判据两条**（任何一项若违反，就出核）：

1. **pi 判据**："if I don't need it, it won't be built"——某能力若存在**至少一个合法产品**不需要它，
   它就出 Ring 0。Agent、模型、工作区、桌控、浏览器和记忆均有合法缺席场景，因此全部出核。
2. **churn 判据**：反复被重写的层不配进核。web 桥掉头杀掉的层（协议镜像 / ModelHost）永久出核，
   只保留所有能力模块共同需要的宿主机制与不透明契约。

### Ring 0 —— Kernel 库微内核（冻结区，改核是例外事件）

Ring 0 的最小完整集只有：

1. **module host / lifecycle**：descriptor 校验、确定性依赖解析，以及
   `register → activate → ready → suspend → dispose`；激活失败必须回滚。
2. **protocol / 调用信封**：协议版本、握手、调用信封与错误形状。**RPC / transport binding 不是
   Ring 0 的形态要求**——它只在 `velaros serve` 部署模式下被绑上去（§15.3），进程内装载时是直调。
3. **generic session / run identity**：只标识生命周期与归属，不解释聊天、工作区或 Agent 回合。
4. **capability registry**：`provides` / `requires` / 版本与健康状态；不内建具体 capability。
5. **permission broker**：所有能力调用的集中授权检查，默认 deny，产品策略只能收紧或提供明确
   decision，不能旁路。
6. **event stream**：模块生命周期、能力调用、权限与运行状态的通用事件。
7. **namespaced state**：模块隔离的状态命名空间与 storage projection 接口，不认识业务表。
8. **opaque refs**：`ScopeRef` / `ResourceRef` 只携带 identity 与 owner；解释权属于提供它的模块。
9. **isolation 轴 + health**（2026-07-29 明列，与 `mod-architecture-blueprint` 裁决 2#10 对齐）：
   module descriptor 的 `isolation: in-process | worker | remote` 是**部署决策的唯一表达位**——
   §15 原则一「进程可选」就落在这一格；默认 `in-process`，装配者选，Kernel 不预设。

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
  **2026-07-30 追加 game 空间**（第四预制空间，见 §16.2）：第一阶段**只 Desktop 注入**，
  Workbench / 浏览器插件 / `velaros serve` 均不注入。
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
`Project_*` 通道：纯读目录/文件/搜索 + RunCommand（聊天控制台）+
SyncCodeGraph（codegraph 同步），并统一执行 `sessionId + projectRoot` 授权。
**修订（2026-07-24 用户裁决,撤销片 2 行为修正 5）**：office 内嵌预览（docx/xlsx/pptx）**保留
在 desktop**——但不硬编进查看器内核,以**预览渲染器拓展面**承载：codeViewer 增
`CodeViewerPreviewRendererRegistry` 声明式注入点（§12.9 封闭形态 + ToolRenderRegistry 同款
静态注册表,按扩展名/mediaType 匹配 pane 渲染器）,office 预览 = 首个注册的拓展渲染器
（desktop 装配点注册,lazy 引中立包 `@file-viewer/*`,字节走 System_ReadLocalAttachmentFile）;
未命中注册器走既有降级链（文本/二进制提示）,命中后渲染失败/超大降级系统默认应用打开
（System_OpenPath）。拓展面未来可注册更多预览器（pdf/notebook 等）,其他宿主可不装或另装——
与「宿主×空间按需注入」「拓展=装包不改宿主」铁律同构。agent office 工具族
（@velaros-ai/office）与此无关,一直零损保留。composer 做成 conversation-ui 的可移植原子——功能全面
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

### Ring 3 —— 宿主层（产品装配者）

**2026-07-29 收窄为两种角色，没有第三种**（详见 §15.2）：

- **完整宿主**（Desktop / Workbench / `velaros serve`）：进程内组装**同一栈**（契约 → Kernel 库 →
  Agent 主干 → 能力 mod 列），并**声明自己支持哪些轴**；负责选模块、给配置、提供权限交互 UI。
- **瘦客户端**（Extension / Web / 移动）：不装栈，经远程协议连一个完整宿主。这是架构里**唯一
  必然的跨进程点**。

产品可以选择不同的 Agent/Project/Development/Browser 组合，但不能自行复制 module host、权限门或共享状态
成为第二真相，也不得开第二条绕过 Agent 主干的能力注入路（§15 原则二）。

---

## 3. 单一 Kernel API：模块 ABI + 能力调用

Kernel API 不再把 Agent 的“执行层 / 会话层”提升为内核分层。它只暴露两组正交、产品无关的契约：

- **模块 ABI**：module descriptor、依赖解析、生命周期、service registration、**isolation
  （`in-process` / `worker` / `remote`，默认进程内）**、health 与 dispose。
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
  （2026-07-23，`@velaros-ai/core` 的 `src/tool-contract/approval.ts`，现址
  `../VelarOS-Platform/packages/core/src/tool-contract/approval.ts`）：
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

**现行两处雷点点名处决**：`Execute.tool.ts:279` 的 `ctx.execution!` 非空断言，与 `@velaros-ai/project`
（`../VelarOS-Platform/packages/project`）的 `approval-context.ts` `withApprovalContext` 的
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
树形化成长寿命资产，恢复旧会话时新旧 schema 桥接是一等公民问题。现有 schema 保形基线只防
退化，不解决桥接（保形门 = Platform 各域自持的 `check:*-schemas` + `baselines/`；本仓 `check:schemas`
已于 2026-07-24 退役）。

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
先例：`agent:dispatch` 在官网目录被窄化（白名单 9 入参 + `additionalProperties:false`）——转正为
可编程投影层，"没想到的嵌入方"靠投影接入，不改核。

---

## 7. 记忆三端口（冻端口不冻 schema）

> **2026-07-29 补充（不改本节）**：三端口**一条未改**；新增的只有一条明确化——**端口对后端形态
> 零假设**（不假设树、不假设向量库、不假设文件）。记忆后端是 capability mod，见
> [§15.7 记忆后端 mod 化](#157-记忆后端-mod-化2026-07-29)。

记忆库对 kernel 的**全部接口 = 三端口**：

1. **turn-context 源注册**（`memory.recall` 是 turn-context 的一个源）；
2. **工具注册**（`memory:save` 等经 ToolContext DI，web 桥上外部大脑已实际消费）；
3. **会话事件订阅**（capture 端口）。

**永久不变量**：kernel 对 `@velaros-ai/memory` **零 import**（arch-guard 棘轮锁死，今天已为真）。
memory-tree 第六轮模型 DDL **永不进协议包**。三端口之外一定会有人想加"第四个口"（如治理管线直接
查记忆）——必须守住：任何记忆参与上下文都走 turn-context 源这一个口，否则两域重新长死。

---

## 8. 记忆库独立产品

> **2026-07-29 补充（后端形态被 §15.7 改判，其余原样成立）**：本节的**能力清单**——六动词族 +
> 管理面、Evidence 溯源 / Dream 消化器 / TreeDiff 版本化投影 / 可证明擦除、BYO-Model 端口、
> 适配器归属翻转——**一条未改**。被改判的只有两条**宿主形态**表述，已在 §15.6 登记：
> ① 「本体 = 嵌入式记忆树引擎」→ memory-tree 降为**未来后端档**，默认后端 = `memory-files`；
> ② 「向量层是产品**内部**件」→ 记忆域向量层改由**独立可选 mod** `memory-vector` 承载
> （`@velaros-ai/memory/knowledge` 的向量层不在本次判决范围内，本节 knowledge 降级判决对它原样成立）。
> 判决全文见 [§15.7](#157-记忆后端-mod-化2026-07-29)。

- **形态**：双态一核。本体 = 嵌入式引擎（in-process 库，像 SQLite/DuckDB），打开一个 `memoryDataRoot`
  （五物理根布局，单写者）；薄壳 = `velaros-memory serve`（回环 HTTP/WS，同一动词面）+ `--mcp` 投影。
  两 app 同嵌一数据根 = 文件锁拒绝 + 引导走 serve 模式。
- **六动词族 + 管理面**：capture / recall / dream / inspect / erase / govern + open/migrate/backup/
  verify/stats；事件订阅 `tree.diff.committed` / `dream.completed` / `memory.captured` / `erase.verified`。
- **差异化**（非向量库，是记忆引擎）：Evidence 溯源 + Dream 消化器 + TreeDiff 版本化投影 + 可证明擦除
  （crypto-shred，`ContentKeyService` 必须进第一版实现，**密钥体系不可后补、禁"先明文后加密"伪分期**）。
- **BYO-Model 端口**：Dream / Sanitize / SemanticExtraction / embedding 全走 ModelProvider 端口，
  产品零模型依赖；缺席时 recall 降级 FTS + 树路径、dream 停摆。
- **适配器归属翻转**：三端口接线归**记忆域自己**（数据库驱动随数据库发行），内含 EvidenceBridge /
  TurnRecallCoordinator / DreamScheduler / 工具族注册。**物理形态已随四仓判决改写**：原独立包
  `@velaros-ai/memory-adapter-kernel` 现为 `@velaros-ai/memory/adapter-kernel` 分区
  （`../VelarOS-Platform/packages/memory/src/adapter-kernel`）；归属判决不变，只是不再各自发版。
- **knowledge 降级**：LanceDB 向量层 = 产品内部可选派生索引（optional peer + 动态加载缺席降级 FTS），
  不是平级"域"。
- **时机**：架构现在独立（立边界不立公开 API），市场现在不独立——**先修 memory-tree P0 砖化再产品化**。
  web 桥官网模型 `memory:save` 已是外部大脑消费实证，先于裁决发生。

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
3. **不拒子 agent / MCP**：pi 拒的理由是可观测性成本，VelarOS 已用 tooling:map 换页 + 防滥用熔断解决同款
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

- **验收仪器**：agent-lab 六套件电池 + friction 门（Desktop 侧）+ Platform 的 `baselines/` 快照与
  `check:*-schemas` 保形门。电池断言的是**行为契约**不是结构。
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

> **2026-07-29 追加处决（详见 §15）**：`HostBridge` 自进程接线、`importSibling` / sibling 源码
> 链接、`hasCapability` 双执行路分叉保险、五套并行扩展系统（skills / 自定义 agent / 插件市场 /
> agent pack / 壳级扩展各自的安装与注册面）、`core` 里的领域语义（chat-stream 等）与恒等转发
> 无聊函数。它们的取代物与「为什么」写在 §15，此处只登记处决事实。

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
   > **2026-07-30 物理形态注记（主控裁：这不是与本条的冲突）**：四仓判决后 knowledge 的**发布
   > 单元**并入 `@velaros-ai/memory`，表达为 `./knowledge` **subpath 分区**
   > （`packages/memory/src/knowledge`）。
   >
   > **为什么不冲突**：一包一义约束的是**概念边界与依赖方向**，不是发布单元的粒度。判据看三件
   > 事是否仍然成立——① `./knowledge` 在 exports 面上仍是**独立门面**（消费者写
   > `@velaros-ai/memory/knowledge`，拿不到记忆树内部）；② arch-guard 的
   > `memoryProductBoundary` 仍锁 memory ⇄ knowledge **双向禁 import**（P7b 后扫描口径从「包名」
   > 改为「dist 子树」，规则本身一条未松）；③ 两个概念各自可被单独消费与单独理解。
   > 三条都成立，所以改的只是「发布单元 = 火车」，不是「概念边界」（§15 原则五：仓/包界表达
   > 发布节奏，不表达领域）。
   >
   > **真正会破这条的是什么**：把两个概念的类型/实现互相 import 成一坨（那时门会红），或者
   > 让 `./knowledge` 不再有独立 exports 入口而只能从 memory 根导出里翻出来。发布单元合并本身
   > 不是。
2. **组合式装配**：原子包各持单一职责，经依赖树**组合**成产品。Kernel 库只装 module host
   与共同机制，不提供 Agent/Project/Browser 的“默认全家桶”；Desktop / Workbench 的 composition root
   选择模块。依赖方向由 arch-guard 锁死：宿主 → 能力 mod → Agent 主干 → Kernel 库 → 契约层，
   Kernel 不反向 import 具体模块。**（2026-07-29 指称更新：依赖方向语义不变，只是补上 §15.2 的
   Agent 主干这一层——能力注入只有主干一条路，见 §15 原则二。）**
3. **门面收口**：对外只保留**少数重要分区**（终局即 Kernel SDK/Protocol、Agent capability、
   Workspace capability、Memory、Browser、UI 等独立门面），内部原子是实现细节——不进公开
   文档、不背 semver 承诺、外部消费者禁止直依（arch-guard + publishConfig 双锁）。semver 纪律
   只压在门面上，原子在门面之内自由演化。内部复杂度不对外暴露，是"原子化不变成版本地狱"的
   前提条件。**（2026-07-29 澄清：门面是**包**边界，不是**仓**边界——领域用包表达、住同一
   workspace，仓库只表达发布节奏，见 §15 原则五。）**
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

> **2026-07-29 指称更新**：本节的 WS1–WS4 能力边界与绞杀者纪律**一条未改**；变的只是终点仓形——
> 拓扑终局从"按领域多仓"改判为**四仓**（Platform / apps / cloud / website，§15.5），现存多仓
> 是**过渡态**。WS1 里的 `kernel-service` 作为**架构目标**已被 §15 取代，降级为 `velaros serve`
> 部署模式的配件（保留不删）。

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
- **WS3 memory-tree 落地**（已完成；2026-07-29 起随四仓判决住 `../VelarOS-Platform/packages/memory`）：
  `@velaros-ai/memory` 完成 S0–S8，`./knowledge` 分区承载工作区知识，`./adapter-kernel` 是唯一三端口
  接线；Desktop 不再拥有产品源码、DDL 单源、CLI 或探针。
- **WS4 能力模块化**：Workspace、Computer、System、Office、Browser、Memory 分别注册 module；
  Desktop / Workbench 各自建立 composition profile。压缩、ContextAttentionRouter、turn-context
  等归 Agent/Context 模块，`CompactionEntry` 进入 Agent protocol，不进 Kernel protocol。

**防踩踏三层机械门**（不靠默契）：①`workstreams.json` 簇所有权对 `git diff --cached --name-only`
跑机械拦截（把 codex WIP 暂存坑变成机械红）；②每簇一个 `workbenchProductBoundary` 式 import 方向棘轮
（数值基线只降不升）；③跨簇消费只走 dist 产物 + 协议包版本，禁 src 深路径 import。
**合流铁律**：任何簇进 main 主线合并点必过一次全量 friction——两实例各自绿不等于合起来绿。

---

## 15. 进程拓扑判决（2026-07-29）

> **效力**：本节是**进程拓扑与扩展轴的最新裁决**，覆盖 2026-07-25 微内核终裁中"Kernel 的正式产品
> 形态是独立共享 Kernel Service（daemon）"这一条**进程口径**。终裁其余内容——Ring 0 最小集、Agent 与
> 上下文治理出核、能力全模块化、Desktop/Workbench 只是装配者——**原样成立**。
>
> **历史定位**：这是最早三轮 kernel 评审「**kernel = 纯库，不是 Local RPC 服务**」判决的**回归与
> 现代化**。翻的只有进程拓扑一根轴；契约成果**全部保留**——codex 重建的 module ABI、九轴注册机、
> seams 是资产不是债务，本判决继承它们，不重来。
>
> **不受影响**：§13 商业模式判决（kernel 内零商业逻辑 / entitlement 只是声明轴 / 校验在 Cloud）
> 原样成立；§10 守护清单（行为资产、实测校准常数、故障抗体、验收仪器）原样成立。
>
> **边界**：本节只写**裁决与边界**，不写实施细节（那是 P1–P6 的事）。

### 15.1 五原则

#### 原则一 —— 库优先，进程可选

- **裁决**：**进程边界是部署决策，不是架构决策。** Kernel 的形态是**库**：默认 `new Kernel()`
  与宿主同进程同生命周期；跨进程只是把同一栈换个装法，不产生第二种内核。
- **唯一必然跨进程点** = **瘦客户端 → 宿主的远程协议**。除此之外的任何进程拆分都必须是装配者的
  部署选择，架构不得强制。
- **承载位** = module ABI 的 **isolation 轴**（`in-process` / `worker` / `remote`，见 §2 Ring 0 第 9 项）：
  换 isolation 值就换部署形态，descriptor 之外零改动。
- **为什么**：进程边界一旦写进架构，序列化、握手、心跳、版本错位、启动竞态就从"某些部署的成本"
  变成**所有消费者的强制税**；而真正需要跨进程的只有瘦客户端一种场景，不值得全栈买单。

#### 原则二 —— Agent 平台唯一主干

- **裁决**：所有产品都是「**组装 Agent 平台的宿主**」。能力进入产品只有主干一条路——主干的注册机
  与 seams。**不存在绕过主干的能力注入路。**
- **推论**：宿主不得自建第二条工具注册面、第二个上下文装配器、第二套会话权威来绕开主干；
  §2「四通道一执行路」在新形态下读作**四通道一主干**。
- **为什么**：双注入路 = 双脑，而双脑判定的代价已被真机实锤过（browser 空间「声明 space vs 运行态
  推断」合取导致工具全隐身死锁）；只要注入面有第二条，行为就会分叉且无法机械拦截。

#### 原则三 —— 每份状态单一 owner

- **mod 生命周期**：唯一 owner = **Agent 平台主干的 Loader 一处**。pack 的发现 / 校验 / 装载 /
  启停 **从 Kernel 收归主干**；Kernel 仍持有 module ABI 与生命周期原语（register→…→dispose），
  但**不再持有 pack 管理**。
- **会话权威**：主进程存储是唯一权威；**renderer 恒为投影**，永不升格为第二真相（§11 处决清单
  「renderer 会话权威全套」由此得到最终形态确认）。
- **为什么**：同一份状态两个 owner 必然长出同步补丁链，而补丁只会掩盖权威模型本身的错误——
  renderer pending 积压回放补丁就是先例（真机实锤：从没被看的会话答案永不落盘）。

#### 原则四 —— 一种扩展机制

- **裁决**：**skills / 自定义 agent / 插件市场 / pack 全部收敛为 mod 轴。**
- **一个包格式**：**分节单文件 `velaros.mod.json`**——`module` 节由 **Kernel** 读、`agent` 节由
  **Agent 主干**读、`ui` 节由**产品壳**读；**各 owner 只读各节**，不解释别人的节（这既是
  §12.1「一包一义」在 manifest 上的表达，也是防 giant manifest 复辟的机械形状）。
- **一个安装器**（版本化寻址 + 签名 + 回滚）、**一个注册表**。
- **用户 UI 仍按领域分视图**：技能页 / 市场页 / 设置分类照旧——**收敛的是机制，不是用户心智**
  （与 `mod-architecture-blueprint` §3.5「不给普通用户强加 mod 心智」同一裁决）。
  **设置页同轴 mod 化（2026-07-29 用户裁决）**：mod 经 `ui` 节的 `ui.settings` 声明式贡献设置、
  由**产品壳**解析（不进通用协议）、**装了才出现**、停用后设置值 orphaned-but-preserved；细则见
  [`mod-architecture-blueprint` §3.5 2026-07-29 修订](./mod-architecture-blueprint.md#35-设置页--mod-注册表v2-缓和用户心智)。
- **为什么**：五套并行扩展系统 = 五份发现/校验/信任级/生命周期/孤儿语义，每加一个能力域成本 ×5，
  且五份安全门里最弱的那份决定实际安全水位。

#### 原则五 —— 仓界 = 发布节奏，不是领域

- **裁决**：**领域用包表达**，包住在同一个 workspace；**仓库切分只表达发布节奏**。
- **npm 发布只在里程碑发生**，服务对象是**外部 mod 开发者的 SDK**，不是内部消费——内部跨包走
  workspace 直连，不走版本编舞。
- **为什么**：按领域分仓把"一次判决改三个包"变成"跨三个仓的版本编舞 + 三次发布 + 三次对齐"；
  领域边界靠 arch-guard 锁依赖方向就能机械执法，不需要物理仓来执法。

### 15.2 五层

```
① 契约层        纯类型，零运行时
② Kernel 库     new Kernel()：module host + capability registry + 权限 broker
                + 事件流 + namespaced state + 数据根单写锁        —— 是库，不是进程
③ Agent 平台主干 loop + 九轴注册机 + seams + 会话权威 + 上下文治理
                + agent-protocol 数据面                          —— 唯一主干
④ 能力 mod 列    workspace / browser / model / memory / office / computer / game（§16.1）
                                                                 —— 默认进程内装载
⑤ 宿主层        完整宿主：Desktop / Workbench / velaros serve（同栈组装 + 声明支持轴）
                瘦客户端：Extension / Web / 移动（远程协议连宿主）
                                                                 —— 只有这两种角色
```

**层间铁律**：

- **依赖方向单向**：⑤ → ④ → ③ → ② → ①，反向 import 由 arch-guard 锁死。
- **能力 mod 进程内装载**是默认；要隔离就在 descriptor 的 isolation 轴声明，不改架构。
- **`bundled` = 编译期依赖**（不是运行时下载物）：随包能力就是普通依赖，走构建图，不走安装器。
- **`HostBridge` 自进程退役**：进程内装载后，宿主与能力之间不需要桥——桥是跨进程的产物，
  跨进程一退，桥就是纯开销。**为什么**：留着它就等于留着第二条注入路（违反原则二）。
- **`importSibling` 退役**：sibling 源码链接是多仓过渡态的拐杖，四仓终局下同 workspace 直连。
  **为什么**：sibling 链接让"哪份源码在跑"取决于本机目录布局，是不可复现的装配。
- **完整宿主必须声明支持轴**（沿用 `mod-architecture-blueprint` §3.4 的 partial-activation 与
  `requiredAxes` 语义，一字不改）：轴无落点 → 该轴缺席、mod 以 partial 态激活；命中 `requiredAxes`
  → 拒载并给可读诊断。

### 15.3 共享 = `velaros serve` 部署模式

- **裁决**：多产品共享同一份运行时**不再靠 daemon 形态**，靠 **`velaros serve` 部署模式**：
  **同一栈无头组装 + RPC 前脸**。serve 是完整宿主的一种，不是另一层架构。
- **daemon 遗产降级保留（不删）**：kernel daemon 的 **RPC / launcher / updater** 降级为 **serve 模式的
  配件**——它们是有效实现，只是不再是**架构形态**。**为什么**：这些是已验证的部署工程资产，
  删掉等于把 serve 模式的成本重付一遍（§10「结构可炸，行为资产不许丢」同款判据）。
- **`kernel-client` 收窄服务面**：只服务**瘦客户端**与 **serve 模式**；完整宿主进程内装载**不经
  client**。**为什么**：让完整宿主走 client 就等于给自己强加远程语义的税（原则一）。
- **双执行路径合一**：**Solo 即唯一执行路径**，`hasCapability` 分叉保险**删除**。
  **为什么**：两条执行路 = 两套行为基线，而"保险"分支恰恰是最少被真机走到、最容易腐坏的一条；
  单路不变量电池（§4）在合一后才是恒真式。

### 15.4 core 升格为真内核（2026-07-29 用户裁决）

- **裁决一 —— 一个身份**：`@velaros-ai/core` **不再是"共享工具 package"，它就是 Kernel 库本体**。
  P2 库化时，**kernel-sdk 的契约面** + **daemon host 的内部机器**（module host / capability registry /
  权限 broker / 事件流 / 状态命名空间）+ **core**（共享契约 / 错误 / 运行时工具）合并为**一个内核
  基础层、一个身份**——**不是** "core + kernel-sdk + kernel internals" 三件并存。
  **为什么**：三件并存就有三个"内核在哪"的答案，消费者按习惯各挑一件进，依赖方向立刻失去唯一
  解释，arch-guard 也就无从执法。
- **裁决二 —— 共享件归位**：散落各包的**真正跨域共享内容**（契约原语、错误类型、运行时工具）
  **迁入内核基础层**。
  **为什么**：跨域共享件散在各能力包里，等于每个包都成了别人的隐性依赖根；只有单一基础层才有
  单一 semver 面与单一 breaking 面。
- **裁决三 —— 反向纪律：领域语义逐出 core**：`chat-stream` 这类**聊天 / Agent 域**内容不属于内核
  基础层，**迁去 Agent 平台主干**。
  **为什么**：与既有语义词汇墙同一法理——内核一旦认识"聊天流""压缩""工具结果"，§2 的入核判据
  （pi 判据：存在至少一个合法产品不需要它）当场失效，Ring 0 冻结区就名存实亡。
- **裁决四 —— 代码卫生验收线**：**恒等转发类无聊函数一律清理，调用点内联**（点名先例：
  `createChatStreamScopeKey(id) => id` 这类三连转发）。
  **为什么**：§12.5 已定"无域语义的一行转发函数禁止——有含义才配有名字"；合并进内核基础层是
  一次性清算窗口，此时不清算等于把噪音**焊进内核身份**，日后再动就是改核。
- **形态归属**：内核基础层 = §15.2 的**第 ② 层（Kernel 库）**。**第 ① 层契约层（纯类型零运行时）
  仍独立不合并**——契约是**类型**（瘦客户端与外部 mod 开发者的消费面），基础层是**实现**；
  合并二者会把运行时拖进纯类型消费者。
- **去留判据（逐文件裁定是 P2 的事，本文只给判据）**：**认识领域词汇的出核**——一件东西若其
  类型或行为里出现"聊天/回合/工具结果/压缩/工作区/记忆"这类**域名词**，它就不属于内核基础层；
  只认识"模块/能力/权限/事件/状态/引用/错误"的才留。
  **为什么**：这是 §2 两条入核判据（pi 判据 + churn 判据）在文件粒度上的同一把尺，不是新标准。

### 15.5 仓库终局四个

| 仓                   | 内容                                       | 节奏                             |
| -------------------- | ------------------------------------------ | -------------------------------- |
| **VelarOS-Platform** | 契约 + kernel + agent 主干 + 能力 mod + UI | **单版本火车**（一起发）         |
| **velaros-apps**     | Desktop / Workbench / Extension            | 各自产品节奏（**合并时机后裁**） |
| **velaros-cloud**    | 云服务与 entitlement 核验（§13）           | 服务端节奏                       |
| **website**          | 官网与对外材料                             | 内容节奏                         |

- **现存多仓（Kernel / Capabilities / Model / Memory / UI / Agent / Core / Arch-Guard …）是过渡态**，
  **P1 起并入 Platform**；切换后旧仓按既有惯例归档进 `_retired-repo-bundles`。
- 拓扑细则、迁移中间态与归档惯例见 **[ecosystem-repo-topology.md](./ecosystem-repo-topology.md)**。

### 15.6 被本节取代的表述（活引用须带标注）

| 被取代表述                                                                  | 出处                                                                           | 取代日期   | 现判决                                                                                                                      |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------- | --------------------------------------------------------------------------------------------------------------------------- |
| 「Kernel 的正式产品形态是**独立共享 Kernel Service**」                      | 本文顶部 07-25 终裁横幅、§1 判决一                                             | 2026-07-29 | 形态 = **库**；共享 = `velaros serve` 部署模式（§15.1 原则一 / §15.3）                                                      |
| 「Ring 0 含 **protocol / RPC / SDK**（transport binding 是内核要求）」      | §2 Ring 0 第 2 项                                                              | 2026-07-29 | Ring 0 只要 protocol/调用信封；**RPC 绑定属 serve 部署模式**                                                                |
| 「Ring 3 = 通过 **SDK/Local RPC 连接 Kernel Service** 的 shell」            | §2 Ring 3                                                                      | 2026-07-29 | Ring 3 = **宿主层两角色**：完整宿主进程内装栈 / 瘦客户端连宿主（§15.2）                                                     |
| 「**WS1 交付 kernel-service**（架构目标）」                                 | §14 WS1                                                                        | 2026-07-29 | `kernel-service` 降级为 **serve 模式配件**，保留不删（§15.3）                                                               |
| 「Kernel Host 的 **mod-loader 拥有 pack 管理**」                            | `mod-architecture-blueprint` v4 修订 1 / §3.4                                  | 2026-07-29 | pack 管理**收归 Agent 主干 Loader**；两级注册机语义不变（blueprint v6 修订）                                                |
| 「skills / 自定义 agent / 插件市场 / pack 是**并行的扩展系统**」            | 分散于 skills、插件市场、pack 各自文档                                         | 2026-07-29 | **全部收敛为 mod 轴**，一格式一安装器一注册表（§15.1 原则四）                                                               |
| 「仓库**按领域分**（Kernel / Capabilities / Model / Memory / UI …各一仓）」 | `ecosystem-repo-topology` 全文                                                 | 2026-07-29 | **四仓终局**，现存多仓是过渡态（§15.5）                                                                                     |
| 「`HostBridge` / `importSibling` 是常设接线」                               | `desktop-agent-mod-wiring` §5、各仓 sibling 链接                               | 2026-07-29 | **均退役**（§15.2 层间铁律）                                                                                                |
| 「`hasCapability('velaros.agent')` 决定走 kernel 还是 Solo」                | `desktop-agent-mod-wiring` §4                                                  | 2026-07-29 | **双路合一**，Solo 即唯一，保险删除（§15.3）                                                                                |
| 「`@velaros-ai/core` 是**共享工具 package** / Core 与 Kernel 是两件东西」   | `ecosystem-repo-topology` 旧版、`package-extraction-map`、各包依赖描述         | 2026-07-29 | **core 就是 Kernel 库本体**；core + kernel-sdk 契约面 + host 内部机器 = **一个内核基础层一个身份**（§15.4）                 |
| 「`chat-stream` 等领域语义住在 core」                                       | 现状实现                                                                       | 2026-07-29 | **领域语义逐出 core**，迁 Agent 平台主干（§15.4 裁决三）                                                                    |
| 「记忆库**本体 = 嵌入式记忆树引擎**」（memory-tree 即记忆后端本身）         | §8「形态：双态一核」一条                                                       | 2026-07-29 | memory-tree 降为**未来后端档**；默认后端 = `memory-files`，后端整体 mod 化（§15.7 裁决四）                                  |
| 「记忆检索以 **SQLite + LanceDB 为底座**」（向量层是记忆地基）              | `kernel-evolution-plan` §当前基础、`coding-agent-v1-baseline` §3（已冻结基线） | 2026-07-29 | 向量层 = **可选派生索引**，住独立可选 mod `memory-vector`；不装则零嵌入依赖全功能（§15.7 裁决三）                           |
| 「记忆域向量层是**产品内部件**（随记忆产品发行）」                          | §8「knowledge 降级」一条在记忆域的外推                                         | 2026-07-29 | 记忆域向量层 = **独立可选 mod**；`@velaros-ai/memory/knowledge` 自身的向量层**不在本判决范围**，§8 原判不变（§15.7 裁决三） |

### 15.7 记忆后端 mod 化（2026-07-29）

> **定位**：本小节把 §7「记忆三端口」与 §8「记忆库独立产品」的**后端形态**判定并入 §15
> 原则四「一种扩展机制」。§7 三端口与 §8 的能力清单（六动词族 + 管理面 / Evidence 溯源 /
> Dream 消化器 / TreeDiff 版本化投影 / 可证明擦除 / BYO-Model 端口）**一条未改**；本节只回答
> 「记忆后端住在哪、怎么装、装几个、卸载时数据怎么办」。
> **落到 mod 龙骨的档位表、叠加语义与实施批次**见
> [mod-architecture-blueprint.md §九](./mod-architecture-blueprint.md#九记忆后端-mod2026-07-29-判决)。
> **边界**：本节只写裁决与边界，不写实现。

- **裁决一 —— 契约层只留窄记忆端口，零实现假设**：契约面 = §7 三端口 + §8 六动词面这一**动词
  契约**；端口不假设后端是树、是文件还是向量库，也不下沉任何后端 schema。
  **为什么**：这是「冻端口不冻 schema」的自然延伸——端口一旦假设某个后端形态，换后端就等于改核。

- **裁决二 —— 记忆后端 = kernel capability mod，不新增贡献轴**：后端经 **capability token**
  （`velaros.memory.store` 类）注册与发现，走既有 mod 轴；**不为记忆开第十根轴**。宿主未装任何
  后端时，由 partial activation 给出**「没装就没有」**的语义（该轴缺席、诊断可见），不是残废降级。
  **为什么**：§15.1 原则四——每个能力域自开一根轴，就是把刚收敛掉的五套并行扩展系统按域重新长回来。

- **裁决三 —— 向量库降位为可选派生索引**：LanceDB 从「记忆地基」改判**派生索引层**，与记忆树
  五物理根判决同构（**index = 可重建派生**，丢了能重建，不是权威内容）。
  **为什么**：派生物不配当地基。配套论据两条：打包体积（原生模块 + 平台包是分发重税）与
  **BYOK 免费模式下零嵌入依赖也要全功能**（§13「BYOK 免登录全功能核心」在记忆域的兑现）。

- **裁决四 —— 三后端三档**：`memory-files`（bundled 默认恒装，权威层）/ `memory-vector`
  （市场可选，语义召回增强）/ `memory-tree`（未来档，加密树后端，WS3 资产的归宿）。
  **为什么**：默认档必须零依赖、人可读可编辑、可 diff，才配当**权威层**；增强档与未来档一律以
  「可摘除」为前提入场。**memory-tree 的产品判决不变**（§8 能力清单原样成立），改的只是宿主形态
  ——它从「记忆库本体」变成**一个后端档**。

- **裁决五 —— 叠加语义：权威层恒在，派生层可摘**：files 是权威层；vector 装后 capture 双写、
  recall 并联（语义命中 → 回文件取全文）；**卸载 vector 只删派生索引，权威内容零丢失**。
  **为什么**：这是 blueprint §3.7 `orphaned-but-preserved` 的标准案例——「永不静默硬删」在记忆域
  必须比别处更硬：记忆是用户资产，不是缓存。

- **裁决六 —— 项目记忆随 git**：项目根 `.velaros/memory/` = 团队共享记忆（随仓版本化、随 clone
  分发）；全局记忆仍住 userData。
  **为什么**：团队记忆的分发渠道就是仓库本身，另造同步通道等于重造一次 git；与既有空间化记忆判决
  （全局 / 项目 / 站点分作用域）同轴，**不是新作用域**。

- **裁决七 —— 产品默认 files-only，vector 是引导中的推荐安装项**：新用户开箱 files-only；vector
  走市场安装链路，作为 **mod 市场链路的首个真样板**。
  **为什么**：官方功能自食狗粮（blueprint 裁决 6）——市场链路要么有真消费者，要么就是幻觉；用
  「可选、可卸、卸了不丢数据」的记忆索引当首样板，同时验证 §3.7 生命周期契约。

### 15.8 壳 UI 贡献轴族（2026-07-29）

**本节对内核边界的全部内容是一句既有铁律的重申**：聊天壳的 UI 贡献轴——顶部 Dock（`ui.dock`）、
右侧按钮区（`ui.actions`）、右侧栏选项卡（`ui.sidePanels`）、设置（`ui.settings`）与三档渲染梯
（声明式卡片 DSL / 沙箱 HTML / 原生 React）——**全部住 `velaros.mod.json` 的 `ui` 节，由产品壳定义、
解析与版本化；Kernel 与 Agent 主干对该节保持不透明（§15.1 原则四「各 owner 只读各节」）**。
故本节**零内核变更、零 Agent 轴变更**，也不新增任何 Kernel protocol 字段。

**为什么写进宪章而不只写蓝图**：UI 语义是最容易被「顺手灌回内核」的一类（一个渲染档枚举、一个
图标注册表、一个可见性条件表，都长得像"通用能力"）。此处显式登记边界，后续任何把渲染档 /
槽位清单 / 卡片词表塞进通用协议的提案，**开工前即判红**。

两条不可旁路的接缝：① UI 轴的 `invoke-capability` 意图**必过 Ring 0 permission broker**（§4，
默认 deny）——UI 不是绕开权限门的后门；② 自定义 entry/message 的**数据形状**仍走 §6「开放数据面」
（Agent capability protocol，不进 Kernel protocol），**渲染**走壳的三档梯——两者是正交的两条缝。

判决全文、词表与真实代码对照、槽位清单与实施波次见
[mod-architecture-blueprint.md §十](./mod-architecture-blueprint.md#十壳-ui-贡献轴族2026-07-29-判决)。

---

## 16. 游戏能力域与 game 空间判决（2026-07-30）

> **定位**：品牌第三产品 = **AI 游戏引擎**（类 Godot 极简、开发全委托 AI、人只保留 debug 必要的
> 可视化，右侧复用定制版聊天、复用组件库风格）。护城河 = **AI 闭环质量（写→跑→看→修）**，
> 不是引擎功能面。本节只写**归属与边界**两条判决（能力域立包 / game 空间），不写实施细节
> （运行时投影细节、场景清单字段、工具族参数、路线波次归第一阶段方案文档）。
>
> **第一阶段全线 web-only**：所有产品只押浏览器技术栈——游戏一律是 web 游戏、浏览器即引擎；
> 迁原生是做大之后才谈的事，本判决不为它预留结构。
>
> **不受影响**：§15 五原则五层、§4 permission broker 默认 deny、§10 守护清单、§13 商业模式
> 判决全部原样成立；本节**零 Ring 0 变更、零新增 Kernel protocol 字段、零新增 mod 贡献轴**。
>
> **实现者能动性 mandate**：本节及其下游方案是**方向参考，实现者的一手判断更高**——觉得别扭
> 就按自己的思路改，除安全铁律（§4 / §10）外皆可推翻；推翻后须按本文首条程序把新判决并回本文。

### 16.1 游戏能力域立包（2026-07-30）

- **裁决一 —— 能力 mod 列新增 game 包簇，按运行面拆职责子路径**：游戏域按 browser 先例拆分区，
  逐个过 §12.1「一包一义」：
  - `@velaros-ai/game/core`：域模型 + **场景/资产声明式清单 schema** + 契约，**零渲染依赖**。
  - `@velaros-ai/game/runtime`：**Phaser 4 投影** + dev server 集成 + **debug overlay**。
  - `@velaros-ai/game/tools`：`game:*` 工具族（v0 六件套 `game:scene_edit` / `game:run` /
    `game:stop` / `game:screenshot` / `game:query_state` / `game:input`）。**V0 断言边界已追裁
    （2026-07-30）**：保持 query 只读，不增加 `game:assert`；模型与验收电池直接基于同一份结构化
    query 结果判断。只有多个真实产品消费者共同需要断言 DSL 时再重议，测试便利本身不构成扩工具面理由。
  - `@velaros-ai/game/contracts`：renderer-safe 的工具、空间、Mod 与上下文源身份。
  - `@velaros-ai/game/composition`：宿主能力装配入口；Mod 定义和回合上下文分别走
    `@velaros-ai/game/composition/mod` 与 `@velaros-ai/game/composition/turn-context`。

  **四个分区名与门面收口是判决；物理形态已裁定（2026-07-30 追裁）= 单发布包 + 分区
  subpath exports，照 browser 现役形态**：新建单包 `@velaros-ai/game`，导出 `./core` /
  `./runtime` / `./tools` / `./contracts` / `./composition` 及 composition 职责子路径，源码分层
  `../VelarOS-Platform/packages/game/src/{core,runtime,tools,composition}`（先例
  `@velaros-ai/browser` v0.2.6 即此形态）；上列四名是**分区身份**，不是独立 npm 包名。
  **为什么**：Platform 单版本火车下四个独立包只有 `link:local` 联调与版本对齐成本、没有独立
  发布收益；分层边界与门面收口靠 subpath + check 链锁，一样硬。**拆包条件**：某分区出现真实的
  独立外部消费者（如第三方只依赖 core 校验清单）时再拆——单包拆多包是机械动作，反向合并不是。
  发布节奏一律随 Platform **单版本火车**（§15.5），不给 game 另开。

- **裁决二 —— 归 Platform 仓，不新增仓**：游戏域是**能力包**，落 `../VelarOS-Platform/packages/`。
  「四仓之外没有第五个终局仓，新领域一律是 Platform 里的包」（§15 原则五 /
  [ecosystem-repo-topology](./ecosystem-repo-topology.md) §1 与 §3 过渡期纪律第 1 条）对游戏域
  **原样适用**。**为什么**：游戏域一次判决常同时改场景 schema、运行时投影与工具族，分仓即把它
  变成跨仓版本编舞。

- **裁决三 —— 渲染器无关是 core 的入包条件**：`game-core` 的场景清单 schema **自 v0 起渲染器
  无关**（同一声明层将来投影 Phaser / Babylon 双后端）；`game-runtime` 第一阶段**只做 Phaser 4
  投影**，**Babylon 是已锁定的未来第二投影**（3D 不进第一阶段，只锁选型不开工）。**否决**
  Godot 外挂与自研渲染 / 物理；Godot 只留作远期「毕业导出」方向。
  **为什么**：投影层可换、声明层不可换——渲染器词汇一旦渗进 core，换后端就等于改核（与 §15.7
  裁决一「契约层只留窄端口、零实现假设」同一把尺）。

  **形状铁律**：玩法逻辑 = **TS 代码**（吃 LLM 先验）；场景 / 资产 = **声明式清单**（基底 + 补丁
  - 继承、扁平分块、**稳定人类可读 slug id**，**禁生成式数字引用**——Unity YAML 的 GUID 间接层
    是反面教材）。§10「UX 铁律直接写进执行层工具定义契约」（可引用句柄 / 钳制不拒绝 / strip 不 strict /
    缺参给默认 / 字段无歧义推断 action）**延续到场景 schema 与 `game:*` 入参**，不在游戏域另立宽容
    标准。

  **V0-1 机械门澄清（2026-07-30，2026-08-02 补充）**：已裁定物理形态是单包按职责导出，
  因此各职责分区共享一份 `package.json`；V0-3 加 `phaser` 依赖后，不能再用“包 manifest 不含
  Phaser”证明 core 纯净。权威判据改为 `packages/game/src/core/**` 的**导入图零
  Phaser/Babylon**，并机械锁依赖方向 `contracts/core → runtime/tools → composition`（禁止反向）。
  composition 的根入口不再汇总宿主实现；Mod 与 turn-context 使用显式子路径，渲染器共享身份只依赖
  `contracts`。Platform
  `scripts/capabilities/check-arch-boundaries.mjs` 已实现该门。这个澄清不放宽裁决三，反而把不可执行的
  假门换成与单包物理现实一致的真门。

- **裁决四 —— 走既有通道，不开新轴**：`game:*` 经 **Agent 主干唯一注入路**进宿主（§15 原则二
  「四通道一主干」），bundled-official 用裸名（`game_` 是域前缀约定，不是 mod 前缀）；
  turn-context 三源 `game.runtime-errors` / `game.selection` / `game.scene-state` 走既有
  turn-context 源轴（§2 八源协议的同一根轴，**不是新源类学**）；工具专属卡走既有正门
  `ToolRenderRegistry`——**不加 render-slot、不动 ContentBlock 闭集**（§15.8 同一法理：UI 语义
  不得顺手灌回通用协议）。

  **V0 过渡宿主边界追裁（2026-07-30）**：第四空间尚未落地时，`game` 工具类别挂在
  system/project 会话，browser 空间明确 deny；运行页面由 game composition 按 project session
  派生独立 BrowserRuntime page session。它复用 BrowserRuntime 的页面/截图/受控求值能力，但
  **不复用 browser 空间的 site binding，也不改 browser 当前站点**。为什么：game 同时需要项目根
  文件身份与页面控制，把它塞进 browser 空间会制造 root/site 双 binding；让 project 会话冒充
  browser 当前页则制造双所有者。V1 game 空间落地后，这个 page session 迁入 game 舞台，领域端口不变。

- **裁决五 —— debug overlay 住 game-runtime，壳只是 webview**：dev 模式自带 overlay（碰撞体 /
  实体边界 / 日志 / 点选实体上报 selection）**做进 `game-runtime` 包**，不做进任何宿主壳。
  **为什么**：overlay 是引擎能力不是产品界面——它必须随包走到任何宿主（webview / 将来的独立
  宿主 / 云预览）；留在壳里就是给第二个宿主重写一遍。

- **商业口径（与 §13 一致，零新增）**：引擎 + 编辑器**免费**；收费面只有 Cloud 托管发布（游戏 =
  URL 分享）/ 云资产生成 / 模板与 remix 市场。**kernel 与 game 包内零商业逻辑**——entitlement
  只声明，核验在 Cloud。

### 16.2 game 空间（2026-07-30）

- **裁决一 —— 终局 = 独立 game 应用（类 Workbench）；第一阶段 = Desktop game 空间孵化
  （2026-07-30 用户裁决）**：第三产品的**既定终局产品形态是独立应用**（Workbench 同款：独立仓/
  独立宿主，共享 Platform 包）；但**现在不拆**——第一阶段以 Desktop 的 **game 空间**孵化：中央
  舞台 = **webview 跑游戏 dev server**，右侧**复用 Desktop 现成富聊天**。**拆出条件 = 富会话
  渲染面包化完成**（该债由此从「无限期推迟」升级为**拆出前置、排期内**；§14 聊天页收割验收线
  一字不改）。
  **为什么先孵化**：富聊天渲染面今天只活在 Desktop（`apps/desktop/src/renderer/src/features/chat/surfaces/**`，
  尚未包化），今天拆独立宿主会当场撞上 Workbench 的同一缺口（聊天面只有极简 fallback）——
  不让第一版产品带着残聊天出生。
  **薄壳可拆铁律**（防孵化期长出耦合，机械判据三条，参照「Workbench 与项目工作区共用一套能力」
  的模式）：① Desktop 只许按职责 import `@velaros-ai/game/contracts` 或 `composition` 子路径，
  renderer 只能 import `contracts`；该边界由 capabilityOwnershipBoundary 执法；② Desktop 侧游戏代码只许三类——
  端口适配（process / page / documents host）、注册行（工具类别 / 常驻 / 角色 / descriptor /
  卡片注册）、舞台 UI 组件——**任何游戏领域判断一律进包**；③ 拆出演练判据：新宿主提供同三类
  端口 + 复制舞台组件，Desktop 删 game 空间即净退场（参照 workbench 摘除先例），做不到即耦合
  已发生、当缺陷修。

- **裁决二 —— 宿主×空间按需注入矩阵加 game 一行**：第一阶段 **只注入 Desktop**；Workbench /
  浏览器插件 / `velaros serve` 不注入。矩阵行文见 §2「宿主×空间按需注入矩阵」；该矩阵的铁律
  （**任何宿主不得把空间集烧死成编译期封闭枚举，注入轴保持开放可拓展**）对 game 原样适用。

- **裁决三 —— descriptor 语义定调**（单源 =
  `apps/desktop/src/shared/capabilities/DesktopCapabilityScopeDescriptors.ts`）：
  - `binding: 'root'` —— 绑游戏项目目录，免费继承 project 骨架（工作区文件能力 / goal mode /
    项目根同步）；**不新增 identityStrategy**（新身份策略是内核演进，不在本判决范围）。
  - `toolScope: 'game'` —— **专属 game 类别，不沿用 `'project'`**：
    `apps/desktop/src/shared/capabilities/DesktopToolSpacePolicy.ts` 的类别归属按 scope→空间
    映射判定，沿用 project 会在 `activeSpace='game'` 时被判 space-mismatch 拒掉；专属类别同时
    是 `game:*` 工具族的正确家。
  - `memoryScope: 'project-root'` —— 复用既有值，`apps/desktop/src/main/memory/DesktopMemoryScope.ts`
    零改动。
  - `turnContextSourceIds` —— 三源 `game.runtime-errors` / `game.selection` / `game.scene-state`
    - 既有 `task.lifecycle` / `memory.recall`。

- **裁决四 —— 第一阶段作内置第四预制空间，mod 化留待注册轴开放**：game 空间与 system /
  project / browser 同档，是**第四份官方预制 descriptor**；**mod 化注册排在 §2 空间三阶段的
  ③「注册轴开放」之后**——今天 Desktop 对外部 pack 的 `spaces` 与 `turnContextSources` 两轴
  仍 unrouted（硬证据：`apps/desktop/src/main/kernel/AgentModRuntime.ts` 的
  `DesktopAgentModUnroutedAxes`）。**为什么**：把第三产品压在未接线的轴上，等于让产品排期给
  基建排期背书；「硬编码枚举 → 预制声明 → 注册轴开放」这条路三预制空间自己走过一遍，game 走同一条。

- **裁决五 —— 「零分派点改动」在 game 上不成立，预算必须留真代码**：§2 空间可组装的机械定义
  在 game 上有**五处**实测缺口，**当作真代码预算，不当声明糖**：
  ① `apps/desktop/src/shared/capabilities/DesktopCapabilityScopes.ts` 的 `WorkspaceSpaceKind`
  扩值 + descriptor 单源的 `SpaceToolScope` 扩 `'game'`；
  ② `DesktopToolSpacePolicy.ts` 的 `ToolSpaceCategoryScope` 与 `categoryScopeToWorkspaceSpace`
  加 game 映射 + 新类别规则；
  ③ `apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts` 四处 `activeSpace === Scope.Project`
  别名硬分派（`hasProjectWorkspace` ×3 / `allowSubAgents`，import 别名逃过
  `noEnumDispatchRegression` 棘轮）改 `binding === 'root'` 查表——**顺手还债**；
  ④ 空间切换器 `apps/desktop/src/renderer/src/features/chat/surfaces/chatSpaceSwitcherModel.ts`
  与 `ChatSpaceSwitcher.tsx` 的三项硬编码数组 + 6 值 action 闭集扩第四段；
  ⑤ 中央舞台挂载 `apps/desktop/src/renderer/src/features/chat/surfaces/ChatWorkspaceStageChrome.tsx`
  ——舞台不按空间分派而按「有没有项目根」三元分派，game 是 `binding='root'` 会默认落进项目舞台，
  必须插显式空间判断（拍板时的侦察口径是「四处」，本处为落地前核实新增）。
  **为什么**：登记缺口是为了不让「新增空间 = 一份 descriptor」变成排期谎言；③ 是棘轮漏网的
  存量违规，借本批消掉。

- **验收（§10 验收仪器同款纪律）**：`dev/agent-lab/Catalog.ts` 加 **desktop-game-loop** 连续旅程
  （形态铁律：同一会话持续推进一个任务，不写散装单测）；旅程断言的是 **AI 闭环
  （写→跑→看→修）**，不是引擎功能面。**`game` 常设独立套件，不并入 `friction` 默认门
  （2026-07-30 追裁）**：改游戏链路必过 `--suite game`；`friction` 保持三空间、门时长不涨。
  并入仅在 V1 落地且该旅程连续稳定（两周零假红）后重议，默认不并——不稳定的新旅程
  进默认门只会污染「基线 = 零调用失败」的信噪比。

- **不做清单（第一阶段封口，防功能面蔓延）**：不自研渲染 / 物理；3D 不进第一阶段；无可视化
  脚本；无时间线动画编辑器；不追平 Godot 功能面；不兼容 Unity / Godot 工程；无 Steam / 原生导出。

### 16.3 交付形态：mod 包，不默认常驻（2026-07-30 用户裁决）

- **裁决 —— 游戏能力不作为 Desktop 默认存在**：以 **mod 包**形态交付——装了/启用了才有，停用
  即消失。第一阶段 = **bundled-official mod pack**（代码随 Desktop 编译，身份/启停/回落走既有
  mod 体系；**默认不启用**，由市场/设置一键启用；启停免重启，停用回落零痕迹，数据按 mod 体系
  孤儿保全纪律处理）。
- **启用门统一**：工具类别注入、常驻集、角色模板、game 空间可见性（切换器第四段）、舞台挂载、
  工具专属卡注册——**全部以 game mod 激活为唯一前提**；mod 未启用时任何用户面不得出现 game
  痕迹。
- **轴现实与演进**：今天 `spaces` / `turnContextSources` 两轴对 pack 尚 unrouted（§2 空间三阶段
  的③未开），故第一阶段 game 空间 descriptor 仍是内置预制、**可用性受 mod 启停门控**（预制声明
  - 启停门，不是硬编码常驻）；阶段③注册轴开放时，game 空间与 turn-context 三源的注册**迁入
    manifest**——**game 是空间轴 mod 化的第一个真消费者**，以产品倒逼基建。
- **定位**：game = 「万物皆 mod」的旗舰示范——第三产品整体以 mod 形态存在，证明产品级能力可以
  完整 mod 化。**与 §16.2 薄壳可拆铁律同构**：mod 停用就是可拆性的日常演练（一次微型「删空间
  净退场」），两者共用同一判据（领域零散落、只 import composition）。

## 17. 外部 agent 引擎判决（2026-07-30）

> **定位**：Claude Code / Codex 这类**完整外部 agent CLI**（自带工具、自管上下文与压缩、有自己的
> 会话账本）以「**执行体（executor）**」身份接入：**以对方为主体，Velar 打辅助**（渲染增强 / 原生
> 审批 / 登录探针 / 记忆注入 / 工作区绑定）——对标 VS Code / JetBrains 嵌入形态，仓内同哲学先例 =
> 浏览器扩展桥。实施蓝图 = [agent-engines-blueprint.md](./agent-engines-blueprint.md)（分层 / 契约
> 形状 / 引擎事实 / spine 清单 / 分批分工归它，本节只留判决）。
>
> **实现者能动性 mandate**：本节及蓝图是方向参考，实现者一手判断更高；除安全铁律（§4 / §10 /
> 本节裁决五）外皆可推翻，推翻后按首条程序并回本文。

- **裁决一 —— 执行路合一律的适用面澄清（§15.3 补充，非例外）**：§15.3「Solo 即唯一执行路」保护的
  是**同一会话种类不得有两条路**。engine 会话是**新会话种类**，走自己唯一的一条路
  （EngineExecutionCoordinator，ExecutionCoordinator 的同级兄弟）；Solo 会话永不进 engine 路，
  engine 会话永不进 Solo。engine 路必须逐条继承协调器三不变量（流事件只走 chatStreamProtocol 帧
  不旁路 / 一次发送一次 run / 中止失败也走完终态帧），外加多宿主一条：**一条引擎会话只有
  EngineSessionService 里的一个 driver 实例、一把互斥、一条流；surface（engine 空间 / workbench /
  game）只做视图与增强，禁自起 driver**——否则「每 surface 一条执行路」以三倍规模复刻双路漂移。

- **裁决二 —— 否决记录（三条不走的路）**：① 不接模型适配器层（它们不是补全端点，双 agent loop
  打架）；② MCP 不当主路（同步调用挂整轮 / 无探针自愈 / 无原生审批；`codex mcp-server` 留给用户
  手配尝鲜）；③ 子 agent 派发不当主形态（派工是引擎落地后的廉价副产品：exec 一次性方言 +
  task.lifecycle，非主干）。

- **裁决三 —— 归一化目标 = AgentEvent 子集，不造第二套事件词汇**：方言适配器（Agent SDK /
  codex app-server）把引擎事件直译成 `AgentEvent` 子集 + 单调 seq，由此 ChatStreamBridge /
  chatStreamProtocol / 快照回放 / 渲染卡片**全复用，零第二渲染路**。适配器只做翻译，禁长业务
  （记忆注入 / 渲染增强 / 跑分采集全在抽象层之外消费归一化流）。

- **裁决四 —— 空间与边界**：第五预制空间 `engine`（binding:'root' / toolScope:'engine' 专属档且
  类别空集 = Velar 工具零注入的机械表达 / memoryScope:'project-root'），spine 走 §16.2 裁决五同款
  分派点清单；**主进程从 `folders.json` 权威解析执行体路由，renderer 不能经 space 或发送载荷
  伪造；分流键 = 会话的执行体绑定（folder 声明），空间不参与路由**（多宿主由此免费）。
  engine 会话不进上下文治理 v2 / 压缩 / handoff（引擎自管）。层名 `agent-engines`
  （`ExternalAgent*` 已被浏览器扩展桥占用）；代码 v1 住 Desktop wing，抽取判据 = 独立消费者成真。

- **裁决五 —— 安全铁律（不可推翻档）**：危险旗标（`--dangerously-skip-permissions` /
  `--dangerously-bypass-approvals-and-sandbox`）**不进任何默认档**；沙箱默认工作区内写、区外拦；
  凭据零经手（引擎用用户自己的订阅/key，Velar 不注入不存储）；审批走既有确认链且挂起态必须落盘
  （WAL，重启重建）；turn 开始前先写 WAL（崩溃后 reattach 不留半孤儿）。**审批挂起的可恢复性
  以引擎原生协议为限，不可恢复时 fail-closed，禁止伪装可批**。

- **交付与验收**：随包能力 + 启用门（§16.3 精神：默认不出现 / 启用才可见 / 停用净退场，载体由
  实现者判断）；journey-engines 与四引擎对比套件**常设独立，不并入 friction 默认门**。
