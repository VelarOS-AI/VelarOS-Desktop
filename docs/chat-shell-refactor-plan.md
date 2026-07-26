# 聊天页（Chat Shell）重构方案 v2 —— 空间一等公民 · 控制面收敛 · 参数减法

> 日期：2026-06-12（v2：细化 WorkspaceStage、历史控制按空间分级、顶栏/输入框拆分、权限与会话参数的后端减法）
> 关联：[tool-layer-simplification-plan.md](./tool-layer-simplification-plan.md)（工具层已按空间收敛 —— 本方案是同一思想贯通前端与控制层）
> 总目标：**做成成熟软件该有的样子** —— 默认即正确（zero-config 开箱）、一个概念一个入口、控制按作用时长分层、不对模型做不必要的限制。

---

## 0. 设计原则（取舍时回到这里）

1. **空间是唯一的顶层模式**：system / workspace / browser 三选一，前后端共用 `WorkspaceSpaceKind`。
2. **归属规则**：顶栏只放"会话与空间"的事；舞台内容的伴生控件进 Stage 工具条；逐轮的事在 Composer；管一个会话的事在会话设置；管应用的事在 Settings。任何控件只出现在一层。
3. **默认即正确**：每个开关先问"能不能没有"。能自动的自动（run profile），能派生的派生（纯聊天=system 空间），能默认开的默认开（搜索等低风险能力）。自动记忆有长期写入副作用，默认关闭，只在 Settings 显式开启后进入运行配置。
4. **不限制模型**：权限只拦"不可逆且高风险"的动作；可逆操作（有 checkpoint/git 兜底的一切）直接放行。
5. **推广而不是发明**：browser 空间的 Stage + 转场是范本；workbench 内核被复用而不是再造。
6. **模型层渐进**：`hooks/chat`（22k 行）只换挂载点不重写；重构集中在装配层、控制面、参数面。

---

## 1. 信息架构总图（目标态）

```
┌─ TopBar（全局，≤5 个轻量元素）──────────────────────────────────┐
│ [☰] [SpaceSwitcher 胶囊]      ……      [历史 ⟲] [用量 ◔] [⋯]    │
├──────────────────────────────────┬─────────────────────────────┤
│            S T A G E             │       C H A T   R A I L     │
│  ┌─ Stage 工具条（伴生控件）────┐  │  ┌─ 会话流 ───────────────┐ │
│  │ workspace: git状态·commit· │  │  │                        │ │
│  │            打开完整IDE      │  │  │                        │ │
│  │ browser:  导航·元素选取·    │  │  └────────────────────────┘ │
│  │            recipe          │  │  [FunctionBar  diff chips] │
│  └───────────────────────────┘  │  ┌─ 输入区（纯输入）────────┐ │
│  system   : 收起（聊天全宽）      │  │  文本 / 附件 / 语音      │ │
│  workspace: 文件树+文件区+diff   │  └────────────────────────┘ │
│  browser  : 浏览器舞台（现状）    │  [+] [技能]      [模型] [➤]  │
└──────────────────────────────────┴─────────────────────────────┘
Sidebar：会话列表（系统空间会话项内嵌分支树）
会话设置抽屉：插件/能力、实验（仅 Settings 开启后可见）
```

---

## 2. 空间与 Stage

### 2.1 SessionSpace 状态机（不变，v1 §2.3）

`space: system | project | browser` 单一来源；`switchSpace()` 封装三种切换；`pureChatMode` 删除，= `space==='system'` 派生。

### 2.2 WorkspaceStage：简化版 workbench（你提的方向，可行，这样切）

**定位**：Codex/Claude 风格的"会话伴侣视图"，不是 IDE。居中 Stage 布局与 browser 一致。

**包含（三件套，全部复用 workbench 现有内核）**：

1. **文件树**（窄列）：目录结构 + 变更徽标（M/A/D），数据源 `ws_list_files` + `git_status`（已有）；
2. **文件区**（主体）：CodeMirror 只读查看 + 轻量编辑（workbench 的 `workbenchCodeMirror*` 模型直接复用），保存走 `ws_edit` 同一管线（享受 checkpoint/审计）；
3. **变更视图**：本会话 diff 列表 + 逐文件 diff（数据源 `get_session_edit_log` / `ws_diff` 已有），支持单文件回滚（`SystemRollbackFileChange` 已有）。

**不包含**（留给独立 WorkbenchPage）：终端、多标签编辑、LSP 深度功能、插件面板。Stage 工具条放「打开完整 IDE」按钮作为逃生门。

**共用机制**：`features/workbench` 抽出 `WorkbenchEmbeddedKernel`（文件树/编辑器/diff 三组件 + 嵌入 contract：props 进、事件出、不感知 chat）。WorkbenchPage 与 WorkspaceStage 消费同一内核 —— 单一来源，双形态。

**模型联动**（伴侣视图的灵魂）：模型正在编辑的文件自动在文件区高亮/打开；会话流中的文件引用点击 → Stage 内打开而不是弹窗。

### 2.3 SystemStage 与 BrowserStage

- system：默认收起=聊天全宽；后期可展开系统仪表盘（卡片化：概览/进程端口/最近项目，数据源 `getOverview` 等现成）。
- browser：原样保留，仅换装配壳（`ChatBrowserWindowSurface` → `ChatBrowserStageSurface`）。

---

## 3. 历史控制：按空间分级（session 树的归宿）

你的直觉是对的：**分支树只对自由探索型对话有价值，对线性工作流是负担**。统一抽象为 `HistoryControl`，按空间声明能力：

| 空间      | 能力                                                                              | UI                                                 | 理由                                                                                                          |
| --------- | --------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| system    | **分支树 + 回退**（完整保留现有功能）                                             | Sidebar 会话项内展开树；顶栏 ⟲ 显示分支 pill       | 探索型对话需要多线尝试                                                                                        |
| workspace | **仅回退（rewind）**：回到第 N 轮 = 对话截断 + 工作区 checkpoint 恢复（原子操作） | 顶栏 ⟲ 下拉轮次列表，标注"将同时回滚 X 个文件变更" | 改码流程是线性的；后端 `CaptureWorkspaceCheckpoint`/`RestoreWorkspaceCheckpoint`（`system.ts:1461-1477`）现成 |
| browser   | **仅回退**：对话截断（页面状态不可逆，注明）                                      | 同上，无文件回滚标注                               | 操作流线性；recipe 已承担"可重放"职责                                                                         |

**减法**：`ChatBranchControlPanel`（378 行）+ `ChatSessionBranchTopBarControl` 从全局顶栏退出，分支域逻辑（建/切/删/命名）限定 system 空间；workspace/browser 的回退是一个轻量下拉，不再加载分支树组件。
**后端适配**：branch 类 IPC 增加空间守卫（仅 system 会话可调）；新增统一 `rewindSession(turnId, { restoreCheckpoint })` 动作（组合现有消息截断 + checkpoint restore，原子化、可遥测）。

---

## 4. 顶栏：轻量按钮原则

固定 5 元素，全部与界面风格一致的轻量件，**禁止业务组件直挂顶栏**（arch-guard 规则固化）：

| 位置 | 元素              | 形态                                                                                                                              |
| ---- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 左   | ☰ sidebar 折叠   | 图标按钮                                                                                                                          |
| 左   | **SpaceSwitcher** | 三段胶囊（⌂ 系统 / ▣ root 名 / ◎ 站点名）；点未激活段=切换（带转场），点激活段=该空间上下文菜单（root 列表/站点管理）；运行中锁定 |
| 右   | ⟲ 历史            | 图标按钮 → 按空间弹分支 pill / 回退下拉（§3）                                                                                     |
| 右   | ◔ 上下文用量      | 微型环形指示，点开详情浮层（现 `ChatContextUsageIndicator` 瘦身）                                                                 |
| 右   | ⋯ 溢出菜单        | debug 面板、会话设置抽屉入口、（dev 工具）                                                                                        |

git commit 控件、browser 顶栏控件、元素选取、recipe 按钮 → 全部迁入各自 **Stage 工具条**（browser 已有 header portal 机制，泛化为 `StageChrome` 插槽）。App.tsx 不再有任何按页面/形态的控件拼装。

---

## 5. Composer 拆分：输入与功能分离

现 `ChatComposer` 拆为三个独立组件（view model 复用，只重组渲染）：

```
[FunctionBar]      ← 输入框外、上方：差异化芯片行（默认隐藏）
[ChatInputCore]    ← 纯输入：文本、粘贴/拖放附件预览、语音、IME
[ActionRow]        ← 底条：+ 附件 · plan · goal · 技能 · （右）模型选择 · 发送/停止
```

- **FunctionBar**：只放差异化芯片（只显示偏离默认值的设置，点击直达会话设置抽屉对应分组；全默认时整行隐藏，输入区上方干干净净）。browser 空间追加元素选取芯片（空间伴生）。
- **ChatInputCore**：不再承载任何菜单/开关。
- **ActionRow**：`+` 只剩 快捷指令 / 附件 / 技能 三项（原 13 槽位中的其余全部按 §6/§7 处理）；plan / goal 快捷 toggle 放在底条左侧保持默认态可达；模型选择从隐藏处提到底条右侧（成熟软件惯例：模型是高频可见选择）。
- 「会话设置」入口收进顶栏 ⋯ 菜单（低频，不占输入动线）。

---

## 6. 权限简化：两级风险模型（后端控制层）

**现状问题**：审批模式选择（`SessionPermissionApprovalMode`）、工具类别审批、workspace 授权卡、危险命令确认、full access 对话框 —— 五套审批面叠加，用户需要理解"审批模式"这种内部概念。

**新模型 —— 只剩两级，无模式选择**：

| 级别                         | 范围                                                                                                                                                                                | 行为                       |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| **默认放行**（无卡片无确认） | 一切只读；工作区内写（checkpoint+git 兜底，可逆）；当前空间的对应能力（进入 browser 空间即默认开放浏览器操作 —— **切换空间本身就是授权**）；web 搜索；Settings 显式开启后的记忆读写 | 直接执行，事后可回退       |
| **执行前确认**（一张卡）     | `analyzeCommandExecution` 判定的危险命令；工作区外写路径；外发动作（push/发布/发送）；首次进入新 root/新站点（并入 SpaceSwitcher 切换流，不再单独弹授权卡）                         | 一次确认，本会话内同类记住 |

**删除**：`SessionPermissionApprovalMode` 及其选择 UI；工具类别审批（旧租约时代遗物，工具层常驻化后已无意义）；`ComposerAddMenuFullAccessDialog`。
**全局确认策略**：Settings 使用三选一「权限确认策略」：`standard-open`（标准开放，默认：低风险/可回退操作自动放行，高风险/外发/明确人工确认仍弹卡）、`never-ask`（完全放开：确认请求也自动批准）、`ask-every-time`（手动确认：所有确认请求都弹卡）。
**后端适配**：`ExecutionPolicyOrchestrator` 收敛为 `riskLevel: 'safe' | 'confirm'` 单判定函数；`prepareWorkspaceSwitch` 的授权决策合并进 `switchSpace`；确认卡复用现 `request_confirmation`/UserActionCard 通道；"本会话同类记住"持久在 session context（一个 `confirmedRiskScopes: string[]`）。

---

## 7. 会话参数瘦身：参数三分法（后端参数层）

现状 session 参数包（`packages/core/src/types/agent.ts:431-451` 一带）：`autoMemoryEnabled / permissionApprovalMode / workspaceSandboxEnabled / webSearchEnabled / orchestratorMode / runProfile / pureChatMode / browserControlMode / planMode / goalMode / promptFeatures / skills...` —— 这就是"模式里掺杂隐藏设置"的根源：每个参数都要 UI、IPC、持久化、提示词分支四条链路。

| 处置                              | 参数                                                                                                    | 去向                                                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **删除（自动/派生/默认开）**      | `pureChatMode`                                                                                          | = `space==='system'` 派生                                                                              |
|                                   | `runProfile`（会话级）                                                                                  | 恒为 auto（按模型窗口自动选，机制已有 `DefaultRunProfileSelectionId='auto'`）；Settings 留全局高级覆盖 |
|                                   | `permissionApprovalMode`                                                                                | 删除，§6 两级模型替代                                                                                  |
|                                   | `webSearchEnabled`                                                                                      | 删除 —— 默认放开，模型自行决定是否搜索（"不限制模型"）                                                 |
|                                   | `autoMemoryEnabled`（会话级）                                                                           | 会话级删除；全局 Settings 开关默认关闭，显式开启后由 main 端运行配置控制                               |
|                                   | `workspaceSandboxEnabled`                                                                               | 默认开（有 checkpoint 兜底就该开）；异常时 Settings 关                                                 |
|                                   | `browserControlMode`                                                                                    | 降为 browser Stage 工具条上的伴生控件状态，不进会话参数                                                |
| **保留：会话临时态（ActionRow）** | `planMode`、`goalMode`                                                                                  | 高频、用户主动、影响当轮编排                                                                           |
| **保留：会话设置（抽屉，低频）**  | `promptFeatures`（插件）、`orchestratorMode`（实验，Settings 开实验后可见）、模型选择（提到 ActionRow） | 一次设置管一个会话                                                                                     |

**后端适配清单**：

1. `CodingSession` / session context 字段按上表删减；被删参数的提示词分支、IPC 通道、持久化字段同步移除（兼容期：读到旧字段忽略并迁移）。
2. 提示词/能力选择统一以 `space` + 全局 config 为输入 —— 控制层入参从十几个布尔收敛为 `{ space, planMode, goalMode, promptFeatures }`。
3. 工具层联动：web/memory 类别默认随空间常驻策略放开（工具层 v3 已支持）；`switch_run_profile` 工具从常驻面移除（runProfile 自动化后模型无需自调）。
4. 遥测增加 `confirm_cards_per_session`（验证权限简化没有把确认变多）。

---

## 8. 实施模块（依赖序，做完统一验证）

| 模块 | 内容                                                                                                                                                                  | 关键交付                                         |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| M0   | SessionSpace 状态机（前后端单一字段 + switchSpace 合并授权）                                                                                                          | `useSessionSpace`；旧布尔只读兼容                |
| M1   | Stage/Rail 骨架 + SpaceSwitcher + 转场泛化                                                                                                                            | browser 基线截图不变；system=全宽聊天            |
| M2   | WorkbenchEmbeddedKernel 抽取 + WorkspaceStage 三件套                                                                                                                  | 嵌入 contract；文件树/文件区/变更视图可用        |
| M3   | 顶栏收敛 + StageChrome 插槽 + 伴生控件迁移                                                                                                                            | App.tsx 零业务拼装                               |
| M4   | Composer 三件套拆分 + 差异化芯片 + 会话设置抽屉                                                                                                                       | + 菜单 13→3；输入区零功能件                      |
| M5   | 历史控制分级（分支树限 system；rewind 原子动作）                                                                                                                      | `rewindSession` IPC；workspace 回退含 checkpoint |
| M6   | 权限两级化 + 会话参数瘦身（§6/§7 后端清单）                                                                                                                           | 参数包收敛；确认卡单通道                         |
| M7   | 旧链路删除：PureChatToggle、WorkspaceSessionControl 三件、TopBar 分支控件、permissionApprovalMode、webSearch/autoMemory 会话开关、full access dialog、composer 旧槽位 | 删除清单逐项勾销                                 |
| M8   | **统一验证**                                                                                                                                                          | 见下                                             |

**M8 统一验证**：

1. 静态：`bun run check`；断言测试 —— + 菜单槽位 ≤3、顶栏元素 ≤5、App.tsx 无 chat 业务 import、session 参数类型字段数防回潮。
2. 场景回归（真实会话）：
   | #   | 场景                                                      | 验证点                                            |
   | --- | --------------------------------------------------------- | ------------------------------------------------- |
   | 1   | 三空间循环切换（含运行中锁定）                            | 转场一致、会话流保留、切换即授权（无二次卡）      |
   | 2   | workspace：模型改码 → 文件区联动高亮 → 变更视图回滚单文件 | 三件套数据正确，回滚生效                          |
   | 3   | workspace：rewind 到第 N 轮                               | 对话与文件同步回退（checkpoint）                  |
   | 4   | system：分支树建/切/删                                    | 仅 system 可见；workspace/browser 仅回退下拉      |
   | 5   | 全默认会话发消息                                          | FunctionBar 隐藏、零芯片、零确认卡（只读+区内写） |
   | 6   | 危险命令 + 工作区外写                                     | 各一张确认卡，同类二次不再问                      |
   | 7   | browser 基线                                              | 与重构前一致（范本不退化）                        |
   | 8   | 插件/实验路径                                             | 仅抽屉可达；实验项随 Settings 总开关显隐          |
3. 数据观测一周：`confirm_cards_per_session` 不升、`turns_per_completed_task` 不升、`space_switches_per_session` 正常分布。

## 9. 数字目标

| 指标                 | 现状               | 目标                                      |
| -------------------- | ------------------ | ----------------------------------------- |
| 会话参数（用户可调） | 12+                | 4（space/model/plan/goal）+ 抽屉低频 2 组 |
| 审批概念             | 5 套面 + 模式选择  | 2 级风险 + 1 个全局三档确认策略           |
| Composer「+」槽位    | 13                 | 3                                         |
| 输入框承载功能件     | 菜单+芯片+开关混杂 | 0（功能全部外置 FunctionBar/抽屉）        |
| 顶栏元素             | 条件拼装 5+ 处     | 固定 5 个轻量件                           |
| 分支树作用域         | 全局               | 仅 system 空间                            |
| 空间切换入口         | 4 组件 + 1 开关    | 1（SpaceSwitcher，切换即授权）            |

## 10. 不动清单与风险

**不动**：`hooks/chat` 模型层（换挂载点不重写）；browser 空间内核；会话流渲染与消息协议；workbench 独立页（共享内核、互不感知）；Settings 信息架构。

**风险**：

1. workbench 内核抽取与其活跃开发冲突 → M2 先立嵌入 contract，workbench 侧只认 contract；
2. 权限放开的安全边界 → 危险判定沿用 `analyzeCommandExecution`；默认 `standard-open` 保持危险/外发确认，`never-ask` 作为显式完全放开策略，`ask-every-time` 作为手动确认策略；上线观测 `confirm_cards_per_session` 与误放行报告；
3. 参数删除的隐性读点 → 兼容期派生 + arch-guard 禁新增读点（与工具层同一打法）；
4. rewind 原子性 → checkpoint restore 失败时整体中止并保留对话（事务语义，单测覆盖）。

## 11. 当前落地状态（2026-06-12）

- **M0 基础字段已落地**：`ChatSendRequest`、`AgentConfig`、renderer `ChatSession` / `StoredChatSession` 已接入 `space: system | project | browser`；旧 `pureChatMode` 仅作为无 `space` 旧数据的迁移输入，显式 `space` 优先。
- **§12.6 项目会话绑定第一层已落地**：renderer `ChatSession` / core `StoredChatSession` 已新增 `projectRef`，新会话默认为 `null`；旧磁盘会话 restore 时优先读取 `projectRef`，没有时按 legacy `workspaceSourceRoot` 回填。`bindActiveSessionProject` 只允许空绑定或同项目重入，已有不同 `projectRef` 的会话不会被改绑；`openProjectSession` 会优先跳到同 kind 的最近项目会话，否则创建一个绑定该项目的新会话，并把该会话 workspace 快照写成对应 active root。
- **M6 参数 resolver 已落地**：`resolveChatSendRequestOptions` 将控制层入参收敛到 `space / goalMode / promptFeatures / auto runProfile`；旧 `permissionApprovalMode`、`webSearchEnabled=false`、`workspaceSandboxEnabled=false`、`autoMemoryEnabled=false`、会话级 `runProfile` 不再能关闭默认能力或覆盖 auto，也不再向执行配置透传。
- **M6 权限语义已切到两级风险模型**：`ToolContext` 不再读取 `SessionPermissionApprovalMode` 来决定确认行为；显式 `approvalRisk: 'low'` 自动放行，未分类/高风险/`requireManualApproval` 均走现有确认卡通道。Agent 的 root 增删与切换入口已退役；Desktop 产品层 `DesktopWorkspaceAuthorization` 只复用当前会话已绑定的 active/execution root，不提供切换能力。sandbox execution root 也被视为当前 mutation workspace；危险命令仍由 `analyzeCommandExecution` 以 `approvalRisk: 'high'` 进入确认，长驻但非危险命令按低风险确认。`SubAgentDispatcher` 只做一次可写子智能体 upfront 人工确认，之后子 Agent 常规 low-risk 操作自动放行，高风险操作继续冒泡给父线程。
- **M6.1 同类风险记住已形成显式 scope 契约**：`ToolConfirmationDecisionOptions` 新增 `riskScope` / `rememberRiskScope`，`ToolCodingSessionApi` 与 `CodingSessionTracker` 提供 `confirmedRiskScopes` 会话级读写；非 manual 的高风险确认在用户批准后按 scope 记住，后续同 scope 自动放行，`requireManualApproval` 不复用该记忆。危险系统命令、workspace 命令、系统安装建议与 workspace approval provider 已传入稳定 scope。
- **M6 确认卡遥测已落地**：`ToolContext` 只在真实展示确认卡时递增会话计数，低风险自动放行不计数；`CodingSessionTracker` 将该值并入 `ToolLayerTelemetryMetrics.confirmCardsPerSession`，对应方案里的 `confirm_cards_per_session` 观测指标。
- **M7 权限旧链路已删除第一批**：`SessionPermissionApprovalMode` / `DefaultSessionPermissionApprovalMode` 已从 core 公共类型、typed asserts、`ChatSendRequest`、`AgentConfig`、renderer `ChatSession` 与 disk session 解析输出中删除；旧磁盘字段只在 restore/serialize 边界被显式丢弃。Composer 加号菜单、active chips、full-access dialog、permission submenu、ChatInput execution control、AgentSurface/DevWorkbench 透传、renderer send payload 和 runtime setter 已清零。
- **M7 `webSearchEnabled` 旧链路已删除**：`webSearchEnabled` / `DefaultSessionWebSearchEnabled` 已从 core 公共类型、`resolveChatSendRequestOptions` 输出、`AgentConfig`、renderer `ChatSession`、Composer 草稿/队列/提交、AgentSurface 能力、renderer send payload 与 disk session 解析输出中删除；旧磁盘字段只在 restore/serialize 边界被显式丢弃。AgentRunner 不再用会话参数禁用 `web` 类别，web 工具是否启用回到工具面/模型意图。
- **M7 `autoMemoryEnabled` / `workspaceSandboxEnabled` / 会话级 `runProfile` 旧链路已删除**：三者已从 core `ChatSendRequest` / `StoredChatSession`、renderer `ChatSession` / `StoredChatSession`、Composer 能力、草稿、队列、提交、加号菜单、active chips、runtime setter、AgentSurface/DevWorkbench 透传和 debug pane 会话配置展示中删除；旧磁盘字段只在 restore/serialize 边界被显式丢弃。`autoMemory` 由全局 Settings 控制且默认关闭，运行时从 main 端配置解析；`runProfile` 由后端 `auto` 策略决定。
- **发送路径已切到新底座**：renderer 发起执行时只携带 `space`、`goalMode`、`promptFeatures` 等保留参数；权限、web search、auto-memory、workspace sandbox 和 run profile 不再作为会话参数进入 UI、IPC 或发送 payload。
- **M5 历史控制能力矩阵、rewind 文件策略与分支守卫已落地**：`resolveHistoryControlCapabilities` 以 `space` 为唯一输入收敛历史入口能力；system 保留分支树 + timeline，project 只显示 checkpoint timeline，browser 只做对话历史 timeline。`resolveHistoryCheckpointTravelOptions` 进一步把文件恢复语义下沉到底层 travel 动作：project 强制 `restoreFiles=true`（对话时间旅行 + 工作区 checkpoint 恢复），browser 强制 `false`，system 保留显式请求。消息级 rewind 现在会从 `rewindSessionBeforeMessage` 解析目标消息边界前的 workspace checkpoint，并由 `resolveHistoryMessageRewindFileEffects` 按空间执行：project 优先 checkpoint restore、browser 仅对话、system 保留 file-change rollback。`canMutateSessionBranches` 把 create/switch/rename/delete branch 和消息 footer 的“从此回复创建分支”入口限定到 system 空间；`ChatBranchControlPanel` 暂复用现有 lazy 面板，但非 system 不再渲染 `StructureTreeView`，browser 不显示文件恢复控制，顶栏标题也不再把 active branch name 泄露到 workspace/browser。
- **M2 WorkspaceStage 具体组件层已落地**：`WorkbenchEmbeddedKernel` 已从 standalone workbench presentation 中抽出，并改为消费独立 `WorkbenchEmbeddedKernelModel` contract；standalone IDE 通过 `buildStandaloneWorkbenchEmbeddedKernelModel` adapter 接入，kernel 本身不再导入 `StandaloneWorkbenchPageModel`，也不携带 terminal、right tool、WorkbenchChatPanel 等独立 IDE 外壳依赖。`ChatWorkspaceStageChrome` 现在按 workspace root lazy-load `ChatWorkspaceWorkbenchStage`，解析/保存 workbench project 后以 embedded 模式打开同一内核；Stage 左侧有文件树/会话变更视图 mode rail，主体复用 `EditorPanel` + CodeMirror，并隐藏 workbench 内置顶栏。Stage 工具条保留「打开完整 IDE」逃生门，按当前 active project root 复用/创建 workbench project 并调用现有 `app.openWorkbenchWindow`。会话流的文件变更卡片已通过 `ChatWorkspaceStageFileActions` render-prop 接到 embedded workbench：点击单文件走 `handleWorkbenchChatFileChangeOpen` 在 Stage 内打开，Review 按钮走 `handleWorkbenchChatFileChangesReview` 打开对应预览/文件；普通 markdown 工作区文件引用现在也会从 `useChatMessageActionViewModel` 解析路径后优先调用 Stage 的 `onOpenWorkspacePath`，无 Stage 接管时才回退到 Light Editor。模型正在编辑/刚完成编辑的文件现在由 `resolveChatWorkspaceStageActivePath` 从 running tool args 与 completed tool result 中解析，并通过 `activeWorkspacePath` 自动选中 embedded workbench 文件。embedded changes 面板已从 standalone 的 git commit adapter 切到 `kind: 'session'` 专用模型，`resolveChatWorkspaceStageSessionChanges` 从 transcript 可见的 `get_session_edit_log` 结果与 completed workspace apply/edit tool result 中生成会话文件列表；standalone workbench 继续使用 `kind: 'commit'` git 面板。
- **M1/M3 顶栏拼装边界已前移，StageChrome 第一层已落地**：App shell 不再直接懒加载 `WorkspaceGitCommitControl` / `WorkspaceSessionControl` / `ChatSessionBranchTopBarControl`，也不再直接拼 `IconButton`/`BugIcon` 调试按钮；顶栏会话控件集中到 `ChatTopBarControls`，App 仅传会话、运行锁、debug open 状态和回调。`ChatTopBarControls` 现在承载 SpaceSwitcher、system history 控制、`ChatContextUsageIndicator` 微型用量入口和 `DotsThree` overflow；overflow 已承接全局 Settings 权限页入口与 debug 面板开关，低频会话设置按本轮决策由默认策略 + Settings 承接，不另建 session sheet。`WorkspaceGitCommitControl` 已移入 `ChatWorkspaceStageChrome`，非 browser layout 下作为 workspace Stage 工具条渲染。browser 元素选取/保存 recipe 按钮已从 composer `bottomSlot` 迁入 `BrowserWorkspaceStage.toolbarSlot`；浏览器导航/地址栏、site 切换、artifacts、截图、退出控件也已从 topbar portal 迁入同一 stage toolbar。`BROWSER_TOPBAR_CONTROLS_ID` 与 `useBrowserTopBarControlsHost` 已删除，browser 控制不再依赖顶栏 DOM 宿主。
- **M1 SpaceSwitcher 已落地到 root/site 管理层，并补齐项目会话导航**：`ChatSpaceSwitcher` 替代顶栏旧 `WorkspaceSessionControl`，以 `resolveChatSpaceSwitcherItems` 派生 system/project/browser 三段胶囊状态，并复用现有 `setSystemWorkspaceActive` / `enterBrowserSite` 处理 system/browser。SpaceSwitcher 自带 in-widget contextual menu：`resolveChatSpaceSwitcherMenuActions` 展开 system、全部 project roots、全部 browser sites 和 add-project action；project root 动作现在按 `navigationKind` 分流为空会话绑定、同项目重入或跨项目会话打开，不再在当前会话里直接切 root。添加项目只选择目录，再交给 `openProjectSession` 建/选对应项目会话。
- **M4 Composer 三件套壳边界已落地**：`ChatInput` 渲染路径已拆出 `ChatInputFunctionBar`、`ChatInputCore`、`ChatInputActionRow` 三个挂载点，并继续复用原 draft/附件/语音/发送 view model。FunctionBar 已收口为纯差异化芯片行，默认无芯片时自然隐藏；plan / goal 快捷 toggle 已移入 ActionRow 左侧工具区，避免“默认隐藏”导致唯一入口不可达。模型选择已从左侧动作区移入 ActionRow 右侧，与发送/停止和上下文用量同属底条右侧控制。
- **M7 `pureChatMode` / `browserControlMode` Composer/发送旧链路已删除**：`ComposerPureChatToggle` 已删除，`ChatInput` / `ChatComposerCapabilities` / AgentSurface / DevWorkbench 不再暴露 pure-chat 能力或 setter；Composer draft、queued draft、submission、renderer send payload 与 core `ChatSendRequest` 不再携带 `pureChatMode`，system 行为回到 session `space` 派生。`browserControlMode` 也已从 Composer features、FunctionBar chip、draft/queue/submission 和 renderer send request 中移除，浏览器元素选择作为空间伴生态保留；后端 `resolveChatSendRequestOptions` 仅在兼容层读取旧调用方的未知字段；`ChatSession.pureChatMode` 暂保留为旧磁盘数据迁移与派生兼容字段。
- **验证状态**：M0/M6 已通过此前的 `typecheck:node`、`typecheck:web`、全量 `scripts:run test`、`check:architecture`；本轮 M6 风险/参数路径已复验 `AgentContextHelper`、`SubAgentDispatcher`、`resolveChatSendRequest` 聚焦测试。M7 权限/UI、webSearch 删除以及 autoMemory/workspaceSandbox/runProfile 会话参数删除已通过权限/session/Composer/AgentSurface/ChatRunPlan/ExecutionCoordinator 相关聚焦测试，并通过 `typecheck:node` / `typecheck:web` / touched-file ESLint。新增历史能力矩阵与顶栏抽取已通过 `ChatBranchControl.pure`、`ChatTitlePresentation`、`AppRenderCostBoundary`、`chatStartupImportBoundary` 聚焦测试；M8 静态防回潮第一批已覆盖 `+` 菜单主槽位 ≤3、App shell 不直拼 chat debug 控制、Chat topbar 仅保留 SpaceSwitcher/history/overflow 且不承载 git/browser 控件、`ChatSendRequest` 不携带 `pureChatMode`。M5 checkpoint travel 策略已通过 `ChatBranchControl.pure`、`chatSessionRewind`、`chatExecutionRewindEffects` 聚焦测试；SpaceSwitcher root/site 管理层已通过 `ChatSpaceSwitcher.pure` 聚焦测试、touched-file ESLint 和 `typecheck:web`，此前第一层还通过 `ChatTitlePresentation`、`chatStartupImportBoundary`。Composer 三件套/pureChat 删除切片已通过 `ChatComposerStructure`、`composerPureChatToggle`、`chatPageComposerControl`、`composerSessionParameterSlimming`、AgentSurface、`ExecutionCoordinatorPureChat`、`ChatRunPlan`、`resolveChatSendRequest` 相关聚焦测试、touched-file ESLint、`typecheck:node`、`typecheck:web`。M4 FunctionBar 默认隐藏语义已通过新的 `ChatComposerStructure` 契约测试、`composerSessionParameterSlimming`、`composerPureChatToggle`、touched-file ESLint、`typecheck:web` 和 touched-file `git diff --check`。当前 M2/M3 增量已通过 `ChatTitlePresentation`、`AppRenderCostBoundary`、`chatStartupImportBoundary`、`workbenchEmbeddedKernel`、`chatWorkspaceStageActivePath`、`chatWorkspaceStageSessionChanges`、`workbenchProjectResolution` 聚焦测试、touched-file ESLint、`typecheck:node`、`typecheck:web` 和 touched-file `git diff --check`；§12.6 项目绑定与只读 `workspace_roots` 已通过 `ChatSpaceSwitcher.pure`、`chatSessionKind`、`ToolInputBounds`、`ToolResultEffects` 聚焦测试；`check:architecture` 仍为 0 error / 0 failing check，剩余为既有 warning/info。

---

## 12. 验收复核（2026-06-12）

实测状态：`bun test src/test` **2239/2239 全绿**（上一轮 3 个 optionalWhen 失败已修复），typecheck 干净；本轮增量未做 browser 截图比对。

### 12.1 复核结论

上一版独立核查里的“整体 70%、M5 完全未做、M6 只删未建”结论与当前代码不一致。按现有实现重新核对后，M0/M1/M2/M3/M4/M5/M6/M7 的主体链路已经落地，本轮又补齐 M6.1 risk scope、顶栏用量/overflow 入口、`browserControlMode` Composer 残留和 browser surface 命名债；当前应按 **约 90%-95%** 计。剩余主要是 M8 真实场景回归与提交拆分，不包含 browser 截图比对。

### 12.2 已确认落地

| 模块              | 核查证据                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0 space 字段     | `ChatSendRequest.space`、`AgentConfig.space`、renderer session/storage 均接入；`pureChatMode` 只保留旧数据迁移/兼容读取，不再作为 Composer/发送控制字段。                                                                                                                                                                                                                                                         |
| M1 SpaceSwitcher  | `ChatSpaceSwitcher` + `chatSpaceSwitcherModel` 已替代旧 workspace session 顶栏控件，system/project/browser 三段式切换复用 root/site 管理 API。                                                                                                                                                                                                                                                                    |
| M2 WorkspaceStage | `WorkbenchEmbeddedKernel` 抽出并被 standalone IDE 与 Stage 共享；Stage 文件树、CodeMirror 文件区、session changes、git commit 工具条与“打开完整 IDE”逃生门已落地；会话流文件引用/变更卡片可打开 Stage 文件。                                                                                                                                                                                                      |
| M3 壳层收敛       | App shell 不再直接拼 git/browser/debug/chat 业务控件，统一挂 `ChatTopBarControls`；git commit 与 browser 伴生控件已迁入各自 Stage 工具条。                                                                                                                                                                                                                                                                        |
| M4 Composer 拆分  | `ChatInputFunctionBar` / `ChatInputCore` / `ChatInputActionRow` 实挂；`+` 主槽位收敛为 quick prompts / attachments / skills；plan/goal 在 ActionRow 显式可达。                                                                                                                                                                                                                                                    |
| M5 历史控制分级   | `resolveHistoryControlCapabilities` 按 `space` 解析能力；system 保留分支树，project/browser 只走 checkpoint/timeline；`canMutateSessionBranches` 禁止 workspace/browser 分支增删改；消息级 `rewindToMessage` 通过 `rewindSessionBeforeMessage` 截断对话，并在 project 空间优先 restore workspace checkpoint。                                                                                                     |
| M6 权限两级化     | `ToolContext` 不再读取旧 `SessionPermissionApprovalMode`；显式 `approvalRisk: 'low'` 自动放行，未分类/high/manual 走确认卡；root 管理由 Desktop UI/session binding 持有，Agent 不再拥有 roots 管理或切换工具；Desktop 产品授权器只允许当前 active/execution root；危险命令由 `analyzeCommandExecution` 标 high-risk 后进入确认；`riskScope` / `confirmedRiskScopes` 已提供本会话同类记住，manual 确认不复用记忆。 |
| M6 参数瘦身       | renderer 发送路径不再携带 permission/webSearch/autoMemory/workspaceSandbox/runProfile；`resolveChatSendRequestOptions` 忽略旧字段并派生 `space`、默认 auto runProfile。autoMemory 默认关闭并由 Settings 显式开启后进入后端运行配置；`AgentConfig` 中仍存在的同名字段是 resolver 后端运行配置，不是用户可调会话参数。                                                                                              |
| M6 遥测           | `recordConfirmationCard` 只在真实确认卡展示时计数，进入 `ToolLayerTelemetryMetrics.confirmCardsPerSession`。                                                                                                                                                                                                                                                                                                      |
| M7 旧链路删除     | `SessionPermissionApprovalMode`、full access dialog、Composer permission slot、webSearch 会话开关、autoMemory/workspaceSandbox/runProfile Composer/session 控制、PureChatToggle 已清理并有防回潮测试。                                                                                                                                                                                                            |

### 12.3 本轮收尾状态 / 仍需明确偏差

1. **同类风险记住已补齐**：确认 API 使用显式 `riskScope` / `rememberRiskScope`，会话用 `confirmedRiskScopes` 存储；危险命令与 workspace approval provider 已接入稳定 scope，并有测试覆盖“同 scope 二次自动放行”和“manual 不被记忆绕过”。
2. **顶栏入口已收口到目标 5 件套**：`ChatTopBarControls` 承载 SpaceSwitcher、history、上下文用量微型入口和 `DotsThree` overflow；overflow 已承接 Settings 权限页入口与 debug 开关。历史入口视觉仍复用旧 branch control 的内部实现，这是 UI polish，不再阻塞控制面收敛。
3. **项目绑定第一层已补齐**：`projectRef` 已进入会话持久化与 legacy root 回填；SpaceSwitcher 的 project root 菜单变为绑定/会话导航，不再直接切当前会话 root；模型侧 roots 管理工具已删除。
4. **会话设置抽屉决策已明确**：低频项当前不另建 session sheet，按“默认自动 + 全局 Settings 逃生门”处理；顶栏 overflow 指向 Settings 权限页，后续如需 session sheet 应作为新产品需求，而不是本轮未完成项。
5. **`browserControlMode` Composer 残留已清理**：Composer features、FunctionBar chip、draft/queue/submission 和 renderer send request 不再携带该字段；browser 元素选择继续作为空间伴生态随当轮提交。
6. **命名债已清理**：`ChatBrowserWindowSurface` 已改名为 `ChatBrowserStageSurface`，并同步 ChatPage、DevWorkbench、feature export、结构测试与 renderer 架构文档。
7. **工程风险仍在**：工作树仍很大，且混入 collaboration coordinator、Goals、memoryGraph、browser activity coordinator 等范围外工作；提交/拆分应单独处理，避免继续扩大脏树。

### 12.4 下一步（按序）

1. 先整理提交边界：把 chat shell refactor 与范围外改动拆清楚，再按 M 模块提交。
2. 跑 M8 场景回归；本轮验收不做 browser 截图比对。
3. 继续观察 `confirm_cards_per_session`，确认 M6.1 同类风险记住没有增加确认卡数量。

---

## 12. 空间上下文策略（2026-06-12 增补）：环境隔离 + 历史定向压缩，不做硬独立

**结论：三个空间不需要独立上下文（独立会话/历史），需要的是"环境严格隔离 + 历史定向压缩 + 切换场景分流"。**
硬独立会杀死最有价值的工作流（聊需求 → 切工作区实现 → 切浏览器查文档 → 带着结论回来）；完全共享则让旧空间的大块工具结果污染新空间。按三层处理：

### 12.1 环境层 —— 严格隔离（验证即可，机制已有）

提示词环境段、工具常驻面、Stage/伴生控件全部是**当前 space 的纯函数**，切换瞬间整体重建、零残留（工具层 v3 的按空间常驻集已支持）。验收：切换后首轮请求中不含上一空间的环境段与工具 schema。

### 12.2 历史层 —— 切换触发定向压缩（核心新增，积木全现成）

`switchSpace` 增加钩子：对**离开空间**的历史做一次 space-scoped compaction ——

- 筛选谓词：按工具类别归属空间（browser_* 结果属 browser，ws_*/文件读写属 workspace，系统原语属 system）；
- 处理：大体积 tool results（页面快照、文件全文、命令输出）压成结构化摘要，原文落 `ContextEvidenceLedger`，模型可经 `recall_context` 回取（机制现成）；
- 实现：复用 `enforceConversationScopedToolResultBudget`（microCompaction.ts:133）加空间谓词 + switchSpace 触发器；
- 用户消息与模型结论**永不压缩** —— 跨空间连续性的载体是结论，不是原始工具输出。

### 12.3 语义层 —— 切换简报

切换后注入一条轻量「空间切换简报」（来源空间、停留轮数、关键结论 3~5 条），给模型干净的锚点，避免翻找已压缩历史。简报对用户可见（会话流中的小卡片），同时充当用户的心理分界线。

### 12.4 切换场景分流（"怎么处理切换"的核心）

| 场景                                            | 策略                                                                                                                                                                                                                                                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 同会话空间升级/往返（system↔workspace↔browser） | 默认行为：保历史 + §12.2 定向压缩                                                                                                                                                                                                                                              |
| **project root 之间切换**                       | **会话内多 root 切换（模型 A，2026-06-12 定向修正，见 §12.6）**：一个会话挂多个 root，用户手动切 activeRoot；切换时环境（工具面/Stage/提示词）按当前 root 重建 + 对离开 root 的大工具结果做 §12.2 定向压缩 + 注入 §12.3 切换简报。对话主线连续，工作环境与工具结果上下文独立。 |
| 改码途中要查文档/操作网页                       | **不切换，派子代理**（browser 子代理已有，R7）。立为使用规则：切空间 = 换工作场所；借用能力 = dispatch_agent                                                                                                                                                                   |

### 12.5 归属与后端清单

- 会话记录 `spaceHistory: WorkspaceSpaceKind[]`（只追加），`space` 为当前态；sidebar 会话项显示当前空间小图标；新会话默认 system。
- 后端：① switchSpace 钩子（压缩 pass + 简报注入 + 环境重建，单事务）；② 遥测 `space_switch_compaction_saved_chars`、`cross_space_return_rate`。
- **不做**：per-space 独立消息流、双 Stage 并行（复杂度爆炸；跨空间并行需求由子代理覆盖）。

### 12.6 项目工作区模型：会话内多 root 切换（模型 A）— 2026-06-12 定向修正

> ⚠️ **本节曾写成"一个项目一个上下文（会话绑定单一项目，换项目=换会话）"，方向错误，已废止。** 该设计与产品方向（一个会话可在多个工作区间切换、上下文独立）直接冲突，并曾部分落地到代码。本节记录正确模型与从半执行状态的回退路径。

> 以下“模型 A”是 2026-06-12 的历史讨论，已被当前不变量取代：成员会话绑定一个产品能力作用域，Agent 不得管理或切换 workspace root；跨项目通过用户打开的 Project 会话或绑定目标项目的子 Agent 完成。

**历史模型（A，已废止）**：一个会话可挂多个 workspace root，用户手动切 activeRoot。切换时**工作环境与工具结果上下文独立**（工具面/Stage/提示词按当前 root 重建；离开 root 的大工具结果按 §12.2 定向压缩），但**对话主线连续**（用户意图与模型结论永不压缩）。即"一个助手跟着你在多个项目间走动"，而非"每个项目各开一个会话"。

废止理由：硬绑定单一项目会砍掉"会话跨工作区"这一核心价值；而"上下文独立"的真实痛点是避免项目 A 的代码上下文污染 B（由 §12.2 解决），不是清空对话记忆。

**当前代码半执行状态甄别（2026-06-12 核实）** —— 错误方向已部分落地，需按下表回退：

| 已落地的改动                                                                                                                                              | 处置       | 说明                                                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------- |
| `workspace_roots` 工具改只读 `action=list`，移除 add/remove/switch                                                                                        | **保留**   | 模型 A 下模型本就不该自己换项目（污染源）；只读 + 用户手动切，正合模型 A                                                  |
| SpaceSwitcher 跨项目 → `openProjectSession` 跳转/新建会话（`navigationKind`/`targetSessionId`，App.tsx / chatSpaceSwitcherModel / useChatSessionActions） | **撤销**   | 这是挡住"会话内切换"的主障碍；改回"会话内切 activeRoot（带环境重建 + 定向压缩 + 简报）"                                   |
| `projectRef` 进 session 类型 + 回填                                                                                                                       | **改语义** | 从"不可变单一绑定"改为"当前 active project（可变，跟随 activeRoot）"；多 root 列表仍由 `WorkspaceSessionState.roots` 持有 |
| 后端 `setActiveWorkspaceRoot`（17→6 处，核心健在）、`prepareWorkspaceSwitch`、`restoreProjectWorkspaceToolMode`                                           | **保留**   | 模型 A 需要的会话内切换基础设施，**不退役**（上一版"后端大幅简化"建议一并作废）                                           |

**回到模型 A 的后端 backlog**：

1. **撤销 SpaceSwitcher 跨项目跳转** → 改回调 `setActiveWorkspaceRoot`（会话内切，前端为主，后端入口已在）。
2. **环境重建钩子（§12.1）**：`SystemTools.ts` setActiveWorkspaceRoot 钩子已存在（现挂工具模式恢复），补齐提示词/Stage 的 root 重建。大部分随 activeRoot 已生效，验证为主。
3. **定向压缩（§12.2）—— 唯一缺前提**：工具结果消息当前**不记录 root 归属**（microCompaction 无 root 字段）。需先在工具结果上锚定执行时的 root，再让 `enforceConversationScopedToolResultBudget` 加 root 谓词、由切换钩子触发。这是模型 A 最核心的后端新工作。
4. **切换简报（§12.3）**：切 root 时注入"来自项目 X · N 条结论"卡片。
5. **sidebar 项目分组（§12.6 旧设计唯一可复用块）**：会话列表按 project 归类**展示**（不绑定会话），纯 UI。

**迁移**：存量会话按"最后活跃 root"回填 `projectRef`；曾跨多 root 的旧会话标记 legacy（只读不再切换）。
