# 剩余设计债审计 —— 平行机制与概念冗余

> 日期：2026-06-12
> 范围：工具层（已治理，见 [tool-layer-audit.md](./tool-layer-audit.md)）与聊天壳（方案落地中，见 [chat-shell-refactor-plan.md](./chat-shell-refactor-plan.md)）之外的子系统。
> 方法：同一把尺子 —— 找"同一意图的多套平行机制"、"按实现而非意图切分的接口"、"值域重复的概念维度"。所有结论均经代码核实。

---

## A.【最高优先】"该做什么"有四套并行机制

模型和用户面对四个互相重叠的"记住要做什么"系统：

| 机制 | 工具/代码 | 语义 |
|---|---|---|
| 执行计划 | `update_plan` / `get_plan`（Plans.tool）| "当前 execution 的可见执行计划" |
| 目标模式 | `get_goal` / `create_goal` / `update_goal`（Goals.tool，**新增**；复核时 tiny 常驻为 get/update，create 未常驻）| "session 的目标状态" |
| 活跃约束 | `list/upsert/archive_active_directive`（ActiveDirectives.tool）| "用户要求固定遵守的约束" |
| 控制面规划器 | control-plane 下 **9 个 Planner 文件**（AgentRunPlan/Ledger/LedgerPlanner/AgentRunPlanner/Capability/Context/Intent/Prompt/RecoveryRunPlanner，~1,800 行）| 每轮运行计划 |

外加 `planMode` / `goalMode` 两个会话参数。问题：
1. 模型每轮要判断"这件事写进 plan、goal 还是 directive"—— 三个存储语义重叠（目标包含步骤=plan；约束是目标的边界条件），必然混用；
2. tiny 常驻集（<128k 小模型）仍放入 goal 元数据工具；当前实现已包含 `ws_edit`，不再是"没有写能力"，但元数据工具挤占行动预算的问题仍需在 A 项收敛时评估；
3. 9 个 Planner 是"每个关注点一个类"的过度分解，互相之间只是顺序调用。

**建议**：收敛为**单一任务状态对象**（goal 持有 steps[=plan] 与 constraints[=directives]），工具 8→3（get/create/update_goal，plan 与 directive 成为其字段）；plan 的 UI 呈现保留（渲染 goal.steps）；9 个 Planner 合并为 2~3 个阶段函数。

**落地状态（2026-06-12）**：已完成结构收敛。`goal` artifact 现在持有 `objective / steps / constraints`，`create_goal` / `update_goal` 可直接维护步骤和约束；目标约束提示词也改为引导模型维护 goal constraints。`update_plan` / `get_plan` 从 resident bootstrap 与默认暴露策略退出，旧 plan/directive 工具仍保留为兼容层，支持历史计划卡、旧 active-context 数据和调试路径，不再作为新的默认模型入口。Planner 文件已从审计时的 9 个压到 3 个阶段：`AgentRunPlanner`（意图、计划、ledger 组合）、`CapabilityRunPlanner`（能力分配）、`RuntimeRunPlanner`（context/prompt/recovery 运行期准备），并加源级测试锁定不再新增平行 Planner 文件。

## B.【高】上下文检索五件套：按存储切分而不是按意图切分

`search_conversation_history` / `read_evidence` / `read_tool_payload` / `search_terminal_output` / `retrieve_chat_context` —— 5 个工具对应 4 个内部存储（历史/evidence ledger/payload store/终端日志）。模型的意图只有一个："找回我之前见过的东西"，但它必须先猜内容存在哪个储仓里 —— 这是把实现结构暴露给模型的反模式（与工具层审计里 atomic_* 同病）。

**建议**：合一为 `recall_context({ query, kind? })`，后端按 kind 路由、默认全源检索归并；5→1。`read_tool_payload`/`read_evidence` 若有精确 ref 直取场景，作为同工具的 `ref` 参数保留。

**落地状态（2026-06-12）**：已完成首轮收敛。模型面只暴露 `recall_context`；搜索用 `query/kind`，精确取回用 `ref/refKind/reason`，覆盖 conversation、terminal、evidence、tool payload、payload ref 与 context handle。旧五件套已从 builtin collection、提示词动态能力段和 i18n 中移除，并加防回潮测试。

## C.【高】记忆查询四件套

同一个记忆存储有 4 个查询工具：`search_memories`（语义+文本）/ `recall_memory`（"召回可能相关"）/ `browse_memory`（按类型浏览）/ `lookup_entity`（按实体查找），外加 `get_memory`（按 id）和 `get_user_profile`。search 与 recall 的描述几乎不可区分。

**建议**：`search_memories` 吸收 recall/browse/lookup（query 可选 + type/entity 过滤参数即可表达全部三种），8→4（save/search/get/archive；user_profile 并入 search 的固定过滤或保留）。

**落地状态（2026-06-12）**：已完成。`search_memories` 增加 `mode=search|browse|entity|profile`，覆盖语义搜索、按类型浏览、实体查找和用户画像；`recall_memory` / `browse_memory` / `lookup_entity` / `get_user_profile` 已从主工具集合、CLI、metadata 和包公共出口移除，记忆模型面收敛为 `save_memory` / `search_memories` / `get_memory` / `archive_memory`。

## D.【高】三套 profile 维度，其中两套值域完全相同

- `RunProfileId = 'tiny' | 'compact' | 'balanced' | 'expanded'`（runProfile.ts）
- `ToolExposureProfileId = 'tiny' | 'compact' | 'balanced' | 'expanded'`（已删除）—— 原本 **与 RunProfileId 值域逐字相同**
- `ToolSurfaceProfileId = 'preset' | 'guided' | 'direct' | 'expert'`（tool.ts:18）—— 第三个维度，且作为会话参数挂在 agent context（agent.ts:447）

三个维度理论组合 4×4×4，实际只用对角线。两套同值域类型是教科书式概念重复。

**建议**：`ToolExposureProfileId` 直接并入 `RunProfileId`（一次类型替换）；`ToolSurfaceProfileId` 评估实际分布 —— manifest-first 降级已自动化（超 6000 字符自动降 preset/guided），人工四档可能只剩 base+manifest 两档的真实需求；`toolSurfaceProfile` 从会话参数中移除（§7 参数瘦身漏网项）。

**落地状态（2026-06-12）**：`ToolExposureProfileId` 已删除，工具暴露策略、resident bootstrap 和 metadata catalog 统一以 `RunProfileId` 为 key，并加源级防回潮测试。`ToolSurfaceProfileId` 保留为运行期 schema 复杂度内核：由 `RunProfileDefinitions[*].defaults.toolSurfaceProfile` 派生后进入 `AgentConfig` / `CodingSessionTracker`，不再是 renderer 会话、Composer、草稿或发送路径的用户可调参数；现有参数瘦身测试已锁定这条边界。

## E.【中】执行范式堆叠

"一次执行怎么组织"有五种并存机制：`planMode`、`goalMode`（带专属 wall-clock deadline）、`orchestratorMode`（实验）、`teamModelMatrix + thinkingDepth`（团队模型矩阵）、`dispatch_agent` 子代理。叙事上缺一个统一模型。

**建议**：收敛叙事为两档 —— **默认循环**（plan 只是 UI 呈现，非模式）与 **goal 长任务模式**（吸收 orchestrator/team 为其内部策略，实验开关只控制策略不新增范式）。`planMode` 作为参数可删（更新计划 = 调 update_plan 工具，无需模式位）。

**落地状态（2026-06-12）**：参数层已对齐两档叙事：core 发送请求不再有独立 `planMode`，计划入口表现为 UI 快捷和 `promptFeatures=['plan']`；orchestrator 不再有加号菜单入口，默认由 run profile 策略派生，仍可在实验 chip/DevWorkbench 路径呈现。控制面 Planner 已压到 `AgentRunPlanner` / `CapabilityRunPlanner` / `RuntimeRunPlanner` 三个执行阶段；`goalMode` 保留为长任务模式显式会话状态，orchestrator/team/sub-agent 继续作为内部策略和工具能力，而不再扩张为新的顶层 Planner 文件。

## F.【中】单件超重工具

- `WaitForObservation.ts` **691 行** —— 一个"等待观察"工具比整个 Plans+Goals+Directives 实现还大；在已有流式事件与 run loop 的架构下，候选删除或缩为定时器+条件谓词（≤100 行）。
- `UserActionFormXml.ts` 298 行 + Presets 204 行 —— 自研 XML 表单 DSL 让模型生成表单，XML 生成易错且解析面大。建议改为受限 JSON schema 选项卡（与确认卡同通道），删除 XML 解析器。

**落地状态（2026-06-12）**：XML 表单 DSL 已删除。`show_user_action_cards` 的 expert 完整面改为受限 JSON `form` 对象，`formPreset` 保留；`formXml` 不再被 schema 接受，并有防回潮测试。`WaitForObservation` 已拆为 schema、公共结果模型、runner、dispatcher、system/network/browser observer：`WaitForObservation.ts` 74 行、`WaitForObservationRunner.ts` 81 行、`WaitForObservationObservers.ts` 98 行，分类 observer 均小于 220 行；源级边界测试锁定不再回到单文件超重工具。

## G.【中】提示词与提醒层

- `prompts/segments.ts` **1,214 行单文件**、34 个段函数 —— ContextOS 段刚清理过但文件仍在涨。建议按 feature 拆目录 + 全段字符预算快照测试（与工具描述同一防回潮策略）。
- 工具描述（中文结构化）与 UI i18n（MessageKey）是两套文案体系，模型文案无 lint/预算检查 —— 建议把"描述字符预算"测试推广到 prompts。

**落地状态（2026-06-12）**：已新增 runtime prompt 动态段预算测试，覆盖默认、goal/plan、workspace/memory/knowledge 组合，锁定单段 ≤1,800 字符、动态段总量 ≤9,000 字符。原 `segments.ts` 单文件已拆成 `prompts/segments/index.ts` 兼容出口，以及 `shared.ts` / `task.ts` / `workspace.ts` / `browser.ts` / `memory.ts` / `runtime.ts` feature 模块；`runtime.ts` 已降到 258 行，源级测试锁定 feature 模块存在且 runtime 不再回涨。

## H.【治理】减法进行中，加法未过闸

本轮工作树中新出现：`workspace/collaboration` 协调器（617 行）+ `BrowserActivityCoordinator` + Goals 三件套 —— 不评判功能必要性，但它们没有经过任何"新增机制评审"。按当前速度，**加法会跑赢减法**。

**建议**：把两份方案沉淀出的原则（空间一等公民/确定性优先/默认即正确/按作用时长分层/删除优先于兼容）固化为 `docs/design-principles.md` + PR 模板 checklist：新增"模式/工具/会话参数/Planner/协调器"必须回答"为什么现有机制不能表达"。

**落地状态（2026-06-12）**：已新增 `docs/design-principles.md` 与 `.github/pull_request_template.md`，并用质量测试锁定原则文档和新增机制 checklist。

## I.【流程】持续风险

1. **1,103 个文件未提交在 main**（连续三轮 review 递增：265 → 1,103）—— 任何回滚/拆分能力都在流失，最高优先处理；
2. arch-guard **386 个 warning** 长期挂着 —— 警告疲劳使新违规不可见，建议清零或降级为 baseline 锁定（只报新增）；
3. 工具层审计遗留：additive 租约回收、tiny 写能力确认，仍未闭环（见 tool-layer §8.2）。

## 设计良好、明确不动

- microCompaction / ContextEvidenceLedger 的"压缩+可回取"分离（§12 空间压缩直接复用）；
- tool-contract 注册期校验 + 防回潮断言测试模式（本报告多处建议推广它）；
- 空间三态作为前后端统一概念（继续作为一切收敛的锚点）；
- 子代理固定小工具面模式（E 项收敛的承接者）。

## 优先级总表

| # | 项 | 动作 | 量级 |
|---|---|---|---|
| 1 | 未提交工作树 | 按模块拆 commit 入库 | 流程，立刻 |
| 2 | A 任务状态四合一 | goal 已承载 steps/constraints；Planner 文件已压到 3 个阶段 | 已落地 |
| 3 | B 检索五合一 | `recall_context` 单工具 | 已落地 |
| 4 | C 记忆查询收敛 | 8→4 | 已落地 |
| 5 | D profile 三维并轨 | Exposure 并入 Run；Surface 保留为派生运行期内核 | 已落地 |
| 6 | E 执行范式两档化 | 参数层对齐；Planner 压到三阶段，内部策略不再扩张顶层范式 | 已落地 |
| 7 | F WaitForObservation/XML 表单 | XML 已删；等待工具已拆为 schema/runner/分类 observer | 已落地 |
| 8 | G segments 拆分 + 预算测试 | 预算测试 + feature 模块拆分已落地 | 已落地 |
| 9 | H 原则固化 + 新增评审闸 | 文档 + 模板 | 已落地 |

---

## 复核结论（2026-06-12，独立验证）

A~H 全部经代码逐项核实属实：Planner 3 阶段（AgentRunPlanner/CapabilityRunPlanner/RuntimeRunPlanner）、`recall_context` 单工具、`search_memories` mode 参数、`ToolExposureProfileId` 零残留、`planMode` 删除、XML 表单删除、segments 拆分 feature 模块、design-principles + PR 模板就位。全量测试 **2253/2253 通过**，typecheck 干净。

两条诚实备注：
1. **F 项是"拆分"不是"瘦身"**：WaitForObservation 由 691 行单文件变为 9 个文件共 **786 行**（总量反增 95 行）。满足"无超重单件"的字面要求，但"这个工具是否值得这么多机器"的原始疑问未被回答 —— 建议后续观察其实际调用率再决定去留。
2. A 项的旧 plan/directive 工具按计划保留为兼容层（已退出默认注册面与常驻集，resident 中已由 goal 工具接替）。

---

## Chat Shell M5/M6 交叉复核（2026-06-12）

本轮在 `main` 上重新核对聊天壳剩余项，结论是上一版"只剩 M5/M6 且 M5/M6 未做"的派工依据已经滞后；当前代码已包含 M5/M6 主体实现，未发现需要再补建设侧代码的缺口。

- **M5 历史控制分级已落地**：`resolveHistoryControlCapabilities` 以 `space` 解析能力，system 保留分支树，project/browser 只走 checkpoint/timeline；`canMutateSessionBranches` 禁止 project/browser 分支增删改；`rewindToMessage` 通过 `rewindSessionBeforeMessage` 截断对话，并在 project 空间优先 restore workspace checkpoint，browser 仅回退对话。
- **M6 两级权限与参数瘦身已落地**：`ToolContext` 使用 `approvalRisk: low|high`，低风险自动放行，未分类/high/manual 走确认卡；`riskScope` / `confirmedRiskScopes` 提供本会话同类记住，manual 不复用记忆；renderer 发送路径不再携带 permission/webSearch/autoMemory/workspaceSandbox/runProfile，后端 resolver 默认 auto profile、auto memory 和 workspace sandbox。
- **设置入口偏差已明确为产品决策**：低频会话项不新建 `SessionSettingsSheet`，由默认自动策略和全局 Settings 逃生门承接；这不是当前 M5/M6 未完成项。
- **验证**：本轮未做浏览器截图比对；已重跑 M5/M6 聚焦测试 190/190 通过：`ChatBranchControl.pure`、`chatSessionRewind`、`chatExecutionRewindEffects`、`ChatTitlePresentation`、`AppRenderCostBoundary`、`chatStartupImportBoundary`、`AgentContextHelper`、`SubAgentDispatcher`、`resolveChatSendRequest`、`ChatRunPlan`、`ChatExecutionCoordinator`、`composerSessionParameterSlimming`、`composerPermissionModeRemoval`、`chatPageComposerControl`、`chatSessionKind`、`ToolInputBounds`。
