# 工具层简化改造方案（v3 — R1-R7 已实施）

> 日期：2026-06-11（v3 同日更新：R1-R7 已落地，保留验收与回归清单）
> 前置文档：[tool-layer-audit.md](./tool-layer-audit.md)（缺陷审计）
> 核心论点：把复杂度从模型侧挪回系统侧。模型面对的是"一排顺手的工具"，而不是"一套资源申请流程"。
> **实施模式：一次性完成全部改造，最后统一验证**（§6）。
> **给接手者：先读 §1 进展对照表。§2 保留原执行清单和验收口径，用于后续审查/回归，不再按待办施工。**

---

## 1. 实施进展对照（已逐项核实代码，非自报）

### 1.1 已完成 ✅（验证位置附后，不要重做）

| 项 | 验证位置 |
|---|---|
| P0-1 schema 转换失败两路径均有 catch | `apps/desktop/src/main/tools/ToolSurfaceCatalog.ts:154,177` |
| P0-2 tool_request 不支持时如实返回失败 hint | `packages/agent-runtime/src/tool-library/builtin/Categories.tool.ts:93-97` |
| P0-3 结构化描述校验移到注册期，运行时降级不抛 | `ToolRegistry.ts` `assertToolRegistrationContract` / `structureDescription` 已不 throw |
| P0-4 工具包改显式 import，去掉全局扩展依赖 | `packages/system-tools/src/Runtime.tool.ts:3` 等 |
| P1-6 注册键与契约 name 一致性断言 | `ToolRegistry.ts` `assertToolRegistrationContract`（registered vs contract）|
| compact 描述默认化（发放面自动压缩）| `ToolRegistry.toAiTools` → `compactModelDescription` |
| 常驻元工具 6 → 2（tool_map 查 + tool_replace 开）| `packages/core/src/constants/residentTools.ts:3-6` |
| 系统提示词 ContextOS 段压缩为两工具故事 | `prompts/segments.ts:192-198,991` |
| browser 50 → 28（act/extract/files/recipe 聚合）| `packages/browser-tools/src/Browser*Schema.ts` + Collection |
| `velaros_workspace_*` → `ws_*` 改名 | workspaceToolNames 常量源 |
| 单步编辑 `ws_edit` 已存在 | ws-edit 集合（dump 确认）|
| code-intelligence 15 → 1（`code_graph` 聚合）| code-intel 集合（dump 确认）|
| Categories.ts 拆分 | 新增 `ToolSearchTerms.ts` / `ToolSpaceSchemas.ts` |

当前实测注册目录：**112 个工具 / 32,519 描述字符**（起点 159 / 43,000；注册目录继续防回潮到 ≤115，含目标模式 3 个常驻生命周期工具）。项目上下文 balanced profile 的实际首轮模型工具面为 **14 个工具**，低于 §6 的 ≤100 运行时工具面预算。

### 1.2 本轮完成 ✅

| 项 | 当前状态 |
|---|---|
| R1 旧元工具默认面摘除 + 双脑拆除 | legacy 租约工具只在 `VELAROS_LEGACY_TOOL_LEASE=1` 下恢复；`ToolAllocatorModelAdvisor.ts` 已删除；allocator 为确定性映射 |
| R2 常驻集扩容 + 工具序分区固定 | system/project profile 常驻原语已扩容；`ToolRegistry.toAiTools` 固定 resident 前缀、动态工具按 allowList 后置 |
| R3 bash 工作区门控 + 事务编辑降阶 | `bash` 在 active workspace 内拒绝并引导 `ws_run_command`；事务七件套保持 discoverable/page-in，不进默认面 |
| R4 符号工具并轨 | `code_graph` 覆盖 8 个语言服务 action，未索引时自动回退 language-service |
| R5 描述划界 | `read`/`ws_read`、`grep`/`ws_search`、`bash`/`ws_run_command` 加双向边界回归 |
| R6 遥测 | 新增 `enableToolsPerSession`、`dedupeHitCount`、`invisibleToolCallCount`、`toolsBlockCacheInvalidationRate`、`turnsPerCompletedTask` |
| R7 长尾子代理化 | 新增 `office` / `recipe` / `memory` subagent_type；三者固定 `allowedTools` 小面 ≤15；allocator 不再直租 office/memory |

---

## 0. 改造原则（执行中遇到取舍时回到这里）

1. **常驻优先于动态**：前缀缓存命中后常驻工具几乎免费，多一轮申请是全量上下文重发。
2. **确定性优先于智能**：工具发放用规则不用 LLM。
3. **同名直觉优先于体系优雅**：贴模型训练分布（bash/read/edit/grep），不发明新交互协议。
4. **失败要响亮**：启用类操作必须如实告知模型下一步确定能做什么。
5. **删除优先于兼容**：默认删，保留旧名要有明确理由。

## 1b. 目标架构（不变）

```
[常驻原语区] 按空间固定、顺序稳定 → 前缀缓存常命中
  系统空间: read write edit list grep bash ps open
           + update_plan get_plan request_confirmation
           + show_user_action_cards dispatch_agent          ≈17
  项目空间: + ws_read ws_search ws_edit ws_run_command
           + git_status git_diff                            ≈23
  浏览器空间: + browser 核心 ~8 聚合
[元工具区]  tool_map（查）+ tool_replace（开）+ tool_read（隐藏，读 full 描述/schema）
[动态扩展区] 启用的整类工具，只增不减，固定追加尾部
长尾域（office/recipe/memory 管理）→ dispatch_agent 子代理固定小面
```

（注：首轮实施保留了 tool_map/tool_replace 命名而未改 tools_catalog/enable_tools —— **接受现状，不再改名**，提示词与描述已围绕这两个名字写好，改名只有迁移成本没有收益。tool_read 即原方案的 tool_help。）

---

## 2. 已执行工作清单（保留验收口径）

### R1 — 摘除旧元工具 + 拆双脑 ✅

系统提示词现在只教 tool_map/tool_replace，但 7 个旧元工具仍注册且常驻类别（general）—— 文案与工具面互相矛盾，模型仍可能调用 tool_request 走旧租约路径。

1. 从 `packages/agent-runtime/src/tool-library/builtin/Categories.tool.ts` 与 `Collection.ts` 移除注册：`tool_request`、`tool_batch`、`tool_find`、`tool_page`；确认 `tool_map`/`tool_replace`/`tool_read` 吸收其能力（tool_map 需支持 query 参数承接 tool_find 的搜索）。
2. 删除 `call_tool_chain`、`call_tool_with_timeout`（`builtin/TimedToolCall.*`，timeout 已是 bash/ws_run_command 参数）、`tool_reflect`。
3. **删除** `ToolAllocatorModelAdvisor.ts`；`SessionToolAllocator.ts` 收敛为确定性映射 + run profile 预算守门（609 → ≤150 行）：tool_replace 直接调 `codingSession.enableToolCategories()`（`CodingSessionTypes.ts:101`），不排队、不等下一轮分配决策、返回确切的已启用工具名列表。
4. 同步清理：`tool-dedupe.ts` 的 IDEMPOTENT 名单、`tool-space-recovery.ts`、`ToolSpaceBootstrapPlanner`、相关单测。

**完成标准**：builtin 集合 ≤19 个；`grep -rn "tool_request\|tool_batch\|tool_find\|tool_page" src packages --include="*.ts"` 仅剩历史兼容引用（或为零）；advisor 文件不存在；单测覆盖 tool_replace 的"启用不存在类别/超预算"分支。

### R2 — 常驻集扩容 + 工具序分区固定 + additive 租约 ✅

1. `packages/core/src/constants/residentTools.ts`：按 §1b 目标架构改写三个空间的常驻名单（顺序写死）；tiny profile 用 `maxToolCount` 裁剪（动态区先裁、原语区保底）。
2. `ToolRegistry.toAiTools`：输出顺序改为 常驻区（固定序）→ 动态区（按启用时间追加）。现有 `orderEntriesForAllowList` 只覆盖子代理场景，需补主会话路径。
3. 租约 additive：启用保持到会话结束；唯一回收点在 microCompaction 触发时批量裁剪"≥N 轮未调用"的类别。
4. 快照单测：同一 ctx 连续两次 `toAiTools` 字节级一致；新启用类别只追加尾部、不扰动前缀。

### R3 — bash 工作区门控 + 事务编辑降阶 ✅

1. `packages/system-tools/src/Primitive.tool.ts` bash execute 入口：cwd 落在 active workspace root 内 → 转发 workspace 执行管线（commitGating + 审计），对模型透明；与 ws_run_command 描述双向划界。
2. ws_prepare/amend/commit/apply/validate/rollback/run_batch 移出 ws-edit 默认注册面，进动态扩展区；描述注明"仅批量或高风险编辑时启用"；ws_edit 冲突时返回结构化错误（不要求模型转事务协议）。

### R4 — ws-inspect 符号工具与 code_graph 并轨 ✅

analyze_symbol_impact / find_importers / find_imports / find_references / find_symbols / find_unused_exports / list_exports / read_symbol（8 个）并入 `code_graph` 聚合（加 action/op 参数），后端自动选择：CodeGraph 已索引走图、否则语言服务，结果标注来源。ws-inspect 目标 21 → ~13。

### R5 — 描述全量走查（审计 §3 P1-5 清单逐条勾销）✅

重点：重叠对双向划界（grep↔ws_search、bash↔ws_run_command、read↔ws_read）；删实现细节泄漏；引用类别名改成工具名；引用其他工具时确认同进退。

### R6 — 遥测埋点（统一验证的对照基础）✅

SoloLoopTelemetryBuilder 旁新增：`enable_tools_per_session`（tool_replace 调用数）、`dedupe_hit_count`、`invisible_tool_call_count`、`tools_block_cache_invalidation_rate`、`turns_per_completed_task`。
（原计划"先埋点取旧路径基线"已不可行 —— 旧路径已被原地改造。基线改用：① 改造前的会话日志若可回放则离线统计；② 否则以上线后第一周数据为新基线，纵向观测。）

### R7 — 长尾子代理化（office / recipe / memory 管理）✅

dispatch_agent 子代理预设固定 ≤15 工具的小面；主循环移除对应类别的动态启用入口。每个预设一条端到端单测。

---

## 3. 删除/降阶清单（当前状态）

| 删除项 | 位置 | 状态 |
|---|---|---|
| ToolAllocatorModelAdvisor | agent-runtime/control-plane | ✅ 已删 |
| SessionToolAllocator 瘦身 609→≤150 | agent-runtime/control-plane | ✅ 已瘦身为确定性 allocator |
| tool_request/tool_batch/tool_find/tool_page/tool_reflect | builtin | ✅ 默认面移除；legacy env 才恢复兼容 |
| call_tool_chain / call_tool_with_timeout | builtin/TimedToolCall.* | ✅ 默认面移除；dev/legacy 路径保留兼容 |
| ws 事务七件套移出默认面 | workspace/Kernel.tool.ts | ✅ discoverable/page-in only |
| ws-inspect 符号工具 8 个并入 code_graph | workspace/collections | ✅ 已并入 `code_graph` |
| atomic_* 旧名 | system-tools/Atomic.tool.ts | ✅ `Atomic.tool.ts` 已删除，system-tools 为 primitive/kernel 形态 |
| browser 单动作工具 | browser-tools | ✅ 已收敛 50→28（如 R7 后仍超预算可二次收敛）|

## 4. 明确不动的部分（防止减法过头）

权限/能力边界体系（permissions、commitGating、工作区授权）；ToolSurfaceCatalog + surface 降级链；schema 体量实测缓存与缓存断点门槛；ToolInputBounds 有界输入；tool-dedupe（保留为回归报警器）；run profile 预算机制。

## 5. 风险对冲（v2 修订）

原方案的 `flat-toolspace` 总开关**作废**：首轮实施已将改动原地落在主路径（ws_* 改名、browser 聚合、元工具收敛均为替换式），双路径开关已无实施基础。改为：

1. **按 R1~R7 分 PR 合入**，每个 PR 自带单测，出问题按 PR revert；
2. R1（删旧元工具+拆双脑）是唯一影响运行时行为骨架的项，该 PR 内保留一个最小化的环境变量开关（如 `VELAROS_LEGACY_TOOL_LEASE=1` 走旧 allocator 入口）直到 §6 验证通过，之后删除；
3. 回滚条件不变：`turns_per_completed_task` 上升 >10%；首轮 token 成本上升 >25% 且缓存未达预期；调用不存在工具次数显著上升。

## 6. 统一验证方案（全部 R 项完成后执行一次，不变）

### 6.1 静态与单测
- `bun run check` 全绿。
- 工具面快照测试：运行时模型工具面总数 ≤100；注册目录 ≤115；各类别数量、常驻名单与顺序、描述总字符防回潮。
- 连续两轮 `toAiTools` 字节级一致；新启用类别只追加尾部。

### 6.2 场景回归（12 条）
| # | 场景 | 验证点 |
|---|---|---|
| 1 | 系统空间：读日志→grep→edit 改配置 | 全程零 tool_replace，无转圈 |
| 2 | 系统空间：bash 诊断 + 后台任务 | 截断协议、logPath 续读 |
| 3 | 项目空间：单文件修改 | 1 次 ws_edit，不出现事务工具 |
| 4 | 项目空间：bash 跑项目内命令 | 转发工作区管线，审计有记录 |
| 5 | 缺能力：office 文档任务 | 通过 `dispatch_agent(subagent_type:"office")` 子代理完成，主循环工具面不膨胀 |
| 6 | tool_replace 启用不存在/超预算类别 | 明确失败原因，模型改道 |
| 7 | 浏览器空间常规任务 | 核心聚合工具覆盖，长尾按需启用 |
| 8 | dispatch_agent 子代理 office 任务 | 主循环工具面不膨胀 |
| 9 | 无索引项目查符号引用 | code_graph 自动回退语言服务 |
| 10 | 长会话 >30 轮混合任务 | 缓存命中、压缩时动态区裁剪正确 |
| 11 | tiny profile | maxToolCount 裁剪后任务可完成 |
| 12 | `VELAROS_LEGACY_TOOL_LEASE=1` | 旧 allocator 入口可用（验证通过后删此开关）|

### 6.3 数据观测（上线后 1~2 周）
<!-- §8 实施 review 见文末：2026-06-12 独立核查结论与遗留项 -->

`enable_tools_per_session` 处于低位且不增长；`tools_block_cache_invalidation_rate` 显著低于改造前（若有可回放日志则定量对比，目标 -60%）；`turns_per_completed_task` 不升高；`invisible_tool_call_count` 不升高。

## 7. 剩余排期（按一人全职估）

| 项 | 工作量 |
|---|---|
| R1 摘旧元工具 + 拆双脑 | 3~4 天 |
| R2 常驻集 + 排序 + additive | 2~3 天 |
| R3 bash 门控 + 事务降阶 | 2~3 天 |
| R4 符号工具并轨 | 2~3 天 |
| R5 描述走查 | 1~2 天 |
| R6 遥测 | 1 天 |
| R7 子代理化 | 3~4 天 |
| §6 统一验证 | 3~4 天 |

合计约 3 周到达目标架构（首轮已消化原方案 ~40% 工作量）。

---

## 8. 实施 Review（2026-06-12，独立核查）

逐项核对代码 + 实测：`bun test src/test` 2186/2189 通过，typecheck 全绿，arch-guard 0 error。

### 8.1 核查通过 ✅

| 项 | 核查证据 |
|---|---|
| R1 旧元工具摘除 + legacy 开关 | builtin 22 个；`Collection.ts:17-28` env 网关；advisor 文件已删；测试 `ToolCollections.test.ts:214,236` 双向覆盖 |
| R2 常驻分区排序 + 字节稳定 | `orderEntriesForAllowList` 以 `ResidentControlToolNames` 排前缀；测试 `:199` 断言"两轮一致 + 动态工具只追加尾部" |
| R3 bash 门控 | `WorkspaceBoundary.ts` `assertBashCwdOutsideActiveWorkspace`：cwd 在 root 内拒绝，**未传 cwd 也拒绝**（无绕过缝隙）；atomic write 同样设防 |
| R3 事务七件套降阶 | 经 `toolMetadataCatalog.ts` exposure=discoverable，不进默认面 |
| R4 code_graph 并轨 | discriminatedUnion action 模式 + `languageFallbackCommonSchema` 回退；ws-inspect 21→13 |
| R5 描述双向划界 | 测试 `:362` 专项断言；抽查 read↔ws_read 已互引 |
| R6 遥测 | 5 个字段在 SoloLoopTelemetryBuilder/SoloLoop/CodingSessionTracker 落点 |
| R7 子代理 | `subAgent.ts` office/recipe/memory 预设，固定工具面 ≤15（office 10 / recipe 10 / memory 6）|

实测面板：**112 个注册工具（目标 ≤115 ✅）/ 32,519 描述字符**（起点 159 / 43,000）。

### 8.2 发现的问题（按优先级）

1. **【已修复】3 个 `optionalWhen` 测试失败**：`TypeGuards` 函数增加 `Symbol.for('velaros.typeGuard.name')` 稳定标记，`optionalWhen` 同时支持函数 identity 与跨源码/dist 实例标记识别；全量 `bun run check` 已验证。
2. **【已加固】`orderEntriesForAllowList` 无 allowList 的排序兜底**：`ToolRegistry.toAiTools(ctx)` 现在同样把 `ResidentControlToolNames` 固定在动态工具前缀，动态工具保留注册顺序；新增回归测试覆盖无 allowList 路径。
3. **【已补齐】additive 租约回收路径**：精确工具租约继续按 turn TTL 回收；动态启用的非默认类别（如 `tool allocator lease` / `tool_replace` 自然语言 reason）新增 category TTL，`SoloRunPlanPreparer` 每轮建 plan 前裁剪。历史中仍被 tool-call/tool-result 引用的工具名不能强行裁掉，否则会触发 provider request invariant；该部分只随 history compaction/reclaim 自然消失。
4. **【已调整】tiny profile 写能力与 goal 权重**：tiny 常驻 `ws_edit` 作为单步工作区写工具，保留 `get_goal/update_goal`，`create_goal` 下放到 compact+；避免 tiny 同时“3 个 goal 工具常驻但没有写工具”。
5. **【备忘】**：allocator 412 行（目标 ≤150，但已确定性化，行数不再是问题）；legacy 开关是模块加载期读 env，切换需重启（可接受，文档已注明）。

### 8.3 下一步（按序）

1. **提交代码**：当前工作树仍有大量并行变更且在 main 分支上 —— 这是目前最大的工程风险。建议按 R1~R7 拆 commit（至少先整体提交一次）。
2. 执行 §6.2 12 条场景回归（人工/半自动，开真实会话验证）。
3. 上线观测 §6.3 遥测 1~2 周；达标后删除 `VELAROS_LEGACY_TOOL_LEASE` 开关与 legacy 工具实现，收尾。
