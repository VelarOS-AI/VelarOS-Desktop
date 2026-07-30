# 空间可组装：分派点查表化与空间判定单源（阶段②/③ 会师记录）

宪章依据：[kernel-contract.md](./kernel-contract.md) §2「空间可组装是核心验收」。机械门：
`noEnumDispatchRegression` 棘轮（`packages/arch-guard-velaros/src/checks/architecture/noEnumDispatchRegression.ts`，
按文件计数 `WorkspaceSpaceKind` 硬分派，基线只减不增）。

## 单源结构（改后现状，2026-07-24 会师批落地）

- **权威**：`apps/desktop/src/shared/capabilities/DesktopCapabilityScopeDescriptors.ts` —— `SpaceDescriptor`
  七字段（id / text 三件套 / iconName / binding / toolScope / memoryScope / turnContextSourceIds）+
  `DesktopCapabilityScopeRegistry`（get/list/resolve）+ `buildWorkspaceSpaceRecord`。三预制
  （system/project/browser）是唯一的空间差异面声明。空间是**产品词表**，故权威留在 Desktop 仓，
  host 无关的 `packages/**` 只消费 descriptor 派生出的能力位/语义名，不认识空间枚举。
- **renderer 视图层**：`apps/desktop/src/renderer/src/components/business/workspace/workspaceSpaceDescriptors.ts`
  从 core 注册表**派生**（不再平行手写文案表）：
  - `labelKey/hintKey/startTitleKey` = core `descriptor.text` 三件套（`MessageKey` 信任边界单点 cast）；
  - `WORKSPACE_SPACE_ORDER` = `spaceRegistry.list()` 顺序；
  - 能力位：`supportsWorkspaceFiles = binding==='root'`、`supportsGoalMode = binding!=='none'`
    （吸收会话工厂原「system 空间强制关 goalMode」的枚举分派）。
  - **判定出口（renderer 全域统一走它，不再散写枚举判等）**：
    `isSiteBoundSpace / isRootBoundSpace / isUnboundSpace / getWorkspaceSpaceBinding /
    resolveWorkspaceSpaceKind(unknown)`（宽容解析：注册空间即合法，取代三连判等守卫）。
- **同步收敛**：成员选中后的「声明空间 → 主进程运行态」三分支（system/browser/root sync）收敛为
  `chatSessionWorkspaceBridge.syncSelectedWorkspaceContextForSpace`（按 binding 分派），原三处同款
  if/else 已删。

新增空间接入现在只需：core 注册 descriptor + i18n 消息 + `WorkspaceSpaceIcon` 图标映射；renderer
视图表、顺序、能力位、切换器分支（binding switch）、任务页/归档页措辞（binding 键表）全部自动带出。
`workspaceSpaces.ts` 头注释的六步接入清单中第 4/5/6 步已大幅缩水（成员身份键与创建流程由 binding
语义驱动）。

## 空间判定单源化（ToolContext 双脑拆解，行为修正）

病灶（velar-browser-space-unbound-deadlock）：`apps/desktop/src/main/agent/context/ToolContext.ts` 的
`isBrowserModeActive = 声明===Browser ∧ 站点已绑定`。浏览器空间未绑站点的起始页被该合取判成
「非 browser 身份」→ browser 工具族对身份消费方隐身、且无法自举（绑站点本身需要 browser 工具）。

拆解原则：**空间身份 = 会话声明空间（查 descriptor.binding），运行态信号只回答可用性**。

- `ctx.isBrowserModeActive()`（身份，暴露层/角色解析/prompt 身份门消费）＝ 声明空间
  `binding==='site'`，不再合取运行态。
- 新增内部 `isBrowserSiteBound()`（可用性）＝ 身份 ∧ `workspaceRootService.isBrowserModeActive()`，
  传给 `ctx.browser.isActive`（BrowserTools/结果增强器/Proposals/Artifacts 消费）与
  `resolveMemoryScope` 的 `browserModeActive` 入参 —— 这些面行为与旧合取**逐字节一致**。
- `hasWorkspaceRoot()` 保持「root 绑定空间 ∧ 有活跃项目根」的可用性语义（身份半边改查 binding，
  真值表与旧合取逐字节一致）。

### 行为修正清单（只在「browser 空间未绑站点」场景有差异）

| 消费面 | 原 | 新 | 依据 |
| --- | --- | --- | --- |
| 暴露层（registry/capability/ExecutionPolicy/tool-space-resolver/TurnPayload/main ToolRegistry） | 已声明优先（前批修过），合取信号只作缺省回退 | 不变（探针 B 全矩阵断言暴露一致） | 声明即身份权威 |
| QueryLoop 子 agent 角色解析 `browserModeActive` | 起始页误传 false（按 system 味解析） | 传 true（browser 身份） | 对齐 WebConversationToolService 既有先例（`spaceBinding==='site'`） |
| Categories tool_map 依赖规则「browser 模式下 workspace 工具 blocked」状态位 | 起始页显示 satisfied（与实际分类隔离矛盾 = 双脑） | 显示 blocked（与隔离一致） | 消除自相矛盾的地图指引 |
| PromptState browser 上下文注入门 | 合取门 | 身份门；未绑站点时 `getContext()` 为 null，输出不变 | 注释本就写明「浏览器上下文只属于 Browser 身份」 |
| 记忆作用域 | `space` 恒传声明值，`browserModeActive` 仅缺省回退 | 探针 B 全矩阵 scope 相等 | 无行为变化 |

### 留守清单

- ~~旧 `agent-runtime` 的 `src/prompts/segments/workspace.ts`（switch ×3）~~：**已消解**。该包并入
  `@velaros-ai/agent`（VelarOS-Platform 单仓 `packages/agent/src/prompts/segments/`）时该文件一并退役，
  棘轮基线现零条枚举分派条目。
- 各处 `WorkspaceSpaceKind.X` **值用法**（创建默认值、`return WorkspaceSpaceKind.Browser`、
  `space: WorkspaceSpaceKind.Project` 传参）：棘轮不计（正是迁移终点形态），保留。
- `getScheduledTaskSpace` / `inferTaskSpace` 的「未识别空间回退 Project」兜底：解析容错语义，
  按原样保留（宽容解析后 null 走同一回退）。

## 验证与坑

- 构造级探针（scratchpad，两个全绿）：A=转换文件逐表达式新旧全输入比对（118 断言，含视图表
  与旧字面量表逐字段相等）；B=双脑拆解真值表 + 死锁场景（browser 未绑站点身份为 browser、
  browser 分类 allowed、project/system 维持隔离）+ 其余空间暴露矩阵新旧全等 + 记忆 scope 全矩阵全等。
- **坑：`node scripts/package-scripts/run.mjs check:architecture` 会自动 prune baseline 里的 stale
  条目并改写 `.arch-guard/baseline.json`**（本批撞见 28 条其它检查的陈旧条目被顺手删）。定向迁移批
  跑完检查后要把 baseline 复原成自己的定向 diff，避免把无关 prune 混进提交。
- **坑：行内容指纹的检查会被同文件改动波及**——改 TasksPagePresentation 时 `forbid-undefined-coalescing`
  的旧基线条目变 stale、同一处 `?? undefined` 变成新红，需顺手根治（已删除该处 `?? undefined`）。
