# Agent 链路对齐升级（以 Claude Code / Agent SDK 能力模型为标杆）

> 类型：现行设计文档（能力对标 + 升级路线）。基线日期 2026-07-24。
> 范围：全 agent 链路——dispatch / loop 引擎 / 执行三件套 / 上下文治理 / 工具库 / 角色提示词 /
> hooks / 技能与文件式 agent / 完成通知生命周期。
> 边界裁决以 [kernel-contract.md](./kernel-contract.md) 为准；本文只做「能力对齐 + 对齐后哪些实现该删该重写」。
> 进度口径：**已完成面 vs 待办如实标注**。F5 主控已就 9 个裁决点全部拍板（全采纳本文推荐）。
> 证据路径省略公共前缀 `packages/` / `apps/`。
>
> 包位置提醒：`@velaros-ai/agent`、`@velaros-ai/core` 住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/{agent,core}`）；下文 `packages/**` 路径指该仓内结构，
> `apps/**` 指本仓。历史批记里的 `agent-runtime` 即今天的 `@velaros-ai/agent`。

---

## 0. 一句话总判

**子 agent 系统在「能力清单」维度已基本追平、局部超过标杆**（resume 续跑、运行中 relay、结构化输出、
确定性编排 IR、文件式自定义 agent、隔离沙箱+验证写回、防滥用熔断+发现黑板均存在且真机验证过）。
真正的差距不在缺能力，而在**三类形态债**：

1. **双引擎分裂**：主循环（`SoloStreamLoop`）与子循环（`QueryLoop`）是两套并行手写编排，四类护栏
   （turn cap / 软收尾 / 瞬态恢复 / 降级阶梯挂接）各维护一份——标杆是单引擎多面。
2. **三重死骨架**：五角色路由层（主链路已绕开）、`ExecutionService` 委派执行图（零生产者）、dispatch
   授权死桩（S3，**本批已删**）——都是上一代编排愿景的残留，与现役 `SubAgentDispatcher` 平行存在，
   持续误导后来者。
3. **能力半暴露**（**B2 本批已补齐**）：结构化输出只给 Workflow 不给 `dispatch_agent`；effort（thinkingDepth）
   管线存在但派发面无参数；usage 已进 span 账本但不回传父结果——三项已薄层补齐，见 §3'/§5。

升级主轴 = **删死骨架 → 合三态债 → 薄层补齐 → 单引擎统一**（最后一步压在 S1 流消费重写之后）。

---

## 1. 差距地图 A：标杆 7 能力 × 子 agent 系统现状

图例：✅ 已有且形态对齐 ｜ 🟡 半有（能力在但形态/暴露面不对）｜ ❌ 缺失 ｜ ⛔ 判不搬

| 能力域 | 判 | 差距性质 |
| --- | --- | --- |
| agentType / model 覆盖 | ✅（model 双轴 + 健康度路由，超出标杆） | 对齐 |
| reasoning effort 覆盖 | ✅（B2：`dispatch_agent.effort` + 自定义 agent frontmatter effort → `route.runtimeOverride.thinkingDepth`，缺省继承会话 effort） | 对齐 |
| isolation | ✅⛔ writeScope 子 agent 自动进 isolated-child sandbox + 写回验证门（超出标杆 worktree） | 对齐且超出；不搬 git worktree |
| 稳定 agentId | ✅ `subagent:<uuid>` + 代号兜底 | 对齐 |
| 默认后台 | ⛔ 默认 sync（sync 也建 background job 供 UI 看进度） | 判不改（父 agent 是模型，防滥用铁律优先，D8） |
| 完成通知（结构化） | ✅ 走 `task.lifecycle` turn-context 账本，双投递点恰好一次送达 | 对齐 |
| usage 回传 | ✅（B2：QueryLoop 跨轮累加 token/cost → `onUsage` 冒泡 → `SubAgentTaskResult.usage` 进 `<subagent-result>` envelope；web 同步随 envelope） | 对齐 |
| 完成后按 id 续跑 resume | ✅ 全链（构建/校验/回灌/持久化回写） | 对齐 |
| 运行中追加指令 relay / 中断 | ✅ relay 超标杆（标杆只能等完成后再发） | 对齐+超出 |
| 续跑存活期 | ❌ `SubAgentSessionStore` 纯内存，`clearExecution` 即清 | 真差距（D2，随 WS2） |
| 确定性编排（agent/parallel/pipeline） | ✅ 声明式 IR + 原生 TS 解释器（JS-in-vm 已被安全评审否决） | 对齐 |
| 对抗验证 / 判官团 / loop-until-dry | ✅ majority_vote + repeat（no_new_items） | 对齐 |
| 结构化输出 schema 验证+修复 | ✅ 有界 JSON Schema→zod→safeParse→修复≤2 次（B2：暴露面已开放 `dispatch_agent.output_schema`，复用同一闭环，web 投影仍剔除） | 对齐 |
| 防滥用（不该派/并发帽/重复熔断/嵌套禁） | ✅ preCheck + 信号量 4 + 总量 32 + 同签名 3 次硬停 + 发现黑板 | 对齐+超出 |
| 文件式自定义 agent | ✅ `storage/agents/<slug>.md` 热加载（B2：frontmatter `effort` 已加；项目级 `.velaros/agents` 🟡 后续） | 对齐 |

## 1'. 差距地图 B：扩权后全链路逐域

- **Loop 引擎**：双实现 vs 标杆单引擎相位——**最大形态债**。四类护栏各手写一份，`QueryLoop` 内多处
  「与 SoloStreamLoop 保持一致」TODO 自证分叉。判决=单引擎双面（`AgentLoop` + `LoopSurface` 配置）；
  **强依赖 S1 流消费重写**，压其后（B5）。
- **执行三件套**：`ToolExecutor` 单入口已对齐标杆（不动）；`ExecutionService` 活的一半（6 态状态机 / root
  task / plan+recommendedAction+executionAdvice 真实消费）保留，死的一半（delegated-task 执行图 /
  `validateDelegation` 链，零生产者）删除（B3，D6）。
- **角色与提示词**：`roleEngine.resolve()` 全仓单调用点且恒 locked，`TaskClassifier` 不存在，orchestrated /
  spawn_agent 已删；三重分类学（SubAgentTypeId→TeamWorkerType→AgentRoleId→RouteCategory）靠两个 switch
  中转。提示词组装本身已对齐（SegmentRegistry 单 assembler）。判决=角色层收缩为单 agent-type 轴（B4，D5）。
- **上下文治理**：能力形态已足够（多级压缩/语义摘要/MMU 回学/distill 折叠/注意力路由），标杆无更强对应物；
  唯一形态问题是编排层重复，归 Loop 合并解决。
- **工具库**：契约已对齐（ForgivingSchema 七原语 / 宽容铁律 / 快照保形 / per-host 投影）。无动作。
  （保形门原走本仓 `check:schemas`，该链已于 2026-07-24 B2 在本仓退役，现由 Platform 仓自持。）
- **hooks / 生命周期**：velaros-hooks 是外部命令面，非标杆运行时生命周期钩子；后者由宪章 §5（15 钩子拓扑）
  锁定，属 kernel 重生主线，不在本文重复立项。
- **可观测**：已对齐（#37，独立顶层 run span + turn/model/tool span + prompt 审计侧信道 + usage 四字段）。
- **技能与文件式 agent**：双文件系统（skills=行为知识 / agents=执行身份）刻意分离，保留（合并会重演
  「tiny 三概念挤一名」教训）。

---

## 2. 九裁决结论（F5 已拍板，全采纳）

| # | 裁决点 | 结论 | 理由 |
| --- | --- | --- | --- |
| D1 | 编排原语是否再扩（脚本化 / phase / 跨空间） | **维持现状 IR，不扩** | IR 六 operation 已覆盖对抗验证/判官团/loop-until-dry 全部组合模式且真机收官；JS 路径安全评审已否决；真机出现表达不了的控制流再议，不预设 |
| D2 | resume 存活期（现 execution 内存态） | **不做临时持久化，随 WS2 会话树落** | 子 agent transcript = 会话数据，pi 树形账本（parentId 分支）是它的正确家；现在加独立落盘 = WS2 前夜新造会话存储双头；过渡期内存已够 sync/async 主用例 |
| D3 | `dispatch_agent` 开 `output_schema` | **开** | 管线已真机验证（Workflow 强制用）；父拿保证合规对象显著降低「子回散文→父再解析」摩擦；防滥用无新面；web 投影保持剔除 |
| D4 | 嵌套硬禁是否放开一层 | **维持硬禁** | 父→Workflow→agents 已是受控一层（计同一 32 帽）；放开 agent→agent 得不到新表达力只得失控面，与标杆实质等价 |
| D5 | 角色层收缩（五角色路由→单 agent-type 轴） | **收缩** | `roleEngine.resolve` 全仓单调用点且恒 locked，TaskClassifier 不存在，三重分类学 = 三倍维护面零收益；AgentRoleId 降级为提示词段键；B4 表化先行、B5 收编分两步降险 |
| D6 | `ExecutionService` 死委派图删除 | **删** | 零生产者证据链完整；从未活过无行为资产；保留 = 持续误导「两个委派真相」；root task+plan 活面不动 |
| D7 | dispatch 面加 effort | **加** | 速度痛点实测根因（推理档）；管线已通只差字段；自定义 agent frontmatter 同步加 |
| D8 | 默认 sync 改默认后台 | **不改** | 标杆默认后台是人-在-环 CLI 主控产物；VelarOS 父 agent 是模型，sync 默认 + async 显式符合防滥用铁律 |
| D9 | usage 回传父 envelope | **加** | 标杆对齐 + 父侧成本感知是「调度智能」（不派/派便宜模型的依据）的地基 |

---

## 3. dispatch 债根治（S3/S5/S8/S9 —— B1 已落地）

**状态：B1 本批已完成（`kernel/dispatch/**` + `core/tool-contract/approval.ts`），check 三门绿 + 构造级探针
全绿；中断/危险命令确认行为逐字不变。**

- **S3 死授权桩 + 不可达失败机构 → 已删**。`authorizeSubAgentDispatch` 五参恒返 null（零消费：源码仅
  自身定义+单调用，无子类），连带 `dispatch()` 为它配的 try/catch/退款/会话置败/状态发射机构一并删；
  `refundDispatchSlot` 随之成孤儿一并删（其唯一调用点在被删的 try/catch 内）。活的中断抗体
  （`runWorker` 的 `EXECUTION_ABORTED` 分支）不动。未来若付费插件 agent 需派发资格判定，以 ApprovalPort
  策略挂点表达，不在派发器内长第二套授权面。
- **S5 监听器泄漏 → 已修（`AbortSignal.any`）**。`combineAbortSignals` 旧实现每次派发往**长命父信号**挂
  `{once}` 监听且从不摘除（净增泄漏）；改为原生 `AbortSignal.any([parent, worker])`（Node 20.3+/Electron
  已达，全仓首次引入）——原生弱引用链，复合信号被 GC 时监听自动摘除，不再经公共 `addEventListener` 往父
  信号挂持久监听。已中断源仍原样透传 reason（行为等价）。
- **S8 派发上下文三态转换链 → 已改单一 `DispatchPlan` 对象贯穿**。旧链 = `runWithOptionalWriteLease` 14
  位置参数 → `ExecuteWorkerRouteArgs`（四组 Pick 重装袋）→ `ExecuteWithRouteArgs`（摊平回），一份状态三个
  形状，违宪章 §12.7（两表示最多一个转换器）/ §12.8（对象按域分片）。改为 `runWorker` 构造一次
  **按域分片**的 `DispatchPlan`（`identity` / `type` / `prompt` / `control` + 顶层 `request`/`parentCtx`），
  `runWithOptionalWriteLease` 作**唯一转换器**解析出执行相位分片得 `ResolvedDispatchPlan`（附 `execution`
  分片 + 沙箱作用域后的 `parentCtx`），`executeWithRoute` 直接消费。`executeWorkerRoute` re-bag 层删除。
  顺带清一个真死字段（`dispatchMode` 在执行子树从不被读）。
- **S9 自动放行上移 ApprovalPort 策略层 → 已改**。旧 `buildAutonomousExecution` 在派发器内手写「默认全放行
  + 三 riskScope 升级父线程」，升级集是硬编码 `Set` 靠注释与三个产出方手工同步（必然漂移）。改为
  `core/tool-contract/approval.ts` 的策略端口 `createUnattendedSubAgentApprovalPort(delegate, hooks)`——
  升级 riskScope 常量（`UnattendedSubAgentEscalationRiskScopes`）**移到 approval.ts 与危险命令门同居单源**；
  非升级低风险自动放行（终止型 resolve = 批准、不抛错；非终止型返回 `{approved:true, autoApproved:true}`），
  升级风险冒泡 delegate（父）。派发器只把升级挂起/返回投影成 worker 线程状态卡（保留原确认卡 UI，只换触发
  源）。**破坏性命令硬门化语义一字不减**（宪章 §10）；F5 审查抓的洞——非升级分支的终止型审批语义**不静默
  蒸发**——已由探针显式锁住。

---

## 4. 采纳 / 不搬 / 已足够（汇总）

**采纳（按性价比）**：
1. effort 参数进 `dispatch_agent` + 自定义 agent frontmatter（薄，B2，**✅ 已落地**）。
2. `output_schema` 进 `dispatch_agent`（薄，B2，**✅ 已落地**；per-host 投影白名单保持剔除）。
3. usage 回传 `<subagent-result>` envelope（薄，B2，**✅ 已落地**）。
4. 死骨架三删：S3 桩（**已删**）、ExecutionService 委派图死半（B3）、角色路由死枝（B4，**已删**）。
5. DispatchPlan 单对象（S8，**已改**）+ 自动放行上移（S9，**已改**）+ 信号 dispose（S5，**已修**）。
6. 单引擎双面 loop 合并（B5，压 S1 后，最大重写）。
7. `SubAgentTypeDescriptor` 单表化（B4，消三重分类学，**✅ 已落地**）。
8. 项目级自定义 agent（`.velaros/agents`，随项目级 skills 批顺带）。

**不搬（标杆特有，前提不同）**：git worktree isolation（sandbox+验证写回更强）/ 默认后台（人-在-环前提
不同）/ budget 动态 scale（BYOK 硬帽制）/ JS 脚本编排（安全评审已否决）/ phase()·log() 叙事节点。

**已足够，勿再动**：resume+relay+interrupt 协同 / 防滥用四件套 / Workflow IR 六 operation / 结构化输出闭环 /
观测 span / SegmentRegistry / 执行模式 descriptor / 技能-agent 双文件系统 / task.lifecycle 完成通知 / per-host 投影。

---

## 5. 分批计划（每批独立落绿，标注 S1 依赖）

| 批 | 领地（簇） | 内容 | 状态 | S1 依赖 |
| --- | --- | --- | --- | --- |
| B0 文档先行 | `docs/**` | 本文入库 + 挂 readme 索引（口径：已完成面 vs 待办如实标注） | **✅ 完成（本文）** | 无 |
| B1 dispatch 债根治 | `kernel/dispatch/**` + `core/tool-contract/approval.ts` | S3 删桩删机构；S5 `AbortSignal.any`；S8 `DispatchPlan` 贯穿；S9 自动放行上移 ApprovalPort 策略 | **✅ 完成**（check 三门绿 + 构造级探针全绿；中断/危险命令确认逐字不变） | 无（不触 QueryLoop） |
| B2 薄层补齐 | dispatch + tool-library + custom-agents + `agent/` 共享摘要器 | effort 字段（schema+frontmatter+映射）；`output_schema` 开放 `dispatch_agent`；usage 进 envelope；web 投影白名单剔除保持；semanticSummarize builder 抽 `SemanticSummarizeBuilder` 供 Solo/Query 共用 | **✅ 完成**（typecheck node+web / lint / check:schemas / arch verify 全绿 + 36 构造级探针全绿；semanticSummarize 字节等价） | 无（QueryLoop 只透传既有 opts） |
| B3 死执行图清除 | `kernel/execution/**` | delegated-task / `validateDelegation` 链删除；`SoloExecutionService` 重复审计；root task+plan 不动 | 待办 | 无 |
| B4 类型表化 | `sub-agent/**` + `core/constants` | `SubAgentTypeDescriptor` 单表（摊平三重分类学）；RoleRouter 死枝删除（保留 `roleEngine.resolve` 调用形状） | **✅ 完成**（typecheck node+web / lint / arch verify 领地零新 error + 203 项单表≡三套映射逐字节探针 + B1 三探针复跑全绿；[agent-role-execution.md](./agent-role-execution.md) 已重写为现实） | 无 |
| B5 单引擎合并 | `agent/**`（QueryLoop/SoloLoop） | 抽 `LoopGuardrails` → 统一断连恢复语义 → `AgentLoop` + `LoopSurface` 终态；`roleEngine.resolve` 收编进类型表 | 待办 | **强依赖 S1** |
| B6 resume 存活期 | 随 WS2 | 子 agent transcript 变会话树分支（pi parentId 模型），thread_id 跨执行可续 | 待办 | 依赖 WS2 SessionStore |

并行纪律：B1/B2 同域（dispatch）串行；B3/B4 与 B1/B2 可并行（不同簇）；全部遵守 `workstreams.json` 簇所有权
门；每批合 main 前全量 friction（宪章 §14 合流铁律）。

---

## 6. 落地纪律与坑（顺手记）

- **`SubAgentDispatcher.ts` 内嵌 `\0` 字节**（约偏移 29321）曾致被 grep/ugrep 判 binary、`--ignore-files`
  包装下检索静默失败；侦察须 `command grep` / `rg -a`。（已可正常 grep，若复现须单独核查修复。）
- **core dist 重建**：`approval.ts` 是 `@velaros-ai/core/tool-contract` 门面导出，`@velaros-ai/agent` 从 dist 解析——
  改 approval.ts 后须 `bun run build`（core）再 typecheck agent，否则新导出不可见。
- S9 riskScope 单源在 approval.ts；三个产出方（`tool-library/workspace/Execute.tool.ts`、system-tools
  `Primitive.tool.ts` / `atomic/WorkspaceBoundary.ts`）仍发字面串，新增危险 riskScope 必须回 approval.ts 登记。
- **B2 落地记（2026-07-24）**：
  - **三薄层透传链**：`dispatch_agent.effort` → `SubAgentDispatchInput.effort` → 派发器 `applyEffortOverride`
    覆盖 `route.runtimeOverride.thinkingDepth`（缺省保留路由填的会话 effort，不改行为）；`output_schema`
    → `structuredOutputContract`（复用 QueryLoop 既有 compile→safeParse→repair≤2 闭环，未新造）；usage
    走 QueryLoop 跨轮累加 → `onUsage` 回调（镜像 `onStructuredOutput` 捕获路径）→ `SubAgentTaskResult.usage`
    → `<subagent-result>` envelope。web 投影白名单 `WebDispatchAgentInputNames` **不含** effort/output_schema
    （D3 剔除保持）；usage 随 envelope 字符串天然同步，external-agent 无需改。
  - **semanticSummarize 共享**：`withSessionRuntimeContext` + 整个 summarizer builder 从 SoloLoop/QueryLoop
    抽到 `agent/SemanticSummarizeBuilder.ts`（`createSemanticHistorySummarizer`），两 loop 唯一差异
    （QueryLoop 侧 `resolveConfiguredRuntime` 要补 `systemPromptAppend:''` 满足 ChatConfig 入参）由回调消化；
    SoloLoop 本地 `withSessionRuntimeContext` 已删。字节等价（sessionId runtimeContext 注入 + 原始
    modelRequestOptions 透传）已由构造级探针锁住。
  - **core dist 重建**：新增 `SubAgentUsage` / `SubAgentTaskResult.usage` / `SubAgentTaskRequest`… 等 core 类型后，
    `@velaros-ai/agent` 从 dist 解析 core，须先 `bun run --cwd ../VelarOS-Platform/packages/core build`
    再 typecheck agent。
  - effort **不进** resume identity/持久化（thin：非上下文形状定义项，resume 时按当次请求或 frontmatter 重解析）。
- **B4 落地记（2026-07-24）**：
  - **单表家在 core**（B4 当时形态，**已被后续宿主注入化取代**：描述符目录现由宿主提供，Desktop 那份是
    `apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts` 的 `DesktopSubAgentDescriptors`，
    `packages/core/src/constants/subAgent.ts` 已不存在——见
    [agent-role-execution.md](./agent-role-execution.md)）：`SubAgentTypeDescriptors` 当时落
    `@velaros-ai/core` 的 `src/constants/subAgent.ts`（镜像 `SpaceDescriptor` 先例：声明式单源 + 查询函数
    `getSubAgentTypeDescriptor`；`Record<SubAgentTypeId, …>` 键保证 12 类型编译期齐全）。工具面两张
    Record（`SubAgentToolCategoriesByType` / `SubAgentToolNamesByType`）连同 Agent 主干侧
    `SubAgentTypeToWorkerType` / `mapTeamWorkerRole` / `mapTeamWorkerRouteCategory` /
    `mapSubAgentWorkerPhase` / 只读默认 / 写租约 / 提示词面五张散表全部吸收进描述符后删除
    （全部零外部消费者，`team/index.ts` 的 legacy 再导出块一并摘除）。planner/intake 两 workerType
    的映射行（内置 12 类型均不可达）随 switch 死亡；`TeamWorkerType` 类型与团队模型矩阵不动。
  - **注册表瘦成唯一转换器**：`SubAgentTypeRegistry.ts` 只剩描述符 → 派发链视图
    `ResolvedSubAgentTypeConfig`（字段名 `subagentType` 保留派发链习惯）+ 自定义 agent base+覆盖
    叠加；`SubAgentTypeDefinition` / `resolveSubAgentTypeDefinition` 重复形状删除。派发器查表点：
    `workerPhase` 进 config，`WorkerStatusArgs.workerPhase` 冗余字段删除（从 `typeConfig` 派生）。
  - **RoleRouter 死枝删除**（D5 的 B4 切片）：`roleEngine.resolve` 调用形状保留；死枝证据链=
    唯一调用点 QueryLoop 恒传 `lockedRoleId`（派发器 `typeConfig.roleId`，值域内置五角色；
    `opts.delegation` 全仓零生产者，缺省兜 `'operator'`）+ roleMap 恒含五内置 + 无角色声明
    `workspacePolicy:'require'`（策略检查恒真）。据此删：初始角色分支 / 保守回退分支 /
    `resolveWorkflowForRole` 从未传入的 `preferredWorkflow` 参数 / `AgentRolePolicy.
    matchesWorkspacePolicy`（删枝后零调用者）；`AgentRoleRouter` 无状态单方法类改平函数
    `resolveLockedAgentRole`，不可达输入显式抛错不再静默回退。`workspacePolicy` 字段声明轴
    （零读者）与 resolve 收编留给 B5（见 agent-role-execution.md 裁决点清单）。
  - **验证**：构造级探针 203 项（12 类型 × 全字段 + workerPhase + 只读视图 + 自定义 agent 三形态
    叠加，单表 ≡ 旧三套映射逐字节，golden 快照取自改动前实现）+ RoleRouter 活路径/死路径/
    resolve 形状 30 项 + B1 dispatch 三探针复跑，全绿；typecheck node+web / lint / arch verify
    领地零新 error，`.arch-guard/baseline.json` 零改动。
  - **坑**：core 常量改动后必须 `bun run --cwd ../VelarOS-Platform/packages/core build` 重建 dist，
    `@velaros-ai/agent` 才看得到新导出（B2 已记，B4 再次踩实）。
