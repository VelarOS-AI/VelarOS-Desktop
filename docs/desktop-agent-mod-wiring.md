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
- `hooks` → seam 派发器（已接线的调用点：`turn-context:assemble` / `session:*`；
  `tool-call:*` 的派发器尚未由 agent-runtime 的 loop 透传，属上游欠账）。

其余六轴（toolCategories / skills / subAgentTypes / executionModes / spaces / turnContextSources）
外部 pack 贡献了也落不了地，因此**不静默吞**：装配层按 mod 记 `desktop.mod.axis-unrouted`
诊断并在设置页显示「未接线轴」。

## 三、内置行为零变化

随包 mod `velaros.agent.builtin` 恒加载，但它的三轴贡献 Desktop 早已直连消费
（`tools/collections/builtin/Collection.ts` 等），因此 **sink 只喂 pack 贡献**，内置载荷绝不
二次注册。等价性由构造级探针把守（工具名集合相等 + 载荷逐项 `===` 同一对象 + 段 id/顺序一致 +
执行模式 id 一致）——探针已转常驻门 [`scripts/checks/agentModWiring.mjs`](../scripts/checks/agentModWiring.mjs)
（`bun run scripts:run check:agent-mods`，挂进 `bun run check` 链），零 Electron / IO 全注入，
覆盖本文接线契约（合法/非法 manifest、requiredAxes 拒载、未接线轴诊断、清单不可读降级、
builtin 投影同一性、mod 门面四态 + 进程内启停免重启）；不再是一次性构造探针。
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

