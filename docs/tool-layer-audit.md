# 工具层综合审计报告

> 审计日期：2026-06-11
> 审计范围：所有工具集合（packages/* 与 apps/desktop/src/main/tools/*）、工具描述（提示词）、注册/分发架构（ToolRegistry / ContextOS 工具空间 / SessionToolAllocator）、token 成本、稳定性。
> 基线说明：基于当前**未提交的工作树**（system-tools 包已部分重构为 primitive + kernel 形态，`Primitive.tool.ts` 与 `kernel/LocalSystemKernel.ts` 为新增未跟踪文件）。
> 用途：交给执行者按优先级修复。每条问题附文件位置与建议动作。

---

## 1. 工具面板全景（实测数据）

通过脚本实际加载各 Collection 统计（描述字符数为发给模型的 `description` 实际长度）：

| 类别                     | 工具数   | 描述总字符       | 备注                                   |
| ------------------------ | -------- | ---------------- | -------------------------------------- |
| general/builtin          | 26       | 10,723           | 含 10 个"元工具"（工具管理工具）       |
| general/widget           | 2        | 573              |                                        |
| general/richOutput       | 2        | 523              |                                        |
| web                      | 2        | 447              |                                        |
| browser                  | 50       | 12,224           | 工具数全系统最多                       |
| office                   | 8        | 2,241            |                                        |
| memory                   | 8        | 1,728            |                                        |
| knowledge                | 3        | 635              |                                        |
| system-control（默认面） | 10       | 3,326            | 重构后 primitive 集                    |
| workspace-inspect        | 21       | 4,863            |                                        |
| workspace-edit           | 10       | 2,774            | 事务式编辑协议                         |
| workspace-execute        | 2        | 617              |                                        |
| code-intelligence        | 15       | 2,409            | 与 workspace-inspect 语言服务工具重叠  |
| **合计**                 | **≈159** | **≈43,000 字符** | schema 序列化体量另计，通常 ≥ 描述体量 |

默认驻留集由 Desktop composition 的 resident-tools 策略提供：
6 个元工具（tool_request/tool_batch/tool_map/tool_find/tool_page/tool_replace）+ show_user_action_cards、switch_run_profile、bash、suggest_system_tool_install = **10 个常驻工具**。工作区 roots 由产品会话绑定注入，不再暴露模型工具；其余工具按"租约"由 SessionToolAllocator 动态发放。

---

## 2. P0 — 会直接产生故障或模型被骗的缺陷

### P0-1 schema 转换失败的不对称处理：估算路径捕获、暴露路径会炸整轮请求

`apps/desktop/src/main/tools/ToolSurfaceCatalog.ts`

- `estimateSurface()`（148-167 行）对 `schemaToInputSchema` 转换失败做了 try/catch + 800 字符兜底，注释明确承认"A few custom schemas cannot be converted"。
- 但 `createInputSchema()`（60-79 行）把同一个转换包进 **lazy getter**：`jsonSchema(() => this.schemaJsonForSurface(...))`，而 `schemaJsonForSurface()`（140-146 行）**没有任何 catch**。
- 后果：一个无法转 JSON schema 的工具（zod v4 `z.toJSONSchema` 对 transform/custom 类型会 throw）在估算时只是 warn，一旦被 page-in 真正暴露给模型，AI SDK 序列化请求时 lazy getter 抛错 → **整轮模型请求失败**。

**修复**：`schemaJsonForSurface` 增加与估算路径一致的 catch；转换失败的工具应在 page-in 时被拒绝并给模型返回结构化错误，而不是放进请求里等着炸。

### P0-2 `tool_request` 假成功：申请被丢弃时仍告诉模型"已提交"

`packages/agent-runtime/src/tool-library/builtin/Categories.tool.ts:86-95`

```ts
const pendingRequests = ctx.codingSession?.enqueueToolAllocatorRequest?.(request)
return {
  queued: isNumber(pendingRequests),
  ...
  nextTurnHint: '工具申请已提交；下一轮模型请求前由工具分配器发放可用工具或返回阻塞原因。',
}
```

`enqueueToolAllocatorRequest` 是可选链调用。当上下文不支持时 `queued=false`，但 `nextTurnHint` 无条件宣称"已提交"。模型会等待一个永远不会到来的发放 → 重复申请 → 触发熔断或死循环，浪费整轮 token。

**修复**：`queued=false` 时返回明确的失败 hint（"当前会话不支持工具申请，请直接使用可见工具"）。

### P0-3 运行时结构化描述校验放在每轮请求路径上，未来插件/MCP 工具会炸整轮

`apps/desktop/src/main/tools/ToolRegistry.ts:399-409`（`structureDescription`）在 `toAiTools()`（233 行）、`getDescriptor`、`listAvailable` 等**每轮调用的路径**上对描述做结构校验，不符合就 `throw AppError`。

- 当前所有工具都是内置的、在 Collection 层已被 `structureToolDescriptionsForCategory` 校验过，所以这是**每轮重复校验 + 把注册期错误推迟到请求期**。
- 一旦接入 MCP / 插件工具（`tool_batch` 描述里已经提到插件），外部工具不可能提供"描述：/适合：/禁止：…"中文七段式描述 → 注册没问题，**第一次进请求就炸**。

**修复**：校验移到 `register()` 一次性完成；运行时路径对非结构化描述降级透传（或自动包装），绝不能 throw。

### P0-4 工具包模块加载即崩：对全局原型扩展的隐式依赖

所有 `packages/*-tools` 在 **import 时**执行 `defineToolRuntimeSpec` → `validateToolContractExamples`（`packages/core/src/tool-contract/define.ts:122`）→ 跑 zod `safeParse` → schema 中的 `superRefine` 回调使用 `isNumber` 等**全局函数**（由 `@velaros-ai/core/extensions` 注入）。

实测：不先 import extensions 直接加载 `packages/system-tools/src/Collection.ts`，在 `Runtime.tool.ts:106` 抛 `ReferenceError: isNumber is not defined`。`cli.ts` 里靠 `ensureSystemToolsCliRuntime()` 手工补救（`packages/system-tools/src/cli.ts:107-110`），但任何第三方/测试/脚本直接 import 这些包都会崩。

**修复**（二选一）：① 工具包内显式 `import '@velaros-ai/core/extensions'` 作为副作用首行；② 禁止 schema/工具实现使用全局扩展，改为显式 import 命名函数。推荐 ②，这是包能独立发布的前提。

---

## 3. P1 — 架构与分层冲突

### P1-1 动态工具面与 Anthropic 前缀缓存根本性互斥

这是全系统**最大的 token 问题**，两个机制各自正确、合在一起互相拆台：

- `ToolRegistry.applyToolPrefixCacheBreakpoint`（`ToolRegistry.ts:250-289`）在工具块末尾打 ephemeral 缓存断点，注释正确指出"工具块体量大、跨轮稳定、是真正值得缓存的稳定前缀"。
- 但 ContextOS 的核心机制就是**每轮换页**：tool_request/tool_replace/tool_batch 发放与回收工具。`toAiTools` 按注册 Map 顺序输出可见工具，新 page-in 的工具按其**注册位置插入序列中部**，page-out 同理删除中部条目。
- 前缀缓存是严格前缀匹配：工具集合任何中部变化 → **整个工具块缓存失效**，下一轮全额重写缓存。换页越活跃（这正是设计鼓励的），缓存命中越差。"租约省 token"的收益被缓存击穿的成本吃掉甚至倒贴。

**修复方向**（按收益排序）：

1. 会话内已发放工具默认**只增不减**（additive lease），page-out 只在上下文压力大时批量执行一次；
2. 工具输出顺序改为「常驻集（稳定前缀）→ 动态集（按发放时间追加）」，让变化只发生在尾部，常驻段前缀可以单独打断点持续命中；
3. 工具变更轮与不变轮分开统计缓存命中率，量化验证。

### P1-2 同一意图存在 2~4 个候选工具，描述互相不划界 → 模型选错的主因

实测对比描述（节选自实际加载结果）：

| 意图     | 候选工具                                                                                                      | 划界状态                                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 正文搜索 | `grep`(system) / `velaros_workspace_search` / `global_search`(扩展集)                                         | grep 说"系统路径"，workspace_search 说"文件正文"，没有一条提到对方、没说工作区内该用谁                                   |
| 符号搜索 | `find_symbols`(语言服务) / `code_search_symbols`(CodeGraph)                                                   | 仅 code_ 侧单向提到"字面量请用 velaros_workspace_search"；两者均说"定位函数/类/符号"，模型无从判断（后者还需要先建索引） |
| 命令执行 | `bash`(常驻) / `velaros_workspace_run_command` / `run_command`(扩展集)                                        | bash 用"属于当前项目的命令优先使用 workspace-execute"划界——**引用的是类别名不是工具名**（见 P1-5）                       |
| 文件读取 | `read` / `velaros_workspace_read` / `browser_read_file` / `tool_read` / `read_tool_payload` / `read_evidence` | 六个 read 系工具，名字相近、域不同，描述未交叉引用                                                                       |
| 影响分析 | `analyze_symbol_impact`(inspect) / `code_impact`(code-intel)                                                  | 完全平行的两套                                                                                                           |

code-intelligence（15 个 `code_*`）与 workspace-inspect 的语言服务工具（`find_references`/`find_importers`/`find_imports`/`find_unused_exports`/`list_exports`/`read_symbol`/`analyze_symbol_impact`）是**两套平行的代码智能面**，约 8 个工具语义重叠。

**修复**：① 每对重叠工具的描述加**双向**划界条款（一句话即可："工作区内文件请改用 X"）；② 中期合并两套代码智能面，CodeGraph 没索引时自动回退语言服务，对模型只暴露一套。

### P1-3 bash 常驻构成工作区门控旁路

balanced profile 下 `bash` 常驻（`residentTools.ts:29-31`），而 workspace-execute 一侧有 commitGating（`packages/agent-runtime/src/tool-library/workspace/commitGating.ts`）、工作区授权、截断协议等执行策略。bash 对"项目内命令"只有描述里的**建议性**一句话，没有运行时拦截。

后果：模型（尤其在 workspace 工具未 page-in 时）会自然用常驻的 bash 跑 `git commit`、构建、测试，**绕过全部工作区门控**，且 cwd 落在 active workspace root 时行为与 workspace 命令完全等效但无审计。

**修复**：bash 执行前检测 `cwd`（或命令目标路径）是否落在 active workspace root 内；命中时要么自动走 workspace 执行管线，要么返回结构化错误引导模型改用 `velaros_workspace_run_command`。

### P1-4 元层过重：10 个"工具管理工具" + 第二个 LLM 控制面 + 系统提示词三处重复

- **元工具本身重叠**：tool_request（申请）/ tool_batch（批量发现+计划+导入+替换+移除）/ tool_replace（换页）/ tool_map / tool_find / tool_page（三种粒度的查询），加上隐藏的 tool_read、tool_reflect 与 call_tool_chain、call_tool_with_timeout。tool_batch 的描述自己承认与 tool_replace 规则复用、与 tool_find/tool_page 场景切分模糊（"连续使用工具时优先 tool_batch；只查一个工具状态时可继续用 tool_find/tool_page"）。这些元工具占 builtin 描述字符的最大头（tool_reflect 1062、dispatch_agent 917、tool_map 797、tool_batch 740），**且全部常驻于每一轮请求**。
- **第二个 LLM**：`ToolAllocatorModelAdvisor`（`packages/agent-runtime/src/agent/control-plane/ToolAllocatorModelAdvisor.ts`）让一个独立模型决定发放哪些工具：每次申请多一次模型调用（延迟+成本），输出靠正则从自由文本里抠 JSON（`extractJsonObjectText`），解析失败静默回退确定性分配器——**非确定性的双脑决策**。
- **三处重复教学**：同一套 ContextOS 规则写在 ① 系统提示词（`packages/agent-runtime/src/prompts/segments.ts:192-200、991`，单条 bullet 超过 400 字）② 六个元工具各自的描述 ③ `Collection.ts` 等代码注释。两份模型可见文案（①②）会漂移，且每轮都重复付费。
- **租约固定 +1 轮**：缺能力 → tool_request → 下一轮才有 schema。每个新能力都让全量上下文重发一遍。

**修复**：① 元工具收敛为 2 个（查询类合一、变更类合一），目标把 builtin 描述体量砍半；② advisor 默认关闭或仅在确定性分配器无法满足时升级调用，输出改走 structured output / tool-call 而非正则抠 JSON；③ 系统提示词只保留一段简短规则，细节留给工具描述，单一事实来源。

### P1-5 描述（提示词）具体缺陷清单

1. **引用类别名当可调用对象**：bash 强制流程"属于当前项目的命令优先使用 workspace-execute"——workspace-execute 是类别不是工具名，模型可能直接调用这个不存在的名字。应改为具体工具名 `velaros_workspace_run_command`。
2. **引用可能未驻留的工具**：grep 强制流程"先用较小 limit 定位候选，再用 read 查看上下文"——read 可能尚未 page-in；模型照做会撞"工具不可见"。描述中引用其他工具时需保证同类别同进退，或写明"如不可见先申请"。
3. **实现细节泄漏给模型**：grep 注意段"目录搜索走 SystemKernel.globalSearch，CLI 和 Electron 都有实现"——对模型零决策价值，纯 token 浪费，还暴露内部架构。同类问题建议全量扫一遍 notes 段。
4. **七段模板税**：`structureToolDescriptionsForCategory` 强制每个工具有 适合/禁止/用法/示例/注意 五个必填列表段。示例段由 schema examples 渲染（与参数描述重复），用法段与参数 description 重复。159 个工具 × 固定模板 ≈ 25-40% 描述冗余。`compactStructuredToolDescription`（tier-1 压缩，保留首条要点）**已实现但只有 workspace kernel 工具在用**——应作为默认发放面，full 版留给 `tool_read` 按需读取。
5. **命名三风格并存**：`velaros_workspace_prepare_edit`（28 字符）/ `code_callers` / `bash` 裸名。长前缀名每次调用、每次出现在历史里都付 token。建议 `velaros_workspace_*` → `ws_*`。
6. **中英混排**：描述中文、examples 英文（如 tool_request 的 `intent: 'Need to inspect and edit workspace files'`），对双语模型无碍但不一致；统一即可，优先级低。

### P1-6 契约层双轨隐患：`name` 字段被丢弃，注册键才是真名

`defineToolRuntimeSpec`（`packages/core/src/tool-contract/define.ts:156-168`）返回值**不含 `name`**；模型看到的工具名是 Collection map 的键。`name:` 字段只剩一个用途：作为全局 `DefaultToolContractExampleRegistry` 的 key（`define.ts:52` 副作用写入）。

- 键与 name 不一致时无任何校验（旧 atomic 工具 name='atomic_read'，新 primitive name='read'，全靠人工对齐）；
- 全局 example registry 是模块级可变单例，同名工具（如未来插件与内置重名）会静默互相覆盖。

**修复**：`ToolRegistry.register()` 增加 `assert(key === tool.name)`（需要 runtime spec 保留 name）；example registry 改为按 spec 实例关联而非全局名字典。

### P1-7 两套编辑范式并存，事务协议是模型出错热区

workspace-edit 是事务式协议：prepare_edit → amend_edit → commit_edit / apply_edit / validate / rollback / run_batch（10 个工具）。`tool-dedupe.ts` 专门为它维护了失败重试拦截，可记录失败码 `BASE_REVISION_MISMATCH / NEED_REBASE / STALE_SNAPSHOT`——这本身就是"模型经常在该协议上出错"的证据。同时 system-control 的 `edit` 是单步原语。模型需要在"单步改文件"和"三步事务"之间做范式选择，且每次事务编辑至少 2-3 轮模型调用。

**修复方向**：给 workspace 提供单步 `ws_edit`（内部自动 prepare+commit），事务协议仅在批量/高风险场景由模型显式升级使用。预期可砍掉编辑场景 50% 以上的轮次。

---

## 4. P2 — 次级问题

1. **system-control 扩展集语义重复**：`systemExtensionTools` 同时包含旧 `atomic_*` 五件套和新 primitive（`packages/system-tools/src/Collection.ts:36-41`），同能力双名注册。旧名应该只做兼容映射并标注 deprecated，或直接删除。
2. **`SystemToolSystemApi` 胖接口仍在**（`packages/system-tools/src/Types.ts:71-116`，~30 方法）：与宿主侧 `ToolContext['system']`（`apps/desktop/src/main/agent/context/SystemTools.ts`）已发散（宿主多 `listProcesses`、`addWorkspaceRoot`、`installSystemTool` 等 7+ 方法）。kernel 重构应顺势把接口收敛为 kernel 实例 + HostAdapter 两块。
3. **browser 类别 50 个工具**：是下一个该做"primitive 收敛"的类别（递进式：inspect/act/extract/files/recipe 五组里大量单一动作工具可合并为带 action 参数的聚合工具，参考本次 system-control 收敛的做法）。
4. **`Categories.ts` 2658 行单文件**：自研搜索引擎（同义词组/词干/打分）+ 五个 op schema + 执行逻辑混在一个文件，建议拆分；同义词表是纯数据应外置。
5. **每轮重复 `structureDescription` 校验**（见 P0-3，修复后此条自动消失）。

---

## 5. 值得保留的设计（修复时不要误伤）

- **实测 schema 体量估算 + 缓存**（`ToolRegistry.estimateToolsSerializedChars`，替代旧的"工具数 × 800"常数估算）——准确且开销低。
- **缓存断点最小体量门槛**（`PromptCacheMinToolSchemaChars = 8000`，按 Anthropic 各模型最小可缓存 token 数推导）——避免小工具集浪费缓存写入。
- **surface profile 降级链**（`ToolSurfaceCatalog.selectForProfile` + manifest-first 超 6000 字符自动降级）——渐进披露的正确骨架，问题只在默认没用上 compact。
- **工具重名显式 override 协议 + 被覆盖工具恢复栈**（`ToolRegistry`）。
- **幂等工具去重 + 编辑失败同参重试拦截**（`coding/tool-dedupe.ts`）。
- **read/grep/list 的有界输入约束**（`ToolInputBounds`：强制 endLine/maxChars 二选一、limit 必填）——pi 风格的输出纪律，做得比多数同类系统好。

---

## 6. 修复优先级总表

| #   | 优先级 | 问题                                     | 位置                                                                  | 动作                                                                     |
| --- | ------ | ---------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | P0     | schema 转换失败在请求期抛错              | ToolSurfaceCatalog.ts:140                                             | lazy getter 加 catch，失败工具拒绝 page-in                               |
| 2   | P0     | tool_request 假成功                      | Categories.tool.ts:86                                                 | queued=false 时返回失败 hint                                             |
| 3   | P0     | 描述校验在每轮请求路径 throw             | ToolRegistry.ts:399                                                   | 移到 register()，运行时降级                                              |
| 4   | P0     | 包 import 即崩（全局扩展依赖）           | 各 packages/*-tools                                                   | schema/实现禁用全局扩展，显式 import                                     |
| 5   | P1     | 动态换页击穿前缀缓存                     | ToolRegistry.ts:250 + ContextOS                                       | additive lease + 常驻段/动态段分离排序                                   |
| 6   | P1     | 重叠工具描述不划界                       | 见 §3 P1-2 表                                                         | 双向划界条款；中期合并代码智能双轨                                       |
| 7   | P1     | bash 旁路工作区门控                      | residentTools.ts + Primitive.tool.ts                                  | cwd 落在 workspace root 时拦截/重定向                                    |
| 8   | P1     | 元层过重 + advisor 双脑 + 提示词三处重复 | builtin/Categories.tool.ts、ToolAllocatorModelAdvisor.ts、segments.ts | 元工具收敛到 2 个；advisor 改 structured output 且按需触发；提示词单源化 |
| 9   | P1     | 描述引用类别名/未驻留工具/实现细节       | Primitive.tool.ts 等                                                  | 全量描述走查（§3 P1-5 清单）                                             |
| 10  | P1     | compact 描述未默认启用                   | ToolSurfaceCatalog + 各 Collection                                    | 发放面默认 compact，full 留给 tool_read                                  |
| 11  | P1     | name 与注册键双轨                        | define.ts / ToolRegistry.register                                     | spec 保留 name + register 时 assert                                      |
| 12  | P1     | 事务编辑协议轮次税                       | workspace/Kernel.tool.ts                                              | 提供单步 ws_edit 聚合工具                                                |
| 13  | P2     | atomic_* 与 primitive 双名               | system-tools/Collection.ts                                            | 删除或标注 deprecated                                                    |
| 14  | P2     | velaros_workspace_* 长名                 | workspaceToolNames                                                    | 改 ws_* 短前缀                                                           |
| 15  | P2     | browser 50 工具未收敛                    | browser-tools                                                         | 按 system-control 模式做 primitive 收敛                                  |
| 16  | P2     | Categories.ts 2658 行                    | builtin/Categories.ts                                                 | 拆文件、同义词表外置                                                     |
