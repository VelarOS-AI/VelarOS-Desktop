# VelarOS 包抽取地图（Package Extraction Map）

> **地位声明**：本文是「全仓价值代码怎么重构成新包入库、按什么顺序抽、每包 intake 扫到什么标准」的执行落地图，
> 由四路价值普查（apps/desktop/src/main 执行心脏 / apps/desktop/src/main 服务环 / apps/desktop/src/renderer 聊天渲染域 / 既有 packages 九条法体检）
> 汇总而成。它把 [kernel-contract.md](./kernel-contract.md) §14「抽取即清扫」主策略从原则落成**包清单 + 分批工单 +
> 每包 intake 范围**。任何并行实例在「某代码归哪个包、先抽哪个、intake 要扫到哪」发生分歧时以本文为准；本文未
> 覆盖的新归属须先并入本文再落地。
>
> **分工互引**：内核横向边界（什么进核 / 契约形状 / 冻结区）以 [kernel-contract.md](./kernel-contract.md) 为准；
> 物理拓扑（终局分仓 / 孵化簇 / 拆仓触发 T1–T4 / 四工作流 WS1–WS4）以 [ecosystem-repo-topology.md](./ecosystem-repo-topology.md)
> 为准；存量债务热区与数字看板以 [debt-census-2026-07.md](./debt-census-2026-07.md) 为活账本；贡献点/mod 分发以
> [mod-architecture-blueprint.md](./mod-architecture-blueprint.md) 为准。四者冲突时，边界判决以宪章为准、拆序节奏以拓扑
> 为准、本文只做**执行落地**不新立判决。

---

## 一、总图：目标包清单

**判据速记**：价值单元 = 职责一句话说清的连贯域 → 重构入包；胶水 = Electron 装配 / transport 绑定 / 窗口管理 →
留 `src/`（终态即 apps/desktop 参考产品）；污染 = 非价值非必要胶水 → 零清扫、随壳摘除或即删。

**决定性结构判断**（普查一实锤）：`apps/desktop/src/main` 三大执行目录**不是「待抽取的核」**——核（执行原语：ExecutionStore /
Records / Interactions / StateMachine / KernelSessionController / StreamLoop / ToolRegistryHelper /
SubAgentSessionStore / ContextAttentionSessionRegistry）**已在 `@velaros/agent-runtime`（零 Electron，215 文件已验证；
该包已随拆仓迁出至 kernel 仓 `../velaros-kernel/packages/agent-runtime`）**。
`apps/desktop/src/main` 的 agent/ + execution/ + tools/ + chat 协调件是**宿主组装层**——把 kernel 原语接到 Desktop 具体服务。
因此约九成价值单元的归宿 = **并入 `@velaros/kernel`（agent-runtime 改名）的 Ring 1 官方模块**，而非从零起净新包；
真正的净新包集中在协议 / 数据基座 / host 命令面 / 工具库 / 渲染门面 / 记忆派生层。

Electron 耦合级：**无**（grep 零 electron）／**可注入**（仅 `type` 透传或已藏端口后，本体不调 Electron API）／
**硬**（急切 import + 值调用，随壳）。

### 1. Kernel 簇（终局 `velaros-kernel` 仓）

| 包                              | 职责（一句话）                                                                                                         | 来源                                                                                             | 依赖边                                                                | Electron                            | 形态                          |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- | ----------------------------------- | ----------------------------- |
| **`@velaros/kernel`**           | agent 循环 + 六动词会话控制 + 执行三件套 + 上下文治理，多 host 消费的执行/会话两层栈组合包                             | `agent-runtime` **改名** + 吸收 apps/desktop/src/main 执行心脏九装配件                           | core / model-runtime / kernel-protocol / workspace / memory(仅三端口) | 无                                  | 既有·改名+吸收                |
| **`@velaros/kernel-protocol`**  | transport 无关的版本化协议形状（执行信封/租约/握手/会话 entry/message/schema-snapshot），只承载协议形状                | 新架构包（WS1 #6 在飞，dir 已建）                                                                | zod                                                                   | 无                                  | 净新·门面                     |
| **`@velaros/kernel-data`**      | host 无关持久化基座：SQLite 单连接 + schema 迁移 + 数据根 resolver + 单写者锁 + config 归一化 + session-store 落盘底座 | `storage/core` + `storage/migrations` + `config/` + `storage/chat` 三 store                      | core / better-sqlite3 / DataRootResolver 端口                         | 可注入（app.getPath→端口）          | 净新·原子                     |
| **`@velaros/kernel-host`**      | 回环 HTTP/SSE 命令面（velaros serve）+ CLI serve/run/chat 子命令拼装                                                   | `hooks/` HTTP 面 + `@velaros/cli`（已迁出至 kernel 仓 `../velaros-kernel/packages/cli`）**并入** | core / kernel / AuthGatePort                                          | 可注入（webContents 握手=胶水剥离） | 净新·原子（吞并 cli）         |
| **`@velaros/cli-connectors`**   | 声明式外部 CLI（gh/lark-cli/gog）接入：argv 直传 + 真实 PATH + 执行期探针自愈，每 CLI→native 工具 merge builtin        | `agent/connectors/cli/` 全套                                                                     | core / kernel 工具契约入口                                            | 无                                  | 净新·原子（Ring2/mod 候选）   |
| **`@velaros/core`**             | 全簇共享原语（ForgivingSchema 七原语 / tool-contract / logger / chat-stream / 边界守卫）                               | 既有                                                                                             | zod                                                                   | 无                                  | 既有·达标（内部拆 system.ts） |
| **`@velaros/model-runtime`**    | ModelProvider 适配器族（Anthropic/DeepSeek/Google/AI-SDK + 解析/请求策略），ModelPort 姊妹库                           | 既有                                                                                             | core / ai-sdk                                                         | 无                                  | 既有·达标                     |
| **`@velaros/workspace`**        | 工作区文件事务内核（编辑/patch/search/mcp/preset/audit），ws_edit 单入口                                               | 既有                                                                                             | core                                                                  | 无                                  | 既有·达标（拆 common.ts）     |
| **`@velaros/system-tools`**     | 系统工具族（project-context / dev-environment / global-search / system-overview）                                      | 既有                                                                                             | core                                                                  | 无                                  | 既有·达标（拆 Helpers.ts）    |
| **`@velaros/office-tools`**     | Office 工具族（markitdown 自带 venv，按需下载）                                                                        | 既有                                                                                             | core                                                                  | 无                                  | 既有·达标                     |
| **`@velaros/computer-tools`**   | 桌面控制工具契约面（门面 3 导出样板）                                                                                  | 既有                                                                                             | core                                                                  | 无                                  | 既有·达标                     |
| **`@velaros/computer-runtime`** | 桌面控制运行时（按需插件形态，镜像 markitdown venv）                                                                   | 既有                                                                                             | core                                                                  | 无                                  | 既有·达标                     |

> **`@velaros/kernel` 吸收清单**（普查一，均为 Ring 0/1 装配件，**并入不新建**）：execution-session-runtime（托管执行生命周期）·
> kernel-session-controller-adapter（六动词宿主适配）· primary-agent-runner（主 Agent 运行器 1123L）· subagent-dispatch
> （子 Agent 派发 1959L，全仓最大文件）· prompt-context-assembly（系统提示词拼装）· context-retrieval-recall（压缩后按需召回）·
> governance-compaction（视图压缩+纯聊天+run-plan+turn-context 八源）· tool-dispatch-core（工具注册/签名/schema，Ring 0 执行原子）·
> skills-and-roles（文件式技能 + 角色域，Ring 1 扩展宿主）。**tool-context-assembler 拆两半**：审批策略（standard-open/风险 scope/
> 破坏性硬门）→ kernel Ring 1；40+ 字段 DI 接线 → 留 apps/desktop 胶水。**generic 工具库**（workspace/web/code ~百工具）→ kernel
> tools 原子（可被 web 桥/serve 消费）；**desktop-product 工具**（PetButler/UserActionCard/WorkbenchWorkspace/ScheduledTask，实测触及
> ctx.scheduling/ctx.workspaceCrew 宿主专属 API）→ 桌面产品工具 mod（见第四节）。

### 2. 记忆簇（终局 `velaros-memory` 仓，现随 kernel 发行，**重构 landing 前禁拆**）

| 包                                   | 职责（一句话）                                                                                          | 来源                                                                         | 依赖边                                     | Electron                        | 形态                        |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------- | --------------------------- |
| **`@velaros/memory`**                | 跨会话持久的记忆树引擎（Evidence 溯源 / Dream / TreeDiff 版本化投影 / 三端口），kernel 零 import 独立域 | 既有 memory **拆 knowledge 后**                                              | core / better-sqlite3 / ModelProvider 端口 | 无                              | 既有·瘦身（仅记忆树）       |
| **`@velaros/knowledge`**             | LanceDB 向量索引 + embedding 摄取的可选派生检索层（缺席降级 FTS），不进最小 kernel 分发                 | 从 memory `knowledge/` **劈出**                                              | core / @lancedb(optional peer) / memory    | 无                              | 净新·能力包                 |
| **`@velaros/memory-adapter-kernel`** | kernel↔memory 的三端口胶水：turn-context 源 + 工具注册 + capture 订阅 + Dream 调度                      | `memory/Service+Runtime+EvidenceBridge+TurnRecallCoordinator+DreamScheduler` | memory / kernel 三端口                     | 可注入（powerMonitor→IdlePort） | 净新·适配器（归记忆产品仓） |

### 3. 浏览器簇（终局 `velaros-browser` 仓，**先拆，技术风险最低**）

| 包                           | 职责（一句话）                                                                                | 来源                                                    | 依赖边                                            | Electron                   | 形态                              |
| ---------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------- | -------------------------- | --------------------------------- |
| **`@velaros/browser-core`**  | host 无关 CDP 驱动 + 脚本构建器 + launcher，配净新装配体 `CdpBrowserRuntime`，能力包 mod 分发 | `browser-runtime` **host 无关半壁 ~44 文件** + 净新装配 | browser-tools / kernel-protocol / playwright-core | 可注入（4 文件 type-only） | 净新·装配（拆自 browser-runtime） |
| **`@velaros/browser-tools`** | 浏览器工具族 + `BrowserToolContext.browser` 全仓唯一权威契约（门面 2 导出样板）               | 既有                                                    | core                                              | 无                         | 既有·达标                         |

### 4. 工作台簇（终局 `velaros-workbench` 仓）

| 包                       | 职责（一句话）                                                                    | 来源                          | 依赖边                              | Electron | 形态   |
| ------------------------ | --------------------------------------------------------------------------------- | ----------------------------- | ----------------------------------- | -------- | ------ |
| **`@velaros/workbench`** | 独立 IDE 产品（编辑器/git/运行控制台/AI 补全/行内评论/语言服务），Ring 2 卫星产品 | 已迁至 `../velaros-workbench` | react / ui / core / kernel-protocol | 无       | 已硬切 |

### 5. 渲染/UI（随 desktop 壳，但复用进新 UI）

| 包                             | 职责（一句话）                                                                                       | 来源                                             | 依赖边                                   | Electron               | 形态                          |
| ------------------------------ | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------- | ---------------------- | ----------------------------- |
| **`@velaros/conversation-ui`** | 聊天渲染门面（能力层 dispatcher + 域外貌卡），内含 stream/tool-render/blocks/cards/shell/i18n 六原子 | `apps/desktop/src/renderer` 聊天渲染半壁 ~16K 行 | ui / react / 注入端口(i18n+action+state) | 无（IPC 全反转为端口） | 净新·门面（六内部原子不预拆） |
| **`@velaros/ui`**              | 统一可组合组件库（能力层 headless + 外貌层固定形态），§12.9 UI 法条实施域                            | 既有                                             | react                                    | 无                     | 既有·达标                     |

### 6. 降级 / 胶水 / 工具（非门面价值单元，不入终局门面清单）

| 包                                               | 职责（一句话）                                                                     | 来源 | 依赖边          | Electron        | 形态                  |
| ------------------------------------------------ | ---------------------------------------------------------------------------------- | ---- | --------------- | --------------- | --------------------- |
| **`@velaros/ipc`**                               | 293 频道公开面收敛进 kernel-protocol 后，降级为 transport 适配层（频道数只降棘轮） | 既有 | kernel-protocol | 硬（transport） | 既有·降级             |
| **`@velaros/arch-guard-velaros` + `arch-guard`** | 簇边界棘轮 + 九条法执法机械门（机制非可发行产品）                                  | 既有 | —               | —               | 既有·工具（随仓保留） |
| **`@velaros/browser-composition`**               | renderer 端产品边界装配 Provider（组合胶水非原子价值）                             | 既有 | react           | —               | 既有·胶水             |

**总计**：既有 packages/* 目录 **19 个** → 12 达标直接保留（core / model-runtime / workspace / ui / browser-tools /
system-tools / office-tools / computer-tools / computer-runtime + arch-guard×2 + browser-composition）· 5 改造（`kernel` 改名+吸收 /
`memory` 拆 / `browser-runtime` 拆 / `workbench` 门面收口 / `ipc` 降级）· 1 溶解（`cli` 并入 kernel-host）· `kernel-protocol`（现存 dir，
按新架构包归净新计）。**净新包 8 个**：kernel-protocol · kernel-data · kernel-host · cli-connectors · knowledge · memory-adapter-kernel ·
browser-core · conversation-ui。**目标门面/原子包合计 23**（外加 desktop 参考产品壳 + arch-guard 工具链，不入门面清单）。

---

## 二、抽取顺序（依赖拓扑 × 风险分批）

分批依据：**拓扑地基先行 → 独立性极高的先抽（可并行）→ 会话簇最危险最后单独持有 → 治理簇滞后 → 卫星/mod 收尾**。
四工作流 WS1–WS4 唯一交点是协议包（拓扑 §七实证）；WS3 对 kernel 零 import 天然可完全异步。**每批 = 一个独占或
可并行的抽取工单**；并行标记见每批「并行性」。**合流铁律**：任何批进 main 合并点必过一次全量 friction，两批各自绿 ≠ 合起来绿。

### 批 0 · 地基层（**串行前置，基建簇独占，阻塞一切**）

- **内容**：① 目录重排镜像簇（`git mv` 整簇平移成终局仓界镜像，拓扑 §二）② 立四端口拔毒丸：DataRootResolver（--data-root >
  VELAROS_DATA_ROOT > 平台默认）/ DatabaseProvider（杀 `MemoryDatabaseProvider.getInstance()`）/ AuthGatePort（收 `cloudSessionAccess`
  concrete singleton）/ secure-storage 端口 ③ 数据根 lockfile + schema 版本门（覆盖 ConfigStore 读路径写盘的隐性写路径）
  ④ **check:schemas 改消费各包 dist bundle**（`tools/agent-lab/check-schemas.mjs` 现直 import 四包 src 深路径，拆仓即断——今天就会断的点）。
- **已完成部分**：毒丸 1（core/extensions 全局原型污染，#10）· 毒丸 2（ContextAttentionSessionRuntime 去全局，#8）· ApprovalPort 落地消灭
  `ctx.execution!`（#9）· src 陈旧构建产物清零（#12）。
- **前置**：无（自身即前置）。**并行性**：串行独占（依赖变更 = 基建簇例外事件，当代码评审）。
- **friction 门**：立门批不改行为，check 链绿即可；数据根锁需真机双开验证（#7）。

### 批 1 · WS1 执行层转正（**独立性极高，可与批 2/3/5 并行**）

- **目标包**：`@velaros/kernel-protocol`（协议形状六域）+ kernel `tool-dispatch-core` 原子（冻结 ToolContext 契约 v1 + per-host 投影协议）
  - external-agent 网页桥转正（手搓 `new ToolExecutor` → 官方执行层 API）+ 契约租约泛化进协议包。
- **前置**：批 0 端口就位。**并行性**：与批 2/3/5 并行（web 桥今天就绕开会话层活着，不动聊天链路）。
- **契约冻结点**：执行层信封 schema + 租约动词一旦 web 桥切换消费即冻结（v1）；check:schemas 保形基线随包产出。
- **friction 门**：check:schemas + 契约快照 diff（便宜门）。

### 批 2 · 干净独立原子（**可与批 1/3/5 并行**）

- **目标包**：`context-retrieval-recall`（并入 kernel，内聚度最高、职责一句话清）+ `@velaros/cli-connectors`（外耦几乎零，barrel 干净）
  - generic 工具库 intake（清 ~15 死 z.infer Input 类型 + 拆 KernelToolShared 1293L/Categories 2123L 杂物箱）。
- **前置**：批 0 存储端口（context-retrieval 需 SessionStorePort 子接口）；cli-connectors 需 kernel 工具契约入口（跟随批 1 冻结）。
- **并行性**：与批 1/3/5 并行（三块粘合面窄，可较早异步推进）。
- **friction 门**：check + 召回相关旅程轮次。

### 批 3 · T1 浏览器仓（**先拆，可与批 1/2/5 并行**）

- **目标包**：`@velaros/browser-core`（host 无关 CDP 半壁 + 净新 `CdpBrowserRuntime` 装配体）；Electron 半壁四引擎（ElectronBrowserRuntime /
  Interaction / Screenshot / PageData）**剥离 → apps/desktop**（硬 electron 值调用 nativeImage/net.fetch/BrowserWindow）。
- **前置**：批 1 kernel-protocol（browser-core 只准依赖 kernel-protocol + browser-tools 契约）。
- **并行性**：独立簇，可与 WS1/渲染并行。**触发 T1**：`CdpBrowserRuntime` 无 Electron node 进程跑通 browser 旅程电池 + arch-guard 零违规
  ≥2 周 + 裸 `node require('@velaros/browser-core')` 不炸 + dry-run 双包过。
- **friction 门**：browser 旅程电池 + check:schemas 消费 dist。

### 批 4 · WS3 记忆簇（**独立性最高，但 P0 砖化门禁 gate**）

- **目标包**：`@velaros/knowledge`（从 memory 劈出）+ `@velaros/memory-adapter-kernel`（三端口胶水，归记忆产品仓）+ memory 瘦身（index 13 导出混两域拆开）。
- **前置铁律**：**先修 memory-tree P0（stable_key 碰撞砖化）+ 落第六轮模型重构，再谈拆仓**（拓扑 T-memory 禁拆条件）。#21 WS3-Step0 边界宣告
  （三端口纪律 + arch-guard 零 import 棘轮）**现在就做**——立边界不立公开 API。
- **并行性**：粘合仅 ~20 行 Composition，唯一可完全异步推进；合流 friction 极少触发。
- **friction 门**：memory 电池 + check（便宜门）。

### 批 5 · conversation-ui 渲染门面（**绞杀者 5 步，可与批 1/2/3 并行，i18n 端口贯穿**）

- **目标包**：`@velaros/conversation-ui`（六内部原子，先做包内目录模块不预拆）。**抽序**（每步 friction 绿）：
  1. `conversation-stream`（React-free、零耦合、最先独立）→ 2) `tool-render`（面大零 electron/零 store，冻结 registry seam，移出 debug/ 正名）
     → 3) `conversation-cards`（**IPC 反转集中在此**，5 处 rendererIpc 站点 → 注入 action 端口）→ 4) `conversation-blocks`（**解命令式
     translateMessage 硬阻塞**）→ 5) `conversation-shell`（集成点最多，最后收口，ChatConversationState 契约冻结即切）。
- **前置**：批 0（i18n/action 注入端口模板，镜像 @velaros/ui UiLocalizationProvider）；#22 聊天组件图鉴（形态封闭审查互证）。
- **并行性**：renderer 侧独立，与后端 WS1/WS3 并行。**主题注入零工作**（9/9 CSS module 已走 var(--…) 设计令牌）。
- **friction 门**：渲染测试 + chat-stream-serial-rendering 铁律不回归。

### 批 6 · WS2 会话权威搬迁（**最危险，最强实例单独持有，串行，滞后批 1 契约冻结**）

- **目标包/单元**：kernel `execution-session-runtime` + `primary-agent-runner` + `subagent-dispatch` + `kernel-session-controller-adapter`
  - `session-store` 权威（renderer→SessionStore 单一权威）。
- **前置**：批 1 会话层动词冻结 + 批 0 数据根锁。**并行性**：**不可并行**（renderer/SessionManager 双写 = 数据损坏窗口；由最强实例单独持有别拆给两人）。
- **切换纪律**：**影子双跑 diff 一致才切写**；孤儿自愈（`repairHistoryStructureForProvider`）等价物**必须先在新权威侧长出**；回旋镖拆除
  （`Chat_SaveSessionState` 物理删 + `ChatSendRequest` 不再携全量 messages[] + send_task 不再经 BrowserWindow）。
- **friction 门**：chaos 电池（4 次 mid-tool-call 中止 0 brick）每步必过。

### 批 7 · WS4 治理模块化（**滞后 WS1 约一个契约周期**）

- **目标包/单元**：kernel `governance-compaction`（ProviderRequestCompiler 1072L 单体拆 Ring 0 地板 + Ring 1 六 stage）+ prompt-context-assembly
  收尾 + `CompactionEntry` 数据契约进协议包 + turn-context 八源作可插拔 source 注册。
- **前置**：批 1 kernel-protocol v0 出（要协议包出 CompactionEntry 才能挂）。**并行性**：与批 6 并行但错峰（治理不是安全层，可旁路压缩/注意力路由）。
- **常数铁律**：治理窗口 min(模型窗口,200K) / handoff 阈值 35 / 压缩水位 80·50（16 check）/ 租约 10min·6 轮 **原样搬并在电池断言锁死，禁顺手重估**。
- **friction 门**：context 电池 20min。

### 批 8 · 卫星 / mod（**Ring1/Ring2 装配件，可并行**）

- **目标**：`scheduler`（loop 触发出核，Ring1/2 或 mod 候选，AgentTaskRunner 改消费 kernel runTurn）+ mod-loader（`resources/` 安装器下沉 kernel，
  补 Ed25519 签名 + 版本化寻址 + 闭集开放化）+ `skills-and-roles`（Ring 1 扩展宿主）+ **pet 桌宠 mod**（Ring3 产品特性，消费 kernel）+
  **desktop-product 工具 mod**（PetButler/UserActionCard/ScheduledTask/WorkbenchWorkspace）。
- **前置**：批 6 会话层 runTurn 动词。**并行性**：装配件之间可并行；scheduler 表混在共享 Migration001 需先切表归属。
- **friction 门**：各自旅程轮次 + check。

### 批 9 · T3 工作台仓（**可并行**）

- **状态**：已完成 sibling 仓 `../velaros-workbench` 单源硬切；Desktop 不再包含或消费产品包。
- **持续门**：Workbench 独立 check/build/package smoke；后续补编辑+运行+AI 补全连接 Kernel
  service 的跨仓旅程。

### 批 10 · T4 desktop 残余收尾（**最后，串行**）

- T1–T3 全完成后，根仓即 desktop 仓；污染区整体摘除、改名收尾（见第四节）。无独立触发条件。

**并行图速览**：批 0（串行地基）→ ｛批 1 ∥ 批 2 ∥ 批 3 ∥ 批 5｝并行 + ｛批 4 gated 异步｝→ 批 6（串行独占，滞后批 1）+ 批 7（滞后 WS1）→
批 8 ∥ 批 9 → 批 10。

---

## 三、每包 intake 清扫标准（九条法 + 债务热区）

**跨界必过的九条法**（宪章 §12，每包 intake 逐条过；脏代码进不了包）：

1. **一包一义**：一个包只承载一个概念，包名与概念一一对应；禁同名异义与一包多义。落点：memory 拆 knowledge；kernel 四义撞名正名
   （`agent-runtime/src/kernel/`→`session-controller/`，其余三处各改）；memory 三义撞名（memory-tree / ContextMemory*→ContextWorkingSet* / agent/memory 判删）。
2. **组合式装配**：原子包各持单一职责，组合包（`@velaros/kernel`）只做组装/再导出/默认接线，**不含业务逻辑**；分层靠依赖方向强制，arch-guard 锁方向。
   **原子提取判据**：出现不需其兄弟的独立消费者才成包（web 桥之于执行原子即先例），否则先做包内目录模块不预拆。
3. **门面收口**：对外只保留少数门面（kernel / kernel-protocol / memory / 浏览器能力包 / ui / conversation-ui / workbench 量级）；内部原子禁外部直依
   （arch-guard + publishConfig 双锁），semver 只压门面。
4. **类型朴素**：TS 不去除（无单测层下的唯一静态防线）；禁类型体操，推断能兜的不写注解，写不出朴素类型 = 设计有问题改设计。
5. **边界收敛类型**：unknown/外来数据只在边界解析一次（zod/ForgivingSchema/共享守卫），解析器与类型同居单源，禁内联判定堆；`as unknown as` **全仓禁绝**。
6. **缺席值单一**：值的缺席只用 `null`（`Nullable<T>`）；`?? undefined` **全仓禁绝**，undefined→null 归一化只在边界一次（`toNullable`）。
7. **文件按域组织**：类型/常量/函数住所属域文件，禁杂物箱（无主题 types.ts/utils.ts/Helpers.ts）；域契约文件合法（判据「一个主题」非文件名）；
   文件内固定次序 imports→类型→常量→主导出→私有辅助；两表示间最多一个转换器且与目标类型同居。
8. **对象与状态纪律**：对象按域分片不按时间生长；状态单一所有者，组件接收按域投影非整桶透传（穿传超两层=放错家）；禁重复状态（能派生的一律派生）。
9. **组件形态封闭**（UI 法条，实施域 = ui + conversation-ui）：不搞通用只做统一可组合；不开 className/style 逃生口；能力层/外貌层分立，
   单点特殊 = 消费方本地写外貌+复用能力层，禁回灌；tone/主题走 CSS 变量单源。

**守护铁律**（§10，凌驾清扫）：**校准常数原样搬、禁顺手重估**；**friction 门搬前搬后皆绿**；**故障抗体新权威侧先长等价物才许拆旧的**。

### 各域债务热区（intake 时逐一处理，对应 debt-census 波次）

| 域 / 目标包            | 债务热区（file:line 级）                                                                                                                                                                                                                                                       | 条款      | 折叠波      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | ----------- |
| kernel 执行链          | `chat/ExecutionCoordinator.ts:315/407/432/437`（4× `as unknown as Record` 信任区双 cast）· `execution/Solo.ts:137/151/158/167`（4× WorkspaceCrew erase-then-reshape）· `RunContext.ts:131/277`（2× `toolContext.execution!` §11 点名）· `KernelSessionBridge.ts:257`（as any） | §12.5     | #13         |
| kernel 巨型文件        | `SubAgentDispatcher.ts`（1959L 全仓最大，按域拆派发/并发闸/relay/结果格式化/进度）· `AgentRunner.ts`（1123L 按域拆 crew/goal/编码/loop）· `sanitize.ts` 40 bare as 中仅 2 双 cast 真债                                                                                         | §12.7/8   | #14         |
| core                   | `types/system.ts`（3009L/408 导出/~20 域 god 文件，按域拆 provider/agent-role/browser/notification/speech/git）· 连带 system.d.ts 2601L + barrel 1487L                                                                                                                         | §12.7     | #14-W1      |
| model-runtime          | `ProviderScriptRegistry.ts:481/494/497`（3× `as unknown as ProviderScriptDefinition` 应走 zod）· `AgentModelResolver.ts:312/443`（`toNullable ?? undefined` 往返）· toPositiveInteger 同包两义                                                                                 | §12.5/6   | #13/#14     |
| workspace              | `types/common.ts`（65L 六域杂物箱）· `storage/commands/Helpers.ts`（实为单 CommandHelper 类，命名误导改名）· `approval-context.ts` AsyncLocalStorage null 陷阱（§11，随 ApprovalPort 审计）                                                                                    | §12.7     | #14         |
| kernel-data            | `PathService.ts`（384L 杂物箱，路径方法归各域）· `StateStore.ts`(1607L)/`PayloadStore.ts`(906L)/`ActiveContextStore.ts`(874L) 内联 unknown→typed 判定堆散布                                                                                                                    | §12.5/7/8 | #13/#14/#15 |
| 工具库（kernel tools） | `collections/` ~15 死 z.infer Input 类型（ToolSpaceSchemas/ContextRetrieval 一次性清）· `KernelToolShared.ts`(1293L 8 主题)/`Categories.ts`(2123L 主导出埋@310) 杂物箱拆 · `AnyVelaTool = VelaTool<any>` 泛型逃逸收敛                                                          | §12.5/7   | #14/#17     |
| conversation-ui        | `chatContext.tsx` `UseChatReturn`（51 成员扁平总线，逃过 object-assembly 命名启发式）· `useStandaloneWorkbenchPageModel`(1192L)· `chatTypes.ts:524/526/562` activeSessionId↔activeFolderId 三名一物 · 满域 LooseOptional/Nullable 环境类型                                     | §12.6/8   | #15/#16     |
| conversation-blocks    | `messageBubbleRenderModel.ts:23` 模块级命令式 `translateMessage`（**抽包硬阻塞**，改注入解析器）· 9 CSS module 从平行树 `git mv` 回组件同居                                                                                                                                    | §12.6/7/9 | #14/#15     |
| scheduler 簇           | `ScheduledTaskRepository.ts`（32 违规，raw-type-guards 14 + nullish-churn 11，调度簇最密 60+）· ScheduleComputation/RuleGenerator 纯值直接抽                                                                                                                                   | §12.6/8   | #15         |
| browser-core           | `BrowserScreenshotEngine.ts` 39 违规 + core/BrowserLoginDetection 跨文件重复 39 抽共享 · CdpBrowserRuntime 净新装配体                                                                                                                                                          | §12.8     | #15-W4      |
| 防御面（未排）         | 312 吞异常点（167 空 promise `.catch` + 115 只 log）· 979 死导出候选（先清 tools/collections zod Input 簇）· `require-error-logging` 不走 `.catch()` 洞——**intake 时随包顺手清，扩守卫走 `.catch()`**                                                                          | §12.5     | #17（折叠） |

---

## 四、src/ 终态：胶水清单 与 污染区清单

### A. 胶水清单（**留 `src/` / apps/desktop，零 intake 清扫，随壳整体保留为参考产品**）

Electron 装配 / transport 绑定 / 窗口管理，**是价值单元接到具体宿主的薄边界**——不投入清扫，抽端口后 window 换不透明 handle：

- **执行/流 transport**：`execution/Runtime.ts`（BrowserWindow 广播 System_*Changed + dialog.showMessageBox + 系统通知，广播语义抽 transport 端口、dialog 经 ApprovalPort UI）·
  `chat/StreamBridge.ts`（SSE→IPC transport）· `chat/Service.ts`+`chat/Ipc.ts`（293 频道 IPC 门面，收敛进 kernel-protocol 动词后降 transport，handleSend 编排随会话簇上迁）。
- **各域 thin Ipc.ts**（统一最干净分离缝，BrowserWindow 广播 + ipcMain 注册零业务逻辑）：external-agent / scheduler / account / hooks / memory / config / skills / custom-agents / tools —— 全降 `ipc` 包 transport 适配层，频道数只降棘轮。
- **硬 Electron 宿主门**：`tools/computerUseReadiness.ts`（systemPreferences 桌面权限探测）· `resources/languageGrammarProtocol.ts`（velaros-grammar:// 特权 scheme 注册）·
  `hooks/VelarHookBridgeReady.ts` + capture_window/focus_session/show_browser_preview hook 适配器（窗口先行 mandate surface-scoped，headless 豁免）· pet 宠物窗 IPC（Pet_Chat/Pet_ChatReply）+ PetWindowStateStore。
- **host 执行环境**：`execution/sandbox/HostExecutionSandbox.ts`（node 级 spawn）· `NotificationPresentation.ts`（通知文案呈现）· 三个 safeStorage 凭据 store（已藏 CloudSecureStorageAdapter 端口后）。
- **装配胶水**：`bootstrap/Composition.ts`（1397L 全仓最大共改热点，拆 `composition/<domain>.ts` 每簇一文件）· `browser-composition` renderer Provider · workbench/src/composition。
- **store→props 投影装配器**：`features/chat/hooks/useChatPageSurface/*` 与 `useStandaloneWorkbenchPageModel` 里 build `ChatConversationState` 的代码（**抽包边界 = ChatConversationState 契约，包只吃投影后 props，绝不 reach chatStore**）。
- **rendererIpc 绑定本体**：goal 生命周期 / scheduler.createScheduledTask / app.openWorkbenchWindow / workspace.openPath+revealPath —— host 提供 ConversationActionPort 实现，包只声明端口。
- **Desktop 托管面**：`account/CloudAccountService.ts`（1031L Ring3 产品面，BYOK 免登录/登录解锁托管）· 宠物 headless 管家 + 主动陪伴（Ring3 产品，可打包 bundled mod 或随壳）。
- **browser-runtime Electron 半壁**：ElectronBrowserRuntime + Interaction/Screenshot/PageData 三引擎 + ElectronWebContents 驱动（4 文件急切 import electron 值调用）→ apps/desktop webview 内嵌浏览引擎。

**从胶水里抽出的三个复用缝**（端口化后进包，本体留壳）：AuthGatePort（`CloudSessionAccess` 423 门，headless/BYOK 供 always-allow-loopback）·
CloudEndpointResolver（Ed25519 manifest 验签，可复用 crypto 值）· secure-storage 端口（safeStorage 三 store 共用）。

### B. 污染区清单（**明确将删 / 零清扫摘除**）

**B-1 · 即删**（随会话权威搬迁 / 记忆重构 / 死文档同清，**整链拆除**）：

- **renderer 会话权威全套**：`ChatSendRequest` 全量 `messages[]` 契约 · hooks `send_task` 回旋镖（main→renderer→main 适配器，Composition.ts）·
  `useChatStreamingListen` pending 积压回放补丁链（在错误权威模型上打的补丁，权威搬家后整链拆除）——随批 6 WS2 死。
- **external-agent send_task 回旋镖**：SessionStore 成唯一权威后整链拆除（§11 处决清单）。
- **旧记忆模型死 DDL**：`storage/schema/MemoryTreeSchema.ts`(312L) + `Migration001Initial` 记忆表段 · `memory/src/memory/` 旧记录模型 DDL（curation/relevance/storage 判死刑）·
  `agent-runtime/src/agent/memory/` 编码记忆辅助器（557L §12 判删）——随批 4 第六轮五物理根 + DEK 三层落地删；死 DDL 不进协议包。
- **死文档**：`docs/web-agent-bridge.md` desktop-owned 双模式表（代码已死，`WebConversationSurfaceOwner='provider'` 独值）+ 插件端 `@deprecated conversation_message` 回滚保留段。
- **死 z.infer Input 类型簇**：tools/collections ~15 个（ToolSpaceSchemas/ContextRetrieval）· 6 整文件死（含 debug/ContextOSLiveDashboard.tsx / messageRenderFallback.utils.ts / chatSessionDelete.utils.ts）——随工具库/渲染 intake 一次清。

**B-2 · 零清扫壳残**（**非价值不 intake，随壳保留为 desktop 参考产品，终局被非 Desktop 产品超越时摘除**）：

- **非聊天 renderer 页面壳**：`apps/desktop/src/renderer/src/pages/**`（WorkbenchPage / MemoryPage / ArchivePage / PluginMarketplace / Settings / BrowserPage / Onboarding）·
  `features/chat/surfaces/**`（ChatConversationSurface / ChatSpaceSwitcher / ChatWorkspaceStageChrome ~4000 行 host 壳编排）· `crew-debug/` · `remote-session/` · composer 全族（输入域，非渲染域）· sidebar · App.tsx · RootRuntime · InviteGate。
- **main 宿主壳**：`apps/desktop/src/preload/**` · 窗口/托盘/updater/onboarding/pet 窗口管理。
- **口径**：§14「包外残留 = 污染区：不投入任何清扫」。B-2 不是「代码有错要删」，是「非价值代码不抽不扫」——它构成 apps/desktop 参考产品；`src/` 终态**只剩胶水（A）**，价值全在包里。

---

## 五、与既有任务的映射（#12–#22 折叠进抽取批次）

宪章 §14 裁决：**卫生波（原 #13/#14/#15/#17）不再全仓扫除，折叠为各包 intake 标准在抽取批次内执行**。地基/结构任务保留为独立批。

| 任务                                                          | 状态      | 折叠去向                        | 说明                                                                                                                      |
| ------------------------------------------------------------- | --------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **#12** 构建链去摩擦（清 src 陈旧构建产物）                   | ✅ 完成   | **批 0 地基**                   | dist 产物化前置；现 find 0，134 陈旧产物已清                                                                              |
| **#13** 类型收敛清扫（as 白名单守卫）                         | pending   | **各批 intake（§12.5）**        | 不再独立波；热区 ExecutionCoordinator/Solo/ProviderScriptRegistry → 批 6/批 1 intake，先补 error 级 `as unknown as` check |
| **#14** 缺席值统一 + 文件组织 + 转换器单源                    | pending   | **各批 intake（§12.6/7）**      | system.ts 拆 → core intake（批 0 贯穿）；normalizeText 8 定义收敛 → 批 1/批 4                                             |
| **#15** 状态单源 + 大对象分片（存活层+聊天渲染组件）          | pending   | **批 5 conversation-ui + 批 6** | UseChatReturn 拆切片 · activeSessionId↔activeFolderId 单源 · surfaceActiveFolderIds 退役                                  |
| **#16** 全局类型别名（Nullable/LooseOptional 环境类型面）     | pending   | **各批 intake（§12.6）**        | conversation-ui LooseOptional → 批 5；随缺席值统一一并做                                                                  |
| **#17** 吞异常 + 死导出清扫（存活层+聊天子树）                | pending   | **各批 intake（§12.5 防御面）** | tools/collections 死 z.infer 簇 → 批 2；扩 `require-error-logging` 走 `.catch()` 随包补                                   |
| **#18** 目录重排镜像簇（本地存档后独占窗口）                  | pending   | **批 0 地基**                   | `git mv` 整簇平移成终局仓界镜像（拓扑 §二）                                                                               |
| **#19** WS2 会话权威搬迁                                      | pending   | **批 6（串行，最强实例）**      | 影子双跑 diff 一致才切写                                                                                                  |
| **#20** WS4 治理模块化（Compiler 六 stage 拆 + 常数原样迁移） | pending   | **批 7（滞后 WS1）**            | CompactionEntry 进协议包，校准常数电池锁死                                                                                |
| **#21** WS3-Step0 记忆产品边界宣告                            | pending   | **批 4 前置 gate**              | 立三端口边界 + 零 import 棘轮，不含记忆树重建；**现在就做**                                                               |
| **#22** 聊天组件图鉴（全量组件×全状态 + 耦合审计）            | 🔄 进行中 | **支撑批 5**                    | 形态封闭审查互证（§12.9）：每卡 variant 闭集 / 无 className 逃生口，与本图划抽包线互证                                    |

**关键映射**：本任务 = **#23 包抽取地图**（本文）；下游 #24 prepack 拓扑统一驱动从真实依赖图派生，接批 0 dist 产物化。

---

## 六、"抽取即清扫" 守则

三条常设守则，一切抽取工单一律先过：

1. **脏代码不入包**：跨界即过九条法审查——存量债在 intake **一次清完再入包**，不带病搬迁；带 `as unknown as` / `?? undefined` /
   杂物箱 / 扁平总线的代码**进不了包边界**。intake 清扫是抽取的组成部分，不是抽完再补的第二趟。
2. **包外不清扫**：污染区（第四节 B）**零清扫投入**——不做全仓卫生波、不追 desktop 壳的存量债；`src/` 终态只剩胶水（A），
   价值全在包里；壳残（B-2）随 host 整体摘除或降为参考产品，谁也别去扫它。
3. **包内自治**：每包**自持职责单一（一包一义）+ 架构质量（arch-guard 簇边界棘轮，违规只降）+ 门面收口（外部禁直依内部原子）+
   单独维护（独立 semver 只压门面）**；跨簇只走 dist 产物 + 协议包版本，禁 src 深路径 import——包与包之间靠稳定信封互不踩踏。

**守则之上的三条不可逾越**（§10，抽取不得违反）：

- **常数原样搬**：治理窗口 min(模型窗口,200K) / handoff 35 / 压缩水位 80·50 / 租约 10min·6 轮 / 子 agent 并发上限 4 / ExecutionStore
  250ms 节流写盘 —— 只准被新实验推翻，不准被新架构删除，迁移时原样带走、禁顺手重估。
- **friction 前后皆绿**：任何一步搬迁，friction 门搬前搬后都必须绿；进 main 合并点必过一次全量 friction（45min），两批各自绿 ≠ 合起来绿。
- **故障抗体先长等价物**：`repairHistoryStructureForProvider` 孤儿自愈、Vite 陈旧 chunk 四层防御、搁浅种子竞态修复等——**新权威侧必须先长出等价物才许拆旧的**。

**三层机械门防踩踏**（不靠默契）：① `workstreams.json` 簇所有权对 `git diff --cached --name-only` 跑机械拦截（把 codex WIP 暂存坑变成机械红）·
② 每簇一个 `workbenchProductBoundary` 式 import 方向棘轮（数值基线只降不升）· ③ 跨簇消费只走 dist 产物 + 协议包版本。

---

## 落仓与互引

- 本文挂进 [docs/readme.md](./readme.md) 第 2 区块「技术与架构」，与 [kernel-contract.md](./kernel-contract.md)（边界）、
  [ecosystem-repo-topology.md](./ecosystem-repo-topology.md)（拓扑）、[debt-census-2026-07.md](./debt-census-2026-07.md)（债务活账本）互引。
- 宪章 §14 已声明「抽取地图见 `docs/package-extraction-map.md`」——本文即其落地，三文互引不互相推翻：边界判决以宪章为准、
  拆序节奏以拓扑为准、本文只做执行落地。
- 抽取批次推进时，**每批完成后更新 debt-census §6 数字看板对应行（只准降）**，并把该面的裸门补成棘轮——从此该类新债由机器拦、不再回潮。
