# Desktop 侧 Agent mod 接线（两级注册机的宿主面）

> 上游权威：[mod-architecture-blueprint.md](./mod-architecture-blueprint.md)（裁决 9 / §3.4 两级注册机 / §3.5 设置页即注册表 / §3.7 数据生命周期）；
> 领域主干落地形态见 VelarOS-Agent 仓 `docs/agent-mod-trunk.md`。本文只记 **Desktop 这一侧怎么接**。

> **2026-07-29 进程拓扑判决已于 P3b 落地**（判决与「为什么」见
> [kernel-contract.md §15](./kernel-contract.md#15-进程拓扑判决2026-07-29)，mod 侧影响见
> [mod-architecture-blueprint.md §八](./mod-architecture-blueprint.md#八v6-修订2026-07-29-进程拓扑判决)）。
> 本文已按新拓扑重写，四处旧接线**均已退役，代码里不复存在**：
>
> 1. **HostBridge（Unix socket）整链**：能力改**进程内装载**，桥连同 socket 文件、entry 探针一并删除。
> 2. **`hasCapability('velaros.agent')` 双执行路分叉**：**Solo 即唯一执行路**，保险删除。
> 3. **Kernel ModStore 的 `mods.*` RPC**：pack 发现 / 启停 / 安装 **收归本地 pack store**（单 owner）。
> 4. **「需要代码的能力走 Kernel sidecar + HostBridge」**：随 1/3 一并取代。
>
> 仍待后续批次的一项：`velaros.agent.mod.json` 折叠进**分节单文件 `velaros.mod.json`** 的 `agent` 节。
>
> 未点名部分（宿主自述九轴、未接线轴诊断、builtin 投影同一性探针、设置页四态）**继续有效**。

## 一、装配链（P3b 单进程形态）

```
Composition.createServiceBundle
  ├ new DesktopKernelRuntime()                     // 进程内 KernelModuleHost 门面；版本轴 .version
  ├ new DesktopAgentModRuntime({versions, reader}) // Loader 立即就位（seams/registry 可注入）
  ├ new DesktopAgentModPackStore()                 // 本地 pack 清单/启停/安装的单 owner
  ├ createExecutionRuntime(…, agentModRuntime.seams)
  │    ├ promptRegistry = createBuiltInPromptRegistry()   // 显式持有（等价原默认注册表）
  │    ├ new ContextBuilder(promptRegistry, undefined, seams)   // turn-context:assemble
  │    └ new ExecutionService(…, { seams })                     // session:start / session:end
  ├ kernelRuntime.registerModule(createDesktopModelKernelModule(modelAdapterRegistry))
  ├ kernelRuntime.registerModule(createDesktopBrowserKernelModule(browserRuntime))
  ├ agentModRuntime.bindSinks({ tools, promptSegments })   // 投影落点
  ├ kernelRuntime.registerModule(createAgentKernelModule({ runtime: DesktopAgentCapabilityRuntime }))
  └ new DesktopModService(agentModPackStore, agentModRuntime)  // 设置页门面

MainServices.warmup
  ├ kernelRuntime.start()            // 三个能力模块 activate → ready（失败只降级，不 brick）
  └ modService.assembleAgentAxis()   // packStore.list() → assembleAgentMods(loader 复用同一个)
```

三条要点：

- **进程内装栈，无桥无子进程**：能力经 `@velaros-ai/core/kernel` 的 module host 注册，消费方
  直取服务注册表（`getCapability(token)`）。曾经的 `velaros.model` / `velaros.browser`
  socket handler 本体原样搬进 `kernel/CapabilityModules.ts`，operation 名与入参形状逐字不变。
- **`velaros.agent` 能力仍在**：注入的实现就是本进程 `SoloExecutionService`。它服务的是「以 agent
  身份执行一次」的 mod 消费者；**聊天不走它**——聊天直连 Solo（§4）。
- **为什么 Loader 构造与装载分离**：拦截 seam 派发器必须在 `ContextBuilder` / `ExecutionService`
  构造**之前**就位，而 pack 清单要读盘才有。因此构造期建空 Loader，warmup 期把 pack 装进同一个
  Loader；`assembleAgentMods({ loader })` 支持这条路径，`activatePack()` 走同一入口做增量装载。

## 二、宿主自述（AgentModHostProfile）

| 字段 | 取值 | 来源 |
| --- | --- | --- |
| `hostId` / `shellId` | `desktop` | 常量 |
| `velarosVersion` | `DesktopKernelVersion`（Kernel module API 轴） | `kernel/Runtime.ts` |
| `agentApiVersion` | `DesktopAgentCapabilityApiVersion` | `kernel/Runtime.ts` |
| `shellVersion` | `app.getVersion()` | Electron |
| `supportedAxes` | 九轴全声明 | 见下 |
| `allowedTrustLevels` | 只 `bundled-official`（fail-closed） | 市场签名/local-dev 随各自里程碑开闸 |

**九轴全声明 vs 真接得住的轴**：声明全九轴是为了让随包内置 mod 保持 `active`（它贡献
tools / promptSegments / executionModes，少声明一轴它就变 `partial`，设置页会误报）。但 Desktop v1
真正接到 live 消费面的只有：

- `tools` → `ToolRegistry`（经 `tools/ModToolProvider.ts`，provider id `agent-mods`）；
- `promptSegments` → `PromptRegistry`（ContextBuilder 那一份）；
- `skills` → `AgentSkillRepository`（经 `agent/skills/ModSkillProvider.ts`，见 §八）；
- `subAgentTypes` → 子 agent 类型表（经 `agent/sub-agents/`，见 §九）；
- `hooks` → seam 派发器（已接线的调用点：`turn-context:assemble` / `session:*`；
  `tool-call:*` 的派发器尚未由 agent-runtime 的 loop 透传，属上游欠账）。

其余四轴（toolCategories / executionModes / spaces / turnContextSources）
外部 pack 贡献了也落不了地，因此**不静默吞**：装配层按 mod 记 `desktop.mod.axis-unrouted`
诊断并在设置页显示「未接线轴」。

**落点可以回诊断**：`DesktopAgentModSinks.skills` / `.subAgentTypes` 的返回值是一批 `AgentModDiagnostic`，由
`applyAxis` 并进 overview。理由是「轴接住了」不等于「每条贡献都落了地」——缺绑定、档位降级、
重名被盖住这些差额必须回到 mod 注册表页，否则 mod 作者只能靠猜。

## 三、内置行为零变化

随包 mod `velaros.agent.builtin` 恒加载，但它的三轴贡献 Desktop 早已直连消费
（`tools/collections/builtin/Collection.ts` 等），因此 **sink 只喂 pack 贡献**，内置载荷绝不
二次注册。等价性由构造级探针把守（工具名集合相等 + 载荷逐项 `===` 同一对象 + 段 id/顺序一致 +
执行模式 id 一致）——探针已转常驻门 [`scripts/checks/agentModWiring.mjs`](../scripts/checks/agentModWiring.mjs)
（`bun run scripts:run check:agent-mods`，挂进 `bun run check` 链），零 Electron / IO 全注入，
覆盖本文接线契约（合法/非法 manifest、requiredAxes 拒载、未接线轴诊断、清单不可读降级、
builtin 投影同一性、mod 门面四态 + 进程内启停免重启、skills 轴接线、subAgentTypes 轴接线共十组）；
不再是一次性构造探针。
进程内 Kernel 组装本身另有一门 [`scripts/checks/kernelAssembly.mjs`](../scripts/checks/kernelAssembly.mjs)
（`check:kernel-assembly`）：module host 起→三能力注册→调用→dispose，零 socket 零子进程。

## 四、降级语义

- pack 清单读不动 → `assembleDegraded(reason)`：只装 builtin，`degradedReason` 一路透到设置页；
  **不 brick 启动**。
- 零 pack → 同上（无诊断噪音）。
- 能力模块 activate 失败 → `DesktopKernelRuntime.start()` 吞掉并留日志，`hasCapability` 随之为假；
  只影响需要该能力的 mod，装配链照常走。
- **聊天执行没有降级分支**：`SoloExecutionService` 是唯一执行路（kernel-contract §15.3
  「双执行路径合一」）。旧的 `hasCapability('velaros.agent')` 分叉——先出进程再回旋到本进程 Solo——
  已随 HostBridge 一并删除。

## 五、pack 布局与代码绑定

pack 目录里必须有 `velaros.mod.json`（分节信封：`module` / `agent` / `ui` 三节，各有唯一 owner）。读写端口住 `storage/kernel/AgentModPackStore.ts`：

| 面 | 语义 |
| --- | --- |
| `list()` | 安装根 `storage/mods/<pack>/` 逐目录扫描 ∪ 注册表登记的外部目录；身份与版本现读 manifest 不缓存 |
| `setEnabled(id, enabled)` | 只写 `storage/mods/mod-registry.json` 的停用位（默认启用） |
| `installFromDirectory(dir)` | 校验有可读 manifest 后**原地登记**（不复制文件） |
| `createDesktopAgentModPackReader()` | Loader 的有界 manifest 读取端口：不遍历、不写入、不加载第三方代码 |

**v1 不加载第三方代码绑定**：`tools` / `hooks` 是必需运行态载荷的轴，纯数据 pack 声明它们会被
Loader 拒载并给可读诊断（这是设计行为，不是 bug）。

## 六、设置页四态（蓝图 §3.5）

`settings` 的 `mods` 标签是 `debugOnly`（开发者视图，不给普通用户强加 mod 心智）。
每行展示：`active` / `partial`（附缺席轴）/ `rejected`（附可读原因）/ `inactive`（未装载或被停用），
外加已生效轴、未接线轴、贡献条数。

**启停免重启（P3b）**：先落本地注册表持久位，再当场生效——停用走 `loader.deactivate(id)`
（贡献摘除，数据按孤儿保全语义保留），启用走 `activatePack()` 增量装载进同一个 Loader。
`reloadRequired` 因此收窄成「进程内没接住」的信号（拒载 / 不在清单里），只有那时才提示重启。

## 七、`ui.settings` 与设置页分区注册表（蓝图 §3.5 的 2026-07-29 实施细则修订）

**谁读 `ui` 节**：分节信封里 `ui` 对 Kernel 与 Agent 主干是 `z.unknown()` 不透明载荷。宿主侧
唯一读 manifest 的地方是 `AgentModPackStore`，它把 `ui` 节**原样**放进 `DesktopAgentModPackRecord.ui`
（自己绝不解析，那是壳的产品语义），由 `main/kernel/ModUiSettings.ts` 的
`parseModUiSettings()` 独家解释。DSL 形状住 `packages/ipc/src/desktopModSettingsContracts.ts`
——那是 Desktop 自己的 main↔renderer 契约，不是 mod 生态的通用协议。

**装了才出现**：`ModService.toPackView()` 只在 `status` 为 `active` / `partial` 时物化
`settings`；停用 / 拒载恒为 `null`，设置区随之从注册表消失。渲染侧
（`collectModSettingsGroupBindings`）再判一次同样的激活态——两侧同判，任一侧回归都不会漏。
**落盘值一律不动**（§3.7 orphaned-but-preserved）：「看不见」与「被删掉」是两件事。

**一套注册机制两类分区**：硬编码的 `SettingsTabRenderers` 穷举 map 已物理删除。builtin 分区
（`components/settings/registry/builtinSettingsContributions.tsx`）与 mod 贡献分区
（`modSettingsContributions.tsx`）都经同一个 `defineSettingsContribution(...)` 出口注册；
`buildSettingsContributionIndex()` 折成「领域 → 有序分区」，对 id 重复 / 未知领域 /
非豁免领域零分区 fail-fast（形状照抄 `pageRegistry.buildPageDefinitions`）。
用户视图仍按**功能领域**组织：mod 分区归入声明的领域区并带「来自 <mod>」来源标注，
声明缺省或不认识的领域回落 `extensions`（扩展区，零贡献时整个 tab 不渲染）。

**注册清单的合成落在页面层**（`pages/SettingsPage.tsx`）：架构守卫两侧夹逼——
`hooks/settings` 不得 import `components/settings`，`components/settings` 必须保持 render-only。

**per-mod 配置分片**：值落 `settings.json` 的 `mods.<modId>.*`。持久层刻意存 `unknown` 原值
（孤儿保全），类型归一发生在渲染取值那一刻（`resolveModSettingValue`，钳制不拒绝、永不抛）。
写路径是分片 patch（`Config_PatchModSettings`），只碰一个 mod 的命名空间——`mods` 是多 owner
共享容器，整块替换会让两个设置区的并发保存互相覆盖。一次性迁移器住
`main/config/migrations/`（游标 `configSchemaVersion`，编号纪律与 sqlite 车道同受 `check:migrations` 把守）。

**门**：构造级探针 `scripts/checks/settingsRegistryWiring.mjs`（`check:settings-registry`）覆盖
注册表收集 / builtin 覆盖等价 / 声明物化与激活态 / 分片存储 / 宽容解析 / 迁移器六组；
`ui` 节到设置视图的端到端接线由 `agentModWiring.mjs` 的 ⑧ 组把守。

## 八、`skills` 轴接线（P5 首刀，蓝图 §8.4 收敛表第一行）

**判决**：技能不是独立扩展系统，是 `agent` 节的一根轴。收敛的是**机制**（一个技能库、一套注入
规则、一条重名裁决），**不是用户心智**——技能页照旧是技能页，用户不需要知道「mod」两个字。

### 8.1 一个库两个来源

```
AgentSkillRepository([
  modSkillProvider,                                  // 来源①：激活 mod 的 skills 轴贡献
  new FileSkillProvider(skillFileStore, roleIds),    // 来源②：storage/skills/*.md（用户手写 / 市场装）
])
```

装配序即**重名裁决**：技能库「后注册者覆盖先注册者」，本地文件排在后面 ⇒ **同 id 时用户手写的赢**。
被盖住的那条不静默消失，`ModSkillProvider` 记 `desktop.mod.skill-shadowed-by-local-file` 诊断，
在 mod 注册表页可见。技能设置页的列表按同一条裁决去重（mod 那条不进列表），因此列表里不会出现
两条同名技能。

### 8.2 声明是权威，绑定只出正文

| 字段 | 权威方 | 说明 |
| --- | --- | --- |
| `id` / `name` / `description` / `skillKind` / `spaces` / `priority` | **manifest 声明** | mod 的代码改不了自己在宿主里的身份 |
| `markdown` / `allowedTools` / `argumentHint` / `enabled` | 运行态绑定 | 正文与调用面 |
| `sourceKind='plugin'` / `sourceId='agent-mods'` | **宿主盖章** | 技能库按 `sourceId` 回查供应方（资源读取路由），让 mod 自报会把路由指向不存在的供应方 |
| `baseDir` / `resourcePaths` | 剥除 | 目录式捆绑资源 v1 不对 mod 开放，读不出来的指针不下发给模型 |

**`role` 档不对 mod 开放**：`skillKind='role'` 是全文常驻注入档（每回合进系统提示），只留给宿主
内置角色供应方；mod 声明 role 一律降级成 `capability`（指针 + 按需 `tool_read`）并留
`desktop.mod.skill-kind-downgraded` 诊断。信任级今天 fail-closed 到随包官方，这条是**市场开闸后**
的前置防线（蓝图 §C5 点名 mod 贡献的 skills 是 prompt injection 面）。

**只写 manifest 不给绑定**：该技能不进库（上游 `projectAgentModSkills` 的既有语义），
Desktop 补一条 `desktop.mod.skill-binding-missing` 诊断——上游是静默过滤，宿主这一层不许静默。

**诊断落到哪**：`ModService.getOverview()` 把**点名了某个 mod** 的诊断并进该 mod 那一行的
`reasons`，mod 注册表页逐条显示（去重，不与拒载原因重复）。分工是：轴账目（`activeAxes` /
`unroutedAxes`）回答「哪根轴接住了」，`reasons` 回答「这根轴上哪条贡献没落地、为什么」。

### 8.3 生命周期

技能轴投影是**整批重放**：每次 `applyProjection()` 把当前激活 mod 的全部技能贡献重新灌给
`ModSkillProvider`。因此停用一个 mod ⇒ 它的技能当场从技能库与技能页消失（免重启，与 §六 启停语义
同一条）；`getVersion()` 随投影单调递增，技能库的版本缓存据此失效。

### 8.4 为什么投影不用上游 `projectAgentModSkills()`

上游那支只回运行态载荷，**modId 与 manifest 声明一并丢失**，而「这条技能来自哪个 mod」正是来源标注、
重名诊断与降级诊断的必需事实。Desktop 因此直接投影 `snapshot.skills`（`AgentModAxisRecord<'skills'>`，
含 modId + declaration + payload），归一化在技能域（`ModSkillProvider`）做。
上游若补一支带归属的投影（例如 `projectAgentModSkillRecords`），这里可以换回去。

### 8.5 技能页的来源标注

`Skill_List` 的载荷从 `SkillSummary` 提到 `DesktopSkillSummary`（`packages/ipc/src/desktopSkillContracts.ts`，
多一个可选 `sourceModId`）。设置页据此渲染来源徽章：本地文件技能标「本地文件」，mod 技能标
「来自 mod「x」」并且**只读**（启停 / 删除 / 定位文件归 mod 生命周期那一个开关，技能页不给第二套入口，
否则会长出「技能页停用了但 mod 还装着」的第二份真相）。

### 8.6 本刀不动的部分

技能市场（`SkillMarketClient` / 市场页 / `dist-skills` 产物链）**原样保留**：市场统一到 mod 分发是
蓝图 §8.4 里「插件市场 / AppResourcePlugin → 唯一安装器」那一行的事，属 P5 后续波。

## 九、`subAgentTypes` 轴接线（P5 第二波，蓝图 §8.4 收敛表第二行）

**判决**：自定义 agent 不是独立扩展系统，是 `agent` 节的一根轴。收敛的是**机制**（一张类型表、
一条重名裁决、一套安全收窄），**不是用户心智**——agents 页照旧是 agents 页，用户不需要知道「mod」两个字。

### 9.1 一张表三个来源，裁决顺序 内置 > 本地文件 > mod

```
CompositeSubAgentTypeProvider(
  new DesktopSubAgentTypeProvider(),   // 来源①：内置类型表（宿主产品语义）
  modSubAgentTypeProvider              // 来源②：激活 mod 的 subAgentTypes 轴贡献
)
        ↓ 类型表查不到时，派发器回落
customAgentFileStore                   // 来源③：storage/agents/*.md（用户手写 / 市场装）
```

技能轴的组合器是上游 `AgentSkillRepository`；类型表这一侧上游只给了 `SubAgentTypeProvider` 接口
（`list/get`，没有组合器），因此 Desktop 自持一个 `CompositeSubAgentTypeProvider`——**装配序即裁决**：

- **内置排在前面且优先解析**：`edit` / `verify` 这些 id 背后是宿主的安全边界文案与写租约语义。
  与内置同名的 mod 贡献在装载期就被丢弃，留 `desktop.mod.subagent-type-shadowed-by-builtin` 诊断。
- **本地文件比 mod 靠后但更强**：派发器的解析顺序是「类型表 → 自定义 agent 仓库」，所以
  `ModSubAgentTypeProvider` 把与本地文件同名的类型**摘出可见集**，让派发穿过去落到用户手写那份，
  并留 `desktop.mod.subagent-type-shadowed-by-local-file` 诊断——同 id 时用户手写的赢，与技能轴一字不差。

### 9.2 声明是权威，绑定只出正文

| 字段 | 权威方 | 说明 |
| --- | --- | --- |
| `id` / `label` / `description` / `toolCategoryIds` / `readonlyDefault` | **manifest 声明** | mod 的代码改不了自己在宿主里的身份与能力面 |
| `promptAppend` | 运行态绑定 | 绑定里**唯一**被采信的字段（子 agent 提示词正文） |
| `workerType` / `roleId` / `routeCategory` / `workerPhase` | **宿主盖章** | 注入哪套角色提示词、走哪条模型路由、记哪个执行阶段全是宿主语义；声明 schema 里根本没这些字段，mod 类型一律钉在默认基座（`general`）的路由面上 |
| `toolNames` / `resourceLeaseScope` | 剥除 / 按后果盖章 | 见 §9.3 |

`description` **必填**：它是主 Agent 判断「何时该派它」的唯一依据，缺失即不落地
（`desktop.mod.subagent-type-description-missing`）——与文件式自定义 agent 的既有防滥用闸门同一条。
绑定里出现 `promptAppend` 之外的字段时留 `desktop.mod.subagent-type-binding-fields-ignored`，不静默。

**本轴绑定可选**：与 `tools` / `hooks` 不同，`subAgentTypes` 不在上游 `PayloadRequiredAxes` 里，
纯数据贡献（只声明能力面、不给提示词）合法，因此本轴没有「缺绑定拒载」这一项。

### 9.3 安全收窄（两条关面 + 一条强制追加）

- **`toolNames` 面不对 mod 开放**：它经 `allowedTools` 直喂工具注册表，绕开空间类别裁决那道闸；
  内置类型全部 `toolNames: []`，对 mod 开放等于给它一条内置类型都没走过的通路。声明了就剥除并留
  `desktop.mod.subagent-type-tool-names-dropped`；mod 想给子 agent 工具走「声明工具类别」这条既有闸门
  （mod 自己贡献的工具落 `general` 类别，照样拿得到）。
- **未知工具类别剥除**：只认 Desktop 已知类别，越界的留
  `desktop.mod.subagent-type-tool-categories-dropped`；一条都不剩时回落基座类别。
- **只读边界文案不可顶掉**：声明 `readonlyDefault` 的类型，宿主强制把 `ReadonlyWorkspaceBoundary`
  追加在提示词**末尾**，mod 的正文替代不了、删不掉——与内置 `explore` / `verify` / `review` 同一条铁律。
- **写租约按后果盖章**：拿到 `workspace-edit` 能力的类型强制领 `WorkspaceMutateLeaseScope`，
  与内置 `edit` 同一条串行化不变量；mod 自报的租约作用域一律不采信。

**不新开权限**：越权面之外的东西（工具类别、破坏性命令、模型选择、并发与熔断）一律走**既有闸门**——
空间类别裁决、风险门控与审批网关、写租约串行化、`preCheckSubAgentDispatch` 的并发上限/嵌套禁止/连续失败熔断。
声明 schema 里没有 `model` 字段，因此 mod 类型**碰不到模型选择**（那仍是会话当前选择 + 用户覆盖）。

### 9.4 生命周期与来源标注

类型轴投影是**整批重放**（与技能轴同一条）：停用一个 mod ⇒ 它的类型当场从可派发表、主 Agent 提示词
清单与 agents 页消失（免重启）。`CustomAgent_*` 的载荷从 `CustomSubAgentDescriptor` 提到
`DesktopCustomAgentDescriptor`（`packages/ipc/src/desktopCustomAgentContracts.ts`，多 `sourceModId` +
`manageable`）：本地文件 agent 标「本地文件」可编辑/删除/定位文件，mod agent 标「来自 mod「x」」**只读**
（生命周期归 mod 那一个开关，agents 页不给第二套入口）。主 Agent 提示词里的可派发清单同样两来源同列
（`execution/Runtime.ts` 的 `RunContext` 回调）——用户装了什么，模型就知道能派什么。

### 9.5 本刀不动的部分

自定义 agent 市场（`CustomAgentMarketClient` / 市场页 / manifest 校验链）**原样保留**，与技能市场同批次
（蓝图 §8.4「插件市场 → 唯一安装器」那一行）随 P5 后续波处理。文件式 agent 的 `base` 仍只认内置类型：
让本地文件 agent 继承 mod 类型会造出「停用 mod 就废掉用户手写 agent」的跨来源依赖，本刀不开这个口子。

## 十、唯一 mod 安装器（P5 三波，蓝图 §8.4 收敛表第三行 + §3.4 v4）

**判决**：mod 的**发现 / 校验 / 解析 / 安装 / 卸载 / 回滚**单一 owner，落在
`storage/kernel/AgentModPackStore.ts`（storage 层唯一持 `node:fs` 的地方）。蓝图 §3.4 v4 说「版本化寻址
+ 签名验签 + 回滚 + 闭集开放化随拆浏览器仓先行」——本刀把这四件补齐。

### 10.1 生命周期（discover → validate → resolve → install → uninstall/rollback）

| 面 | 落法 |
| --- | --- |
| **discover** | `list()` 合成三源：① **managed 安装**（版本化寻址 `storage/mods/<id>/<version>/`，活跃版本住注册表）② **legacy 平铺**（`<id>/velaros.mod.json`，registry v1 遗留照读）③ **external 登记**（local-dev 原地目录）。bundled 走构建图不经安装器（§三）。 |
| **validate** | 信封身份（module 节 id/version）+ **签名门**（见 10.2）；engines / 工具名唯一 / 冲突拒载归领域 Loader（`assembleAgentMods`），安装器只做落盘前的身份与签名校验。 |
| **resolve** | 平铺 + 冲突拒载归 Loader；安装器侧对同 id 让位给 external（用户手写的赢，与技能/agent 轴一字不差）。 |
| **install** | `installStagedPack(dir)`：读身份 → 签名门 → 复制到 `<id>/<version>/` → 注册表记活跃版本（前一版本进 `previousVersion` 供回滚，更早版本清掉只留一档窗口）。**下载不在本层**：市场客户端把「下载→解压好的暂存目录」交进来，storage 层只管落盘。 |
| **uninstall** | 两段式（§3.7）：第一段停用（`setEnabled(id,false)`，摘贡献、数据孤儿保全）；第二段 `uninstall(id,{clearData})`——`false` 解除登记但**保留盘上产物**，`true` 才删。**永不静默硬删**。 |
| **rollback** | `rollback(id)`：活跃版本切回 `previousVersion`（目录已保留），当前版本降为可再回滚档。 |

### 10.2 签名是安全门（Ed25519，挪用邀请码密码学基建）

- **验签器** `storage/kernel/ModSignature.ts` 是**纯模块**（只吃字节与摘要，绝不碰 `node:fs`——文件访问是
  storage 层职责）。密码学基建挪用 `main/account/CloudOfflineRuntime.ts` 那份：`node:crypto` 的 Ed25519
  单发验签、规范化 JSON 载荷、SPKI 公钥。
- **信任锚是内置公钥闭集**（`TrustedModSigningKeys`）：与租约的 TOFU 不同，mod 签名密钥不在闭集里一律拒
  ——「谁能给 marketplace-signed 背书」必须随包钉死，不能由产物自证。私钥住签发侧
  `scripts/tools/.invite-signing-key.pem`（与邀请码同一把）；签名脚本 `scripts/tools/signMod.mjs`。
- **签名 sidecar** `velaros.mod.sig.json`：`{ payload:{modId,version,artifactDigest}, attestation:{algorithm,keyId,publicKeySpki,signature} }`。
  产物摘要 = 对除 sidecar 外每个文件按 POSIX 相对路径排序逐行 `<path>\n<sha256 b64url>`，拼接再 sha256
  ——签名钉在「这个 mod / 这个版本 / 这份产物」三元组上，防跨包与降版本重放。
- **门在哪生效**：① **安装期**——声明 `marketplace-signed` 的暂存目录验签不过即抛 `SECURITY` **拒装**，不静默
  降级为 local-dev；② **list 期复验**——盘上产物可能被装后篡改，`list()` 对 marketplace-signed 复验，失败即
  **排除出可加载清单**并在 `listQuarantine()` 登记可读原因（`ModService.getOverview` 把它并成 rejected 视图，
  非静默）。`bundled-official` / `local-dev` 不设签名门。
- **宿主信任门开闸**：`AgentModRuntime.allowedTrustLevels` 从只放 `bundled-official` 扩为三级全放
  ——签名门的实处在安装器，宿主门只校验信任级枚举合法。

### 10.3 版本化寻址与回滚落盘

managed 安装的盘上结构从 latest-only 的 `mods/<id>/` 改为 `mods/<id>/<version>/`；活跃版本由注册表
（v2）的 `installed[id].activeVersion` 寻址，`previousVersion` 保留一档回滚窗口。注册表 v2
（`{ disabled, external, installed }`）对 v1（`{ disabled, external }`）**宽容读回落空 installed**，不需要迁移器改盘。

### 10.4 闭集开放化（AppResourcePluginId）

`AppResourcePluginId` 从固定 7 值闭集联合改为**开放 `string`**；随包已知那批收进
`BundledAppResourcePluginId` 联合，描述符 / 目录 / 文案映射对**已知子集**保持穷举
（`Record<string,…> satisfies Record<BundledAppResourcePluginId,…>`：变量类型供开放 id 索引，satisfies
保漏一个即红），故旧 7 id 逐一仍可解析。`isAppResourcePluginId` 从成员判定改为**形态门**（开放），
`isBundledAppResourcePluginId` 留成员判定。

### 10.5 三旧通道的处置（各自去留）

| 通道 | 现状 | 本刀处置 |
| --- | --- | --- |
| **插件市场 / AppResourcePlugin**（原生二进制资源，tar.gz，SHA-256，云鉴权，闭集 7 id） | 无版本寻址 / 无签名 / 无回滚 / 无卸载 | **id 闭集开放化**落地（10.4）；签名 / 版本 / 回滚机制在唯一安装器就位，二进制安装器并入统一机制列**残余**（P1）。 |
| **技能市场** `SkillMarketClient`（住只读 Platform 包） | 单 md + 可选 sha256，装成 local-file 技能 | 运行态已在首刀收敛为轴；市场安装入口改走唯一安装器（产物转 mod 信封分发）列**残余**——客户端在只读仓，需 Platform 开导出面。 |
| **自定义 agent 市场** `CustomAgentMarketClient`（本仓） | 单 md + 可选 sha256，无版本 | 运行态已在二波收敛为轴；市场安装入口改走唯一安装器列**残余**。 |

**收敛铁律（沿用 §8.4）**：收敛的是机制（一格式 / 一安装器 / 一注册表 / 一生命周期），**不是用户心智**
——市场页 / 技能页照旧按领域分视图，普通用户不被强加「mod」两个字。

### 10.6 IPC 与设置页

新增 `System_UninstallMod` / `System_RollbackMod` 两条通道（四处登记同步：`channels.ts` / `contracts.ts`
/ `system/Ipc.ts` 主处理 / `renderer/ipc` 绑定）。`ModsSettingsSection`（debugOnly 开发者视图）每行加
「回滚 / 卸载(保留数据) / 卸载并清除数据」三个入口——两段式卸载的「清数据」是**显式的第二个动作**。

### 10.7 门

构造级探针 `scripts/checks/modInstaller.mjs`（`check:mod-installer`，零 Electron 全注入，bun 直驱 TS）：
签名有效装得进 / 缺签名拒装 + 诊断 / 装后篡改隔离 / 版本化寻址 / 回滚 / 两段式卸载保数据 vs 清数据 /
local-dev 免签名 / 闭集开放化后旧 7 id 仍可解析，共 15 断言。零真机——签名验签构造级验，真实产物上架是运维。
