# VelarOS 存量债务地图 —— 2026-07 五路普查汇总

> 日期：2026-07-23
> 范围：`src/` + `packages/*/src`，排除 `dist/` / `node_modules/` / 生成物 / i18n 数据 / arch-guard 自身检查源。
> 方法：五路独立只读普查，按宪章 §12（命名与包组织原则，八条法，2026-07-23 裁决）逐条比对代码。所有数字经 `wc -l` / `grep -c` / AST-lite 括号匹配定量；热区按文件级密度排序；行号基于当前工作树快照。
> 口径铁律：本文只记**存量**。新代码由宪章 §12 八条法 + arch-guard 棘轮 + 规格红线拦截（见 §7 免疫声明）。五路均为只读普查，未编辑任何文件，工作树 1000+ 未提交改动未触碰。
>
> **包位置提醒**（2026-07-30 按 Platform 单仓实况重写，取代 07-24 的「迁出至 kernel / browser 仓」旧口径）：
>
> 1. **本文全部数字与 `file:line` 定位基于 2026-07-23 快照，此后未重新核算。** 下文只把**包路径**换算到
>    今天的真实位置，行号仍是快照期行号；路径可达不代表债务仍在，路径失效也不代表债务已清——两者都要
>    重跑普查才算数。
> 2. 快照之后发生的**不是**「迁出至 kernel / browser 仓」，而是 **2026-07-29 平台侧七仓整体并入
>    VelarOS-Platform 单仓 + 合包改名**：`agent-runtime` → `@velaros-ai/agent`；`model-runtime` →
>    `@velaros-ai/model`；`browser-core` / `-runtime` / `-tools` / `-composition` → `@velaros-ai/browser`
>    的 `./core` `./runtime` `./tools` `./composition` 分区；`computer-*` → `@velaros-ai/computer`；
>    `knowledge` / `memory-adapter-kernel` → `@velaros-ai/memory` 的 subpath；`kernel-protocol` →
>    `@velaros-ai/kernel/contracts/protocol`；Project、Development、System、Office 与 CLI 已统一落在
>    `packages/<name>`。全表见
>    [ecosystem-repo-topology.md](./ecosystem-repo-topology.md) §2。
> 3. **`../VelarOS-Kernel`、`../VelarOS-Browser` 一类 sibling 路径已不在磁盘上，是死路径。** 真身一律在
>    `../VelarOS-Platform/packages/**`，下文定位已改指该处；本仓 `packages/` 下只剩 `ipc` 与
>    `arch-guard-velaros`（这两个的路径按字面读）。这些包的后续卫生波由 Platform 单仓自持。

---

## 0. 总表

> **本节路径口径**：所有 `file:line` 里的 `src/**` 按**批 0b 平移前**的旧布局读——现行位置是
> `apps/desktop/src/**`；`packages/*` 已换算到 `../VelarOS-Platform/packages/**`。对照表见
> [ecosystem-repo-topology.md §2](./ecosystem-repo-topology.md)。行号是 2026-07-23 快照期行号，未重新核算。

| 类别                         | 总量（单位）                                                                     | 最重灾 top3（真债权重）                                                                                                                                                                                    | 宪章条款                                        | 清扫波次                                                             |
| ---------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------- |
| 一 · 类型判定堆与 `as` 滥用  | **1551**（as 断言：40 `as unknown as` + 1511 bare `as`）                         | `chat/ExecutionCoordinator.ts`（11 bare + 4 双cast，in-zone 最集中）· `execution/Solo.ts`（10 + 4）· `model/ProviderScriptRegistry.ts`（15 + 3）                                                           | §12.5 边界收敛类型                              | **#13** 内联判定堆归位 + `as` 白名单守卫                             |
| 二 · 缺席值乱象 + 转换器分裂 | **203**（25 内联 `?? undefined` + 134 值位 `\| undefined` 声明 + 44 重名转换器） | `model/AgentModelResolver.ts`（2× `toNullable ?? undefined` 往返）· `workspace/core/workspace.ts`（14 值位 `\| undefined`）· `ipc/contracts.ts`（9 契约级 `Req \| undefined`）                             | §12.6 缺席值单一 / §12.7 转换器单源             | **#14** 缺席值统一 + 转换器单源（+ **#16** Nullable 类型面）         |
| 三 · 文件按语法形态堆积      | **42**（35 形态名文件 + 8 确认杂物箱 + 47 巨型文件的多主题子集）                 | `core/types/system.ts`（3009L/408 导出，按 scope 收纳约 20 域）· `tools/collections/workspace/KernelToolShared.ts`（1293L 8 主题杂物箱）· `tools/collections/builtin/Categories.ts`（2123L 主导出埋 @310） | §12.7 文件按域组织                              | **#14** 文件组织清扫                                                 |
| 四 · 大对象与状态            | **1038**（arch-guard 全仓聚合：0E / 864W / 174I）                                | `useChat/chatContext.tsx`（`UseChatReturn` 51 成员扁平总线，棘轮盲区）· `core/utils/BrowserLoginDetection.ts`（40，跨文件重复 39）· `scheduler/ScheduledTaskRepository.ts`（32，调度簇最密）               | §12.8 对象与状态纪律                            | **#15** 状态单源与大对象分片（renderer 重灾区）                      |
| 五 · 防御性代码与死代码      | **1585**（312 吞异常点 + 979 死导出候选 + 134 陈旧构建产物 + 160 其他）          | `../VelarOS-Platform/packages/core/src`（134 陈旧构建产物全在此）· `src/renderer/src/hooks`（266 死导出 + 最热吞异常文件 `useBrowserPageStageActions.ts`）· `src/main/tools/collections`（149 死导出）     | §12.5 / §12.6（防御 cast/nullish 面）+ 构建产物 | **#12**（构建产物）+ **未排面**（312 吞异常 / 979 死导出无专任覆盖） |

**五路粗和 = 4419**（单位异构，不是去重后的独立债务面，详见 §7 末尾数字口径）。

宪章 §12 明列的存量清理点在本图中的落点：**kernel 四义撞名** / **memory 三义撞名**（§12 存量清理段）由类别三承载并点名；**arch-guard 存量 1037→1038 漂移**由类别四实证。

---

## 1. 类型判定堆与 `as` 滥用（§12.5）→ 波 #13

> **本节路径口径**：所有 `file:line` 里的 `src/**` 按**批 0b 平移前**的旧布局读——现行位置是
> `apps/desktop/src/**`；`packages/*` 已换算到 `../VelarOS-Platform/packages/**`。对照表见
> [ecosystem-repo-topology.md §2](./ecosystem-repo-topology.md)。行号是 2026-07-23 快照期行号，未重新核算。

### 数字

- **as 断言脊柱 = 1551**：40 `as unknown as` + 1511 bare `as`（字符串/注释剥离后的代码真断言；`as unknown as` 生 grep 41 有 1 处落在字符串/注释）。
- **决策堆（另计量，单位=判定点数，不并入 1551）**：`.role` 102 / `.status` 305 / `.type` 299 / `.kind` 411；连续判定块（≥4，业务层）30；逐字一行转发残余 5；local 箭头转发盲区 29。
- `typeof` 幸存于**被认可的单源守卫家**（`core/typeGuards.ts` 23、`utils/optionalWhen.ts:21` 24）——是判定堆的**正解归属地，非债**。`in` / `instanceof` 判定存量低（`in` 最密处 `tool-contract/define.ts` 仅 6；`instanceof` 集中在 DOM/Error 原生分类，合法用途）。

### 热区排名

1. `../VelarOS-Platform/packages/memory/src/memory-tree/Repository.ts` — 43 bare `as`（多为 SQLite `.get()/.all() as Row[]`，better-sqlite3 无泛型 → §12.5 白名单边界，**非真债**）。
2. `../VelarOS-Platform/packages/agent/src/agent/history/sanitize.ts` — 40 bare `as` + 2 双cast（IPC/history part → `Record<string,unknown>` 解析边界；**仅那 2 处双cast 是债**）。
3. `src/renderer/.../chatSessionPersistence.ts` — 37 bare `as`（restore/parse 边界，无 zod 兜底）。
4. `src/main/chat/ExecutionCoordinator.ts` — 11 bare `as` + **4 `as unknown as Record<string,unknown>`**（信任区内 erase-then-reshape，真债最集中）。
5. `src/main/execution/Solo.ts` — 10 bare `as` + **4 `as unknown as Array<…>`**（in-zone 双cast）。
6. `../VelarOS-Platform/packages/model/src/ProviderScriptRegistry.ts` — 15 bare `as` + **3 `as unknown as ProviderScriptDefinition`**（模型脚本→契约走双cast 而非 zod）。

真债权重与 raw-count 权重不同：raw 领头（Repository / sanitize / chatSessionPersistence）大半是白名单边界；**真债最集中在 4-6 名**（execution / provider / history 链）。

### 最坏示例（file:line）

- `src/main/chat/ExecutionCoordinator.ts:315,407,432,437` — `as unknown as Record<string,unknown>` ×4，§12.5 明禁的信任区内双cast。
- `src/main/execution/Solo.ts:137,158,167` — `as unknown as Array<…>` ×3，强转数组绕编译器。
- `../VelarOS-Platform/packages/model/src/ProviderScriptRegistry.ts:481,494,497` — `as unknown as ProviderScriptDefinition`（应走 zod）。
- `../VelarOS-Platform/packages/agent/src/agent/SoloRunPlanPreparer.ts:720,721` — `as unknown as PromptStatePreparedToolCategories['enabled'/'all']`（泛型逃逸）。
- `../VelarOS-Platform/packages/core/src/utils/ForgivingSchema.ts:27,42` — `as unknown as z.ZodType<…>`（宽容 schema kit 自身双cast）。
- 决策堆最高复制：message `.role` 102 次 / 仅 6 字面量，无单源守卫；`.status` 生命周期 305 次（running×40 / completed×30 / failed×20 / pending×19）散落全仓。

### 执法缺口

- **`as unknown as` = 零容忍却零执法**：§12.5「全仓禁绝」，但唯一相关守卫 `forbidDoubleAsAny` 只捕 `X as any as Y`（inner=any），`unknown` 跳板全漏；且该 check 自述「默认 code-style checks 不再注册本规则」。40 处全在 execution/provider/history/bridge 链。
- **bare `as` 无任何守卫**：无棘轮 → 数字只能涨。

### 分波建议（3-4 波）

- **W1（高危小量，先立门）**：40 处 `as unknown as` 逐一改边界解析或 typed helper，同步补一条 **error 级 arch-guard check**（`unknown`/`any` 跳板都拦）——这是唯一「零容忍却零执法」项，先立门再清存量，只降不升。
- **W2（决策堆归位）**：抽 `.role`（`isUserMessage`/`isAssistantMessage`…）与 task/run `.status`（`isRunning`/`isTerminal`…）两大最高复制度判定为单源谓词，~102+~110 处内联换调用；扩 `forbidRawRuntimeTypeGuards` 覆盖到 discriminant-field 链。
- **W3（`as` 白名单化）**：给 bare `as` 立棘轮（1511 只降不升），先豁免 SQLite row / 解析边界白名单，再逐文件清 in-zone 断言（ExecutionCoordinator / Solo / ProviderScriptRegistry 优先）。
- **W4（转发收尾，低优）**：`forbidTrivialFunctionWrapper` 升 severity 到 warn/error 并扩到 local const，清 29 处盲区转发。

---

## 2. 缺席值乱象 + 转换器分裂（§12.6 缺席值单一 / §12.7 转换器单源）→ 波 #14（+ #16）

> **本节路径口径**：所有 `file:line` 里的 `src/**` 按**批 0b 平移前**的旧布局读——现行位置是
> `apps/desktop/src/**`；`packages/*` 已换算到 `../VelarOS-Platform/packages/**`。对照表见
> [ecosystem-repo-topology.md §2](./ecosystem-repo-topology.md)。行号是 2026-07-23 快照期行号，未重新核算。

### 数字

- **精确债务 = 203**：25 内联 `?? undefined` 真违规 + 134 非可选 prop/param 声明位值携带 `| undefined` + 44 组重名转换器（≥2 个真 function 定义）。
- **系统性信号（约定分裂，非逐条违规）**：全仓 `toNullable` 975 调用 vs `toOptional` 174 调用；35 个文件同时调两向转换器 = 文件级往返 churn；契约级 `IpcRequestContract<Req | undefined>` 9 处。
- **口径剔除**：`?? undefined` 生 grep 34 − 8（arch-guard 规则文档串）− 1（`core/utils/nullish.ts:15` 合法单源 `toOptional` 本体）= 25 真违规。`| undefined` 775 命中里 220 在 arch-guard 自身检查源；memory `.get() as Row | undefined`（better-sqlite3 边界）、`workspace.ts` 的 `Map.get()` 断言、`let x: T | undefined` 原生未赋值——均 §12.6 边界豁免，未计入 134。

### 热区排名

1. `src/renderer/src` — 145 值位 `| undefined` + 5 处 `?? undefined`（最大 renderer 面）。
2. `../VelarOS-Platform/packages/agent/src` — 60 `| undefined` + churn 枢纽（9 文件同调两向转换器：ContextSemanticSummarizer / SoloLoop / StreamTurn / Executor / SubAgentSessionStore…）。
3. `../VelarOS-Platform/packages/model/src` — 最脏单点 `AgentModelResolver.ts`（一个文件 2 处显式往返）+ `toPositiveInteger` 同包两义。
4. `../VelarOS-Platform/packages/project/src/core/workspace.ts` — 14 处值携带 `| undefined`。
5. `normalizeText` 跨包扩散 — 8 处定义（5 function + 3 inline arrow）散在 memory / agent-runtime / browser-runtime / workbench / src/main 五处，契约互斥（`Nullable<string>` vs `string` vs `+maxChars`）。

### 最坏示例（file:line）

- `../VelarOS-Platform/packages/model/src/AgentModelResolver.ts:312 & :443` — `reasoningLevel: toNullable(x) ?? undefined`，同文件两次 null 化再 undefined 化，§12.6 点名往返链。
- `src/renderer/.../useChat/useChatHandoffSuggestion.ts:260` — `provider: toNullable(session.selectedProvider) ?? undefined`（第三处显式往返）。
- `../VelarOS-Platform/packages/model/src/ProviderScriptContextWindow.ts:18` vs `ProviderScriptRegistry.ts:715` — 同包两个 `toPositiveInteger`，返回 `number|undefined` vs `Nullable<number>` 互斥。
- `../VelarOS-Platform/packages/memory/src/memory-tree/Sanitizer.ts:50` vs `src/main/hooks/VelarHookSessionCatalog.ts:15` — `normalizeText` 8 定义之二，返回缺席型互斥。
- `src/main/scheduler/AgentTaskRunner.ts:386-390` — 连续 3 行 provider/model/reasoningLevel `?? undefined`。
- `../VelarOS-Platform/packages/agent/src/agent/history/sanitize.ts:1150-1151` — toolCallId/toolName `?? undefined`。
- `packages/ipc/src/contracts.ts:499,503,608,756` — `IpcRequestContract<Req | undefined>` 契约级请求缺席（9 处）。

### 执法缺口

arch-guard 四检查（`forbid-nullish-coalescing-defaults` / `forbid-nullish-churn` / `prefer-optional-when-over-conditional-undefined` 均 error 级，`forbid-explicit-nullable-unions` 为 warning）均在册，但**仓内无任何 fingerprint 基线 / 棘轮文件**，且为行级正则启发式、覆盖有限 → 25 处 `?? undefined` + 134 处 `| undefined` 存活在树未被 repo-wide 拦截。**清理前必须先补基线，否则清完回潮。**

### 分波建议（4 波）

- **W1（外科级 P0）**：3 处 `toNullable(x) ?? undefined` 显式往返 + `parsePositiveInteger`/`toPositiveInteger` 四函数一族（先定单源 coerce 到 `Nullable<number>`，4 调用点改引用）——宪章点名的确凿违规，改动小、无歧义。
- **W2（转换器单源）**：`normalizeText` 8 定义收敛成 1 个带 `maxChars` 的单源（memory/Sanitizer 版最完整做基线）+ 其余 44 组重名逐组判去重（`normalizeWorkspaceRoot`/`normalizeWorkspaceRelativePath`/`normalizeWebsiteOrigin`/`normalizeRelativePath` 优先，均已 Nullable vs 非 Nullable 分叉）。
- **W3（`?? undefined` 内联清零）**：25 处内联全改 `toOptional(x)` 或上溯把契约字段改 `Nullable`；scheduler / model-runtime / history 三簇一起做。
- **W4（`| undefined` 值位归约）**：134 处按「可选→改 `?:` / 值缺席→改 `Nullable<T>` / 真边界（Map/DB/IPC）→保留并注释」三分；renderer（145）+ workbench models 先行。**前置：给那 4 条 error 级检查补 fingerprint 基线。**

---

## 3. 文件按语法形态堆积（§12.7 文件按域组织，不按形态堆积）→ 波 #14

> **本节路径口径**：所有 `file:line` 里的 `src/**` 按**批 0b 平移前**的旧布局读——现行位置是
> `apps/desktop/src/**`；`packages/*` 已换算到 `../VelarOS-Platform/packages/**`。对照表见
> [ecosystem-repo-topology.md §2](./ecosystem-repo-topology.md)。行号是 2026-07-23 快照期行号，未重新核算。

### 数字

- **精确债务 = 42**：35 形态名文件中约 24 个是合法单域契约文件（`tool-contract/types.ts`、`logger/types.ts`、`connectors/cli/types.ts` 等，§12.7 明确认可域契约）；真杂物箱 8 确认 + 3 轻度/错置；巨型文件 >1000L 共 47（排除生成物/i18n），其中真多主题巨物 5 个。
- 整体信号偏健康：问题**集中而非弥漫**，主要压在 `core/types` god 配置文件与少数 `Shared`/`Helpers`/`common` 形态名上，不是全仓性坏味道。

### 热区排名

1. `../VelarOS-Platform/packages/core/src/types/system.ts` — 3009L / 408 导出，横跨约 20 个不相干配置域（chat provider / agent role / openrouter / model request / knowledge / browser / notification / speech / screen-recording / git…），以 scope 名 `system` 收纳而非域。**本仓头号 §12.7 违规**，连同镜像 `system.d.ts`（2601L）+ barrel `index.ts`（1487L/155 导出）。
2. `src/main/tools/collections/workspace/KernelToolShared.ts` — 1293L `Shared` 杂物箱，8 子主题（描述格式化 / 参数描述串 / preflight 建议 / 危险路径 / capabilities 常量 / 排除预设 / 文件树 / symbol schema）交错，type/const/function 全程无序。
3. `src/main/tools/collections/builtin/Categories.ts` — 2123L，主导出 `buildToolDiscoveryCards` 埋在 @310，违反「imports→类型→常量→主导出→私有辅助」固定次序。
4. `../VelarOS-Platform/packages/system/src/Helpers.ts` — 353L，混 project-context / dev-environment / global-search / system-overview 四子工具共享位。
5. `../VelarOS-Platform/packages/project/src/types/common.ts` — 65L 混装 JsonValue / RiskLevel / Range·OffsetRange·Diagnostic / DiffResult / WorkspaceStatus / TrustSource·TrustLabel 六不相干域。

### 最坏示例（file:line）

- `../VelarOS-Platform/packages/core/src/types/system.ts:1` — 3009L/408 导出，伪装成「系统配置域」的多域垃圾桶；拆仓前 §12.7 清理第一目标，且是全簇共改点，并行防踩踏收益最高。
- `src/main/tools/collections/workspace/KernelToolShared.ts:43` — 既是形态名、又多主题、又乱序，三病叠加。
- `../VelarOS-Platform/packages/core/src/logger/helpers.ts:172` — logger 域里混入通用 `isPromiseLike`/`filterDefined`/`getGlobalProcess`，misplaced 通用工具应外迁。
- `../VelarOS-Platform/packages/agent/src/prompts/segments/shared.ts:145` — 315L：RuntimePromptSnapshot 类型族 + PromptSegmentPriority 常量 + 标签 helper + 段工厂四关切拼在形态名下。

### 撞名判定（承接宪章 §12 存量清理点）

- **良性角色约定，勿动**：`Ipc.ts`(17)/`Service.ts`(14)/`Runtime.ts`(8)/`Collection.ts`(6)——每 feature-module 一个同角色文件，路径已消歧。
- **有害/易混**：`workspace.ts`（4 目录 4 真不同主题）；`Types.ts`(大写,10) 与 `types.ts`(小写,17) 两约定并存，macOS 大小写不敏感 FS 下同目录会真撞名；memory 包内 `Types.ts`（host DB provider，§11 已列处决）与 `memory-tree/Types.ts`（Evidence 契约）异义——即宪章 §12 点名的 **memory 三义撞名**。
- `workspace/storage/commands/Helpers.ts`（288L 实为单个 CommandHelper 类）= **命名误导**（内聚类不该叫 Helpers），改名即可，不需拆。

### 分波建议（3 波）

- **W1（高收益低风险，独立）**：拆 `core/types/system.ts` 按域切成 `provider.ts`/`agent-role.ts`/`browser.ts`/`notification.ts`/`speech.ts`/`git.ts`（连带 `system.d.ts` 镜像 + `index.ts` barrel 重整）——renderer/main 全簇共改热点，先拆收益最大。
- **W2（工具簇，中风险）**：已由 `@velaros-ai/project`、`@velaros-ai/development`、`@velaros-ai/system` 的职责边界与 Mod Loader 装配取代，不再保留旧工具簇拆分任务。
- **W3（低优先，纯次序）**：barrel 型 `types.ts`（workspace-crew/stream/tools/memory）内部次序整改 + `logger/helpers.ts` 通用工具外迁 + `prompts/segments/shared.ts` 拆类型与工厂。同名角色约定（Ipc/Service/Runtime/Collection）不动。

---

## 4. 大对象与状态（§12.8 对象与状态纪律）→ 波 #15

> **本节路径口径**：所有 `file:line` 里的 `src/**` 按**批 0b 平移前**的旧布局读——现行位置是
> `apps/desktop/src/**`；`packages/*` 已换算到 `../VelarOS-Platform/packages/**`。对照表见
> [ecosystem-repo-topology.md §2](./ecosystem-repo-topology.md)。行号是 2026-07-23 快照期行号，未重新核算。

### 数字

- **arch-guard 全仓聚合 = 1038**（0E / 864W / 174I，0 failing check）。宪章说的「存量 1037 违规」即此聚合数；**现已从 1037 漂移到 1038**（全 warn/info，棘轮只在 error 上失败 → 对 warn/info 无机械拦截力）。
- 主导构成为 code-style 微规则（类型守卫 / nullish / 严格比较 / 中文注释），**不是结构违规**。
- **严重方法论发现**：专用大对象检查 `velaros/object-assembly` 已注册且实跑，但当前 **fire 0 条** → 结构性大对象债务对棘轮**完全隐形**，必须靠人工结构评审（本波 #15）驱动，不能只看 1038。

### 热区排名（arch-guard 违规密度）

1. `packages/core/src/utils/BrowserLoginDetection.ts`（**快照期路径，现已迁至 `../VelarOS-Platform/packages/browser/src/core/BrowserLoginDetection.ts`**）— 40（39 与 `BrowserScreenshotEngine.ts` 跨文件重复；两文件现同住 `@velaros-ai/browser`）。
2. `../VelarOS-Platform/packages/browser/src/runtime/BrowserScreenshotEngine.ts` — 39（跨文件重复）。
3. `../VelarOS-Platform/packages/agent/src/workflow/AgentWorkflowRuntime.ts` — 33（raw-type-guards 14 + strict-literal 13，最坏非 renderer 文件）。
4. `src/main/scheduler/ScheduledTaskRepository.ts` — 32（raw-type-guards 14 + nullish-churn 11）。
5. `src/main/scheduler/*` 簇 — 60+ 合计，全仓最密单目录。

### 最坏示例（结构性，file:line —— 棘轮盲区）

- `src/renderer/.../useChat/chatContext.tsx:37` — `UseChatReturn` = **51 成员扁平 context**（state + ~35 action fn），#1 renderer 扁平总线；因命名不含 `ContextValue` 而**逃过 object-assembly 检查**（检查覆盖缺口，非代码变干净）。
- `src/renderer/.../useStandaloneWorkbenchPageModel.tsx:1` — 1192 行 page-model hook 返回约 20 顶层域，经 context 下发（虽多按域分组但体量巨大）。
- `src/renderer/.../sidebarSessionList.shared.ts:132` — `SidebarSessionListControl`（15 字段整桶）透传 Sidebar→SidebarSessionList→SidebarSessionRowControl→SidebarSessionRow = 4-5 跳（§12.8 整桶透传，非按域投影）。
- `src/renderer/.../chatTypes.ts:524/526/562` — **三名一物**：`activeFolderId`（权威）/ `activeSessionId`（投影名，~8 接口）/ `PersistedChatState.activeSessionId`（落盘名）（folder+session 重写遗留命名漂移，属命名单源问题，非独立可变副本）。~~+ `surfaceActiveFolderIds` 平行指针 Map~~ —— **已还清**：`surfaceScope` 整条会话分区死轴（含该 Map）已删除，全仓无写入方。
- `packages/core/src/types/scheduledTask.ts:1`（**快照期路径，现已重构**：该文件在 Platform `packages/core` 下已不存在，`ScheduledTask` 类型现落本仓 `packages/ipc/src/desktopScheduledTaskContracts.ts`；条目保留待重新核算）— 28 处 prefer-loose-optional：扁平类型按时间生长追加可选字段（§12.8 按时间生长）。

### 状态实况备注

- **单一所有者做得不错**：renderer 用 zustand `chatStore` 做权威；下发到 sidebar/workbench 时才退回整桶 Control 透传。
- **per-session 状态碎片化**：会话身份/运行态分散在 ≥7 个 module-level store（chatStore/chatStreamingStore/sessionHandoffStore/crewDebugSelectionStore/debugTraceSessionStore/chatConversationScrollPositionStore/sidebarSessionRunIndicatorStore/remoteSessionSelectionStore）。多数是合法生命周期分离（流式/调试/滚动/转交），**非严格重复**，但无单一 facade → §12.8 状态单一所有者压力面。
- `isStreaming` 是派生非重复（已按「interactionState 统一信号」收敛，勿追）。

### 分波建议（4 波）

- **W1**：type-guard / nullish / comparison 微规则——机械可 autofix，~500 命中（scheduler + `@velaros-ai/agent` + `@velaros-ai/core`），逐目录 `check:architecture:fix`。
- **W2**：prefer-loose-optional + emptiness / error-logging ~300 命中，半机械。
- **W3（结构，需判断，本波核心）**：拆 `UseChatReturn` 扁平总线为 state/actions 切片 + 修 `activeSessionId↔activeFolderId` 命名单源（~~退役 `surfaceActiveFolderIds` 重复~~ 已随 `surfaceScope` 死轴删除还清）。
- **W4**：跨文件重复 41 对（BrowserLoginDetection 与 BrowserScreenshotEngine 这对现已同住 `@velaros-ai/browser` 的 `./core` 与 `./runtime` 分区、markdown 块）抽共享。
- **注**：object-assembly detector fire 0 → 结构性大对象工作对棘轮隐形，由人工评审驱动。

---

## 5. 防御性代码与死代码 → 波 #12（构建产物）+ 未排面

> **本节路径口径**：所有 `file:line` 里的 `src/**` 按**批 0b 平移前**的旧布局读——现行位置是
> `apps/desktop/src/**`；`packages/*` 已换算到 `../VelarOS-Platform/packages/**`。对照表见
> [ecosystem-repo-topology.md §2](./ecosystem-repo-topology.md)。行号是 2026-07-23 快照期行号，未重新核算。

### 数字

- **总量 = 1585**。四类构成：
  - **① 吞异常面 = 312 点**（占 686 个 try/catch 的 ~21%）：30 空 catch（21 未标注 + 9 已 bless）+ 115 只 log 不改控制流 + 167 空 promise `.catch(()=>{})`。
  - **② 防御 cast/nullish 面**（经典「同值多次判空」实为低量，仅 6 候选多为 React 误报）：73 `X && X.` 同基守卫 + 34 `?? undefined` + 41 `as unknown as` + 16 `as any`。
  - **③ 陈旧构建产物 = 134**（44 `.js` + 44 `.js.map` + 46 `.d.ts`）**100% 在 `../VelarOS-Platform/packages/core/src`**（其构建本应 emit 到 `dist/`；in-src emit 是旧配置遗留纯陈债 = 任务 #12）。
  - **④ 死导出 = 979 候选**（3459 具名导出的 ~28%）：112 真未引用（全仓 grep 9/9 抽验，高置信）+ 867 过度导出（内部用、export 关键字是死面，68 为 React `*Props`）+ 6 整文件死（5 确认零引用含文件名，dynamic-import-safe）。
  - **⑤ @deprecated 产品标记 = 15**（8 文件，git blame 集中 2026-07-14 ~9 天，均为刻意迁移垫片，非陈年积压）。

### 热区排名

1. `../VelarOS-Platform/packages/core/src` — 134 陈旧构建产物全在此（`types/` 各 24-26 个 .js/.js.map/.d.ts，`constants/` 8，`logger/` 6，`utils/` 5）。
2. `src/renderer/src/hooks` — 266 死导出候选，且最热吞异常文件 `hooks/chat/browser/useBrowserPageStageActions.ts`（5 处 empty+logonly）。
3. `src/renderer/src/components` — 211 死导出候选（含 2 整文件死 debug 文件）。
4. `src/main/tools/collections` — 149 死导出候选（`ToolSpaceSchemas.ts` + `ContextRetrieval.ts` + `KernelToolShared.ts` 导出 ~15 个未引用 `z.infer` Input 类型）。
5. `src/renderer/src/utils` — 114 死导出候选（2 整文件死：`chat/messageRenderFallback.utils.ts`、`chat/chatSessionDelete.utils.ts`）。

### 最坏示例（file:line）

- `packages/core/src/types/tool.js`（+ `.js.map` + `.d.ts` 与 `tool.ts` 并列）— 134 陈旧产物代表。**快照期路径**：Platform `packages/core/src` 下今天只剩合法的手写 ambient `velaros-globals.d.ts`，该 `.js`/`.js.map`/`.d.ts` 已不在树上；条目保留待重新核算。
- `src/main/chat/Service.ts` — 4 处只 log 不改控制流的 catch（因 logging 算「handled」而过 arch-guard）。
- `src/renderer/.../useBrowserPageStageActions.ts:73,94,182,681` — 4 处未标注空 catch（最热吞异常文件）。
- `src/renderer/.../debug/context/ContextOSLiveDashboard.tsx` — 整文件死（唯一导出全仓零引用）。
- `src/main/tools/collections/builtin/ToolSpaceSchemas.ts` — 7 个 `ToolSpaceReadInput…` z.infer 类型无人 import（工具 schema 文件系统性死导出簇）。
- `src/main/scheduler/ScheduledTaskRepository.ts:246` — 空 catch 只有 `// fall through`，已 baseline 到 `.arch-guard/baseline.json`。

### 执法缺口

- `require-error-logging` + `.arch-guard/baseline.json` 棘轮 + 77 `silent-catch-ok` 标注挡住净新 catch 吞异常，但**两洞**：(a) 守卫把 logging 当「handled」→ 115 只 log 项自由通过；(b) 守卫只走 `ts.CatchClause` **不走 `.catch()` 调用**→ 167 空 promise catch 完全无治理。
- 构建产物 ③ 是干净孤立簇（其余 `packages/*/src` 与 `src/` 零 tracked 产物）；5 个手写 ambient `.d.ts`（`velaros-globals.d.ts` 等）合法，**不许扫**。
- **最少覆盖债**：312 吞异常面（①）与 979 死导出面（④）**无任何现有 backlog 任务专门覆盖**（#12 覆盖 ③，#13/#14/#16 覆盖 ② 的 cast/nullish 面）。

### 分波建议（4 波）

- **W1（机械零风险）**：`git-rm` 134 陈旧产物 + 修 gitignore/tsconfig（= 任务 #12）。
- **W2（死代码）**：删 5-6 整文件死 + 112 真未引用导出（先清 `src/main/tools/collections` 的 zod Input-type 簇，一次性移除），再 lint 辅助把 867 过度导出降为 file-local。
- **W3（错误处理）**：分诊 167 promise `.catch` + 115 只 log catch，逐点定 rethrow / Result / 标注；扩 `require-error-logging` 走 `.catch()` 并标记 log-only-swallow，冻结计数。
- **W4（防御/宪章）**：在既有 §12.5/§12.6 检查下烧掉 baseline 的 `?? undefined`(~28) / `as unknown as`(41) / `X && X.`(73)；6 处双判空可去优先级。

---

## 6. 数字看板（机械追踪基线表）

> **本节路径口径**：所有 `file:line` 里的 `src/**` 按**批 0b 平移前**的旧布局读——现行位置是
> `apps/desktop/src/**`；`packages/*` 已换算到 `../VelarOS-Platform/packages/**`。对照表见
> [ecosystem-repo-topology.md §2](./ecosystem-repo-topology.md)。行号是 2026-07-23 快照期行号，未重新核算。

以下为**可机械复算**的基线值（复现命令见表末）。**卫生波每完成一批，此表数字更新一次，只准降。** 无棘轮项标注「⚠ 无门」——那是可涨的裸面，清理前须先补基线/立门（详见各类执法缺口）。

> **立门批次 · 2026-07-23**（`packages/arch-guard-velaros` 新增/改造，仅立门不清存量）：四个裸面已从「⚠ 无门」转「✅ 已立门」——`as unknown as`（error）、`?? undefined`（error）、`\| undefined`（warn 计数）、吞异常空 `catch`/`.catch()`（warn 计数）、一行转发（info→warn 提牙）。存量逐条冻结进共享 fingerprint 基线 `.arch-guard/baseline.json`（版本 1，316 条，只含这 5 个 check），新增即被拦（error 面硬红、warn 面 CI 日志可见）。看板基线数字为普查口径存量，各门实际冻结条数见对应行注解（口径差异因 AST 精确检测 vs 普查 grep 而略有出入）。

> **卫生批 · 2026-07-24（#13/#14/#17 自由区切片，棘轮只降）**：自由区消除 9 处 `as unknown as`（`ExecutionCoordinator` 4→走 `asRecord` 边界守卫 / `ProviderScriptRegistry` 3→走新增 `isProviderScriptDefinitionShape` 结构守卫 / `ForgivingSchema` 2→zod 类型自洽直接删，非 kit 本质需要）；清 2 处 `toNullable(x) ?? undefined` 往返（`AgentModelResolver`，消费方收 `LooseOptional` 且下游 null/undefined 无别，统一到 null 缺席）；`normalizeText` 定义 8→6（hooks 版并入核心单源 `readStringScalar`、memory 版更名 `normalizeEvidenceText` 消同名异义；`browser-runtime`/`BrowserLoginDetection` 两处系页面 `evaluate` 字符串片段，跨 Node 边界不可收敛，保留）；`toPositiveInteger` model-runtime 双义收敛单源（`ProviderScriptRegistry` 导出，返回 `Nullable<number>`，`ContextWindow` 侧改引用）；34 处自由区静默吞错（6 空 `catch{}` + 28 空 `.catch(()=>{})`）补 `silent-catch-ok` 注解——全为 best-effort 清理 / 串行写队列链 / 通知失败路径，逐个判定无行为变化。（agent-runtime / tools / renderer 聊天子树 / conversation-ui / componentLibrary 为并行领地，未触碰。）

| 指标                                                                                              |         基线（2026-07-23） | 宪章       | 棘轮/门                                                                                                                                                                                                                   | 波次        |
| ------------------------------------------------------------------------------------------------- | -------------------------: | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `as unknown as`（代码，剥字符串/注释）                                                            |                         31 | §12.5      | ✅ 已立门 **error**（`velaros/code-style/forbid-double-cast-bridge`，AST 覆盖 `unknown`/`any` 两种跳板，新增即红；07-24 自由区批消 9→31，live baseline 随抽取工作流并行下探）                                             | #13-W1      |
| bare `as` 断言                                                                                    |                       1511 | §12.5      | ⚠ 无门                                                                                                                                                                                                                    | #13-W3      |
| 决策堆 `.role` 判定点                                                                             |                        102 | §12.5      | 部分（`forbidRawRuntimeTypeGuards` 不覆盖 discriminant 链）                                                                                                                                                               | #13-W2      |
| 决策堆 `.status` 判定点                                                                           |                        305 | §12.5      | 同上                                                                                                                                                                                                                      | #13-W2      |
| 决策堆 `.type` 判定点                                                                             |                        299 | §12.5      | 同上                                                                                                                                                                                                                      | #13-W2      |
| 决策堆 `.kind` 判定点                                                                             |                        411 | §12.5      | 同上                                                                                                                                                                                                                      | #13-W2      |
| local 箭头转发盲区                                                                                |                         29 | §12.5      | ✅ 已立门 **warn**（`forbidTrivialFunctionWrapper` 提牙 info→warn，覆盖面扩到 local const 箭头；现有守卫下 baseline 4 条，边界薄封装仍保守跳过）                                                                          | #13-W4      |
| 内联 `?? undefined` 真违规                                                                        |                         23 | §12.6      | ✅ 已立门 **error**（`velaros/code-style/forbid-undefined-coalescing`，AST，新增即红；07-24 清 AgentModelResolver 2 处 `toNullable ?? undefined` 往返→23。churn 的 warn nudge 并存不冲突）                                | #14-W3      |
| 值位 `\| undefined` 声明                                                                          |                        134 | §12.6      | ✅ 已立门 **warn**（`velaros/code-style/forbid-explicit-undefined-union`，非可选 prop/param 声明位口径；baseline 155 条计数棘轮）                                                                                         | #14-W4      |
| 重名转换器（≥2 定义）                                                                             |                         43 | §12.7      | 无（07-24 `toPositiveInteger` model-runtime 双义收敛单源→43）                                                                                                                                                             | #14-W2      |
| `normalizeText` 定义数                                                                            |                          6 | §12.7      | 无（07-24 hooks→`readStringScalar` 单源、memory→`normalizeEvidenceText` 更名，8→6；余 6 = agent-runtime×2 在飞 + workbench×1 批5 + 页面 eval 片段×2 不可收敛 + 兜底）                                                     | #14-W2      |
| `toNullable` 调用总数                                                                             |                        975 | §12.6      | 信号（约定分裂）                                                                                                                                                                                                          | #14         |
| `toOptional` 调用总数                                                                             |                        174 | §12.6      | 信号                                                                                                                                                                                                                      | #14         |
| 形态名文件                                                                                        |                         35 | §12.7      | 无                                                                                                                                                                                                                        | #14         |
| 确认杂物箱文件                                                                                    |                          8 | §12.7      | 无                                                                                                                                                                                                                        | #14         |
| 巨型文件 >1000L（排生成/i18n）                                                                    |                         47 | §12.7      | 无                                                                                                                                                                                                                        | #14         |
| **arch-guard 违规总数**                                                                           |   **1038**（0E/864W/174I） | §12.8      | 棘轮仅拦 error（warn/info 可涨，已 1037→1038）                                                                                                                                                                            | #15         |
| ├ require-chinese-comments (info)                                                                 |                        148 | §12.8      | info                                                                                                                                                                                                                      | #15         |
| ├ forbid-redundant-strict-literal-comparison                                                      |                        136 | §12.8      | warn                                                                                                                                                                                                                      | #15-W1      |
| ├ forbid-raw-runtime-type-guards                                                                  |                        125 | §12.5/8    | warn                                                                                                                                                                                                                      | #15-W1      |
| ├ forbid-nullish-churn                                                                            |                        122 | §12.6      | warn                                                                                                                                                                                                                      | #15-W1      |
| ├ prefer-loose-optional                                                                           |                        118 | §12.8      | warn                                                                                                                                                                                                                      | #15-W2      |
| ├ require-error-logging                                                                           |                        102 | —          | warn（不走 `.catch()`）                                                                                                                                                                                                   | #15-W2      |
| ├ prefer-emptiness-helpers                                                                        |                         83 | §12.8      | warn                                                                                                                                                                                                                      | #15-W2      |
| ├ duplication/cross-file                                                                          |                         41 | §12.8      | warn                                                                                                                                                                                                                      | #15-W4      |
| ├ 其余 6 规则（table-branching/raw-timers/is-present/canonical-coercion/single-property-spread…） |                         88 | §12.8      | warn/info                                                                                                                                                                                                                 | #15         |
| └ **object-assembly（大对象检测器）**                                                             |                      **0** | §12.8      | ⚠ fire 0 = 结构债对棘轮隐形                                                                                                                                                                                               | #15-W3 人工 |
| 吞异常点（catch + promise）                                                                       |                        278 | —          | ✅ 已立门 **warn**（`velaros/code-style/forbid-swallowed-errors`：空 `catch {}` + 空 `.catch(() => {})`，补上 `require-error-logging` 不走 `.catch()` 的洞；复用 silent-catch-ok 豁免；07-24 自由区 34 处补注解 312→278） | 未排        |
| 死导出候选                                                                                        | 979（112 真死 + 867 过度） | —          | 无                                                                                                                                                                                                                        | 未排        |
| 整文件死                                                                                          |                6（5 确认） | —          | 无                                                                                                                                                                                                                        | 未排        |
| 陈旧构建产物（tracked）                                                                           |                        134 | —          | 无（应 gitignore）                                                                                                                                                                                                        | #12         |
| @deprecated 产品标记                                                                              |                         15 | —          | 无                                                                                                                                                                                                                        | 随迁移消    |
| architecture-boundary-checks ×7                                                                   |                  全绿（0） | §12 迁移门 | 棘轮                                                                                                                                                                                                                      | 保持        |
| legacy-checks ×5（source/ipc/registries/pkg）                                                     |                  全绿（0） | —          | 棘轮                                                                                                                                                                                                                      | 保持        |

**复现命令（只读）**：`node scripts/package-scripts/run.mjs check:architecture`（全量）/ `:list`（列检查）/ `:verify`（一行总结）。仓库根 = `/Users/mac/WebstormProjects/VelarOS-Desktop`。全量输出快照存 `scratchpad/arch-full.txt`（1292 行）。

---

## 7. 新增代码免疫声明

> **本节路径口径**：所有 `file:line` 里的 `src/**` 按**批 0b 平移前**的旧布局读——现行位置是
> `apps/desktop/src/**`；`packages/*` 已换算到 `../VelarOS-Platform/packages/**`。对照表见
> [ecosystem-repo-topology.md §2](./ecosystem-repo-topology.md)。行号是 2026-07-23 快照期行号，未重新核算。

**宪章 §12「命名与包组织原则」八条法已于 2026-07-23 生效**（一包一义 / 组合式装配 / 门面收口 / 类型朴素 / 边界收敛类型 / 缺席值单一 / 文件按域组织 / 对象与状态纪律）。

- **以上五路普查的全部数字，均为八条法生效前的存量。** 本文是存量地图，不是新代码许可证。
- **新代码的免疫由机械门承担，不靠人格权威**（宪章 §10「机械门替代人格权威」原则）：
  - 净新违规由 **arch-guard 棘轮**拦截（数值基线只降不升）——已生效面：architecture-boundary ×7、legacy ×5、`require-error-logging` + `.arch-guard/baseline.json`、`forbidRawRuntimeTypeGuards`(error)、四条缺席值 error 级检查。
  - ~~契约/schema 完整性由 `check:schemas` 保形快照拦截~~ —— **该门已于 2026-07-24 随拆仓整链退役**（`scripts/package-scripts/full-root-scripts.mjs`），schema 保形快照改由 Platform 单仓各包自持；本仓这一层免疫**当前缺席**。
  - 当时行为契约由 **agent-lab 六套件 + friction 门**锁定；该做法已于 2026-08-02 被真实任务审计与按需单案例复跑取代。
- **免疫的已知缺口（本图的行动前提）**：以下裸面**当前无棘轮**，新代码可绕过八条法悄悄增长，必须在对应卫生波**先立门再清存量**——
  1. `as unknown as` / bare `as`：§12.5 零容忍却零执法（波 #13-W1 先补 error 级 check）。
  2. `?? undefined` / `| undefined`：四检查在册但无 fingerprint 基线（波 #14 前置补基线）。
  3. 结构性大对象：`object-assembly` fire 0 + `UseChatReturn` 逃过命名启发式（波 #15 靠人工评审 + 补检查覆盖）。
  4. 吞异常 / 死导出：`require-error-logging` 不走 `.catch()`、把 logging 当 handled（未排面，需扩守卫）。
- **每完成一波卫生清扫，§6 数字看板对应行更新一次，只准降；同时把该面的裸门补成棘轮**——从此该类新债由机器拦，不再回潮。

> 五路粗和 4419 是**异构单位的原始总量**，非去重后的独立债务面：`as unknown as`（40/41）在类别一与五各计一次；类别四的 arch-guard 聚合 1038 含 `forbid-raw-runtime-type-guards`/`forbid-nullish-churn` 与类别一/二概念重叠；决策堆判定点（role 102 / status 305 / type 299 / kind 411 = 1117）按判定点数另计量、不并入类别一的 1551 脊柱。跨波对账以 §6 各行独立基线为准，不以 4419 为准。
