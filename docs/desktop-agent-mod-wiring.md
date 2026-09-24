# Desktop Mod 单入口与 Agent 领域接线

> **状态（2026-09-24）**：Desktop 主进程的旧 Mod 宿主、技能系统及其接线已删除（见
> [platform-core-integration.md](./architecture/platform-core-integration.md)「旧包断开」）。Mod 体系与
> 技能体系之后在当前 Platform 上重新设计；本文描述的实现已不存在，只作重新设计时的参考。

> 实际开发接入先读 [mod-integration-guide.md](./mod-integration-guide.md)；本文保留 Desktop Host
> 装配、投影和诊断的深入实现说明。

> 上游权威：[mod-architecture-blueprint.md](./mod-architecture-blueprint.md)（裁决 9 / §3.4 两级注册机 / §3.5 设置页即注册表 / §3.7 数据生命周期）；
> 领域主干落地形态见 Platform 仓 `../VelarOS-Platform/docs/agent/agent-mod-trunk.md`；
> 外部 mod 开发者面见 `../VelarOS-Platform/docs/mod-dev/`。本文只记 **Desktop 这一侧怎么接**。

> **2026-07-29 进程拓扑判决已于 P3b 落地**（判决与「为什么」见
> [kernel-contract.md §15](./kernel-contract.md#15-进程拓扑判决)，mod 侧影响见
> [mod-architecture-blueprint.md §八](./mod-architecture-blueprint.md#八v6-修订2026-07-29-进程拓扑判决)）。
> 本文已按新拓扑重写，四处旧接线**均已退役，代码里不复存在**：
>
> 1. **HostBridge（Unix socket）整链**：能力改**进程内装载**，桥连同 socket 文件、entry 探针一并删除。
> 2. **`hasCapability('velaros.agent')` 双执行路分叉**：**Solo 即唯一执行路**，保险删除。
> 3. **Kernel ModStore 的 `mods.*` RPC**：pack 发现 / 启停 / 安装 **收归本地 pack store**（单 owner）。
> 4. **「需要代码的能力走 Kernel sidecar + HostBridge」**：随 1/3 一并取代。
>
> 所有来源现在只交一份分节单文件 `velaros.mod.json`；Host 统一解析后按 section 路由。
> `module.provides` 只表示真实 capability，不再作为 Agent 路由标记。

## 一、装配链（P3b 单进程形态）

```
Composition.createServiceBundle
  ├ new Kernel({ lifecycleFailureMode: 'degrade' }) // Platform 唯一进程内 Kernel；版本轴 .version
  ├ new DesktopAgentModRuntime({versions, reader}) // Loader 立即就位（seams/registry 可注入）
  ├ new DesktopAgentModPackStore()                 // 本地 pack 清单/启停/安装的单 owner
  ├ createExecutionRuntime(…, agentModRuntime.seams)
  │    ├ promptRegistry = createBuiltInPromptRegistry()   // 显式持有（等价原默认注册表）
  │    ├ new ContextBuilder(promptRegistry, undefined, seams)   // turn-context:assemble
  │    └ new ExecutionService(…, { seams })                     // session:start / session:end
  ├ kernelRuntime.registerModule(createModelKernelModule({ registry: modelAdapterRegistry }))
  ├ kernelRuntime.registerModule(createBrowserKernelModule({ runtime: browserRuntime }))
  ├ agentModRuntime.bindSinks({ prepare, surface, tools, promptSegments, skills, subAgentTypes })
  ├ kernelRuntime.registerModule(createAgentKernelModule({ runtime: DesktopAgentCapabilityRuntime }))
  └ new DesktopModService(agentModPackStore, agentModRuntime)  // 设置页门面

MainServices.warmup
  ├ kernelRuntime.start()            // 三个能力模块 activate → ready（失败只降级，不 brick）
  └ modService.assemble()            // 唯一 Host 入口；内部按 section 路由给领域 owner
```

三条要点：

- **进程内装栈，无桥无子进程**：能力经 `@velaros-ai/kernel` 的 module host 注册，消费方
  直取服务注册表（`getCapability(token)`）。`velaros.model` / `velaros.browser` 的 token、wire
  校验和 module manifest 分别由 `@velaros-ai/model`、`@velaros-ai/browser/runtime` 唯一拥有；
  Desktop 只注入同一份 registry/runtime 实例。
- **`velaros.agent` 能力仍在**：注入的实现就是本进程 `SoloExecutionService`。它服务的是「以 agent
  身份执行一次」的 mod 消费者；**聊天不走它**——聊天直连 Solo（§4）。
- **为什么 Loader 构造与装载分离**：拦截 seam 派发器必须在 `ContextBuilder` / `ExecutionService`
  构造**之前**就位，而 pack 清单要读盘才有。因此构造期建空 Loader，warmup 期把 pack 装进同一个
  Loader；`activatePack()` 经 `discoverAgentModPackages` 完成 IO 后，在同一同步段内完成 Loader
  注册、宿主预检/提交与失败撤销，候选 hooks 不跨异步边界泄出。

## 二、宿主自述（AgentModHostProfile）

| 字段                 | 取值                                                    | 来源                                          |
| -------------------- | ------------------------------------------------------- | --------------------------------------------- |
| `hostId` / `shellId` | `desktop`                                               | 常量                                          |
| `velarosVersion`     | `Kernel.version`（Kernel module API 轴）                | `@velaros-ai/kernel/runtime`                  |
| `agentApiVersion`    | `AgentCapabilityApiVersion`                             | `@velaros-ai/agent/protocol/agent-capability` |
| `shellVersion`       | `app.getVersion()`                                      | Electron                                      |
| `supportedAxes`      | **由落点表派生**（七轴）                                | 见下                                          |
| `allowedTrustLevels` | `bundled-official` / `marketplace-signed` / `local-dev` | 签名门的实处在安装器（ModSignature）          |

**支持名单由落点派生，不手写**：`DesktopAgentModAxisSinkNames`（`kernel/AgentModRuntime.ts`）
把每条轴映到它的落点（`DesktopAgentModSinks` 的字段名，或 `loader-seams`），`supportedAxes` 与
`DesktopAgentModUnroutedAxes` 都从这张表派生。写错落点名即编译红——「宿主自称支持某轴」与
「真有人接」不可能再分家。今天真接到 live 消费面的七轴：

- `tools` → `ToolRegistry`（经 `tools/ModToolProvider.ts`，provider id `agent-mods`）；
- `toolCategories` / `spaces` → 完整 Surface（`setAgentModToolCatalog` + `ToolRegistry.setAgentModSurface`：
  类别目录、空间工具配方与常驻集）；
- `promptSegments` → `PromptRegistry`（ContextBuilder 那一份）；
- `skills` → `AgentSkillRepository`（经 `agent/skills/ModSkillProvider.ts`，见 §八）；
- `subAgentTypes` → 子 agent 类型表（经 `agent/sub-agents/`，见 §九）；
- `hooks` → seam 派发器（已接线的 kind 由 Platform 侧 `WiredSeamKindsByDispatcher` 逐条登记：
  `tool-call:before` / `tool-result:after` / `turn-context:assemble` / `session:start|end`；
  注册到其余 kind 会当场收到 `mod.seam-not-wired` 诊断）。

**为什么不再九轴全声明**：`supportedAxes` 不是礼貌用语，它驱动两条硬判定——Loader 用它算
`activeAxes`/`absentAxes`（不支持的轴，贡献根本不进注册表），且 `requiredAxes` 命中不支持的轴
**直接拒载**。声明九轴而只接七轴，等于把这道 fail-closed 门反过来用成「保证残废激活」：
mod 作者把 `executionModes` 写进 requiredAxes 求保护，装完在注册表页看到绿色的「全部轴生效」，
然后花一天 debug 自己的执行模式为什么不出现。

剩下两轴（`executionModes` / `turnContextSources`）**没有 Desktop 落点**：执行模式由
`@velaros-ai/agent` 直连消费、每回合上下文源白名单权威在壳内的空间描述表，两者都不经 mod 轴。
它们因此进 `DesktopAgentModUnroutedAxes`：贡献被 Loader 裁掉，装配层按 mod 记
`desktop.mod.axis-unrouted` 诊断，设置页显示「未接线轴」（`settings.modsAxesUnrouted`，与
「缺席轴」分列——对 mod 作者，「这个壳没有这条轴」和「Desktop 还没接这条线」的行动含义不同）。

代价是随包内置轴 mod 因 `executionModes` 落进 `partial`。那是**如实**：它的执行模式确实不经
mod 轴落地，mod 轴这一份没有读者。宁可注册表页多一行「未接线轴」，也不要一个说谎的绿灯。

**mod 设置分片的读出口**：`DesktopAgentModSettingsPort`（装配层包的是 `ConfigService.readModSettings`
/ `patchModSettings`）随投影交给落点，构成 `ui.settings` 轴的下半身——值写下去之后终于有运行态
读者。读是现取现用的只读快照（因此不需要额外 change 事件）；`$` 开头是宿主保留键
（`ModUiSettings` 解析器拒绝 mod 声明 `$` 前缀字段），贡献级停用位就落在那里（见 §八）。

**落点可以回诊断**：`DesktopAgentModSinks.skills` / `.subAgentTypes` 的返回值是一批 `AgentModDiagnostic`，由
完整投影提交后并进 overview。理由是「轴接住了」不等于「每条贡献都落了地」——缺绑定、档位降级、
重名被盖住这些差额必须回到 mod 注册表页，否则 mod 作者只能靠猜。

**宿主落地是激活成功的必要条件**：每个 pack 独立预检并提交完整投影。`prepare` 用临时
`ModToolProvider`、`ToolRegistry.assertProviderRegistration` 与 `PromptRegistry.clone()` 校验工具
类别、撞名、契约及提示词约束，通过后才更新 live surface/tool/prompt 等注册表。工具 provider 的
整批契约也在任何注册修改前完成校验，后项非法不会留下前项。

工具冲突或 sink 抛错属于装载失败，该 Mod 的全部 Loader 贡献与 hooks 一起撤销，宿主 overview
显示 `rejected`、空 `activeAxes` 与具名原因，`activatePack()` 返回 false。意外提交错误会回放上一份
完整投影；回放也失败时上抛 `MOD_PROJECTION_ROLLBACK_FAILED`，并保留全局 `degradedReason` 与
`desktop.mod.projection-unavailable` 诊断。此时 pack 状态按拒载呈现，策略与 Surface 读口不再宣称
pack 可用，增量启停返回 `MOD_PROJECTION_RECOVERY_REQUIRED`；完整 `assemble()` 先恢复投影，
全部提交成功才清除故障状态。sink 必须实现
完整快照替换语义，正常提交和回放都不能把新旧贡献追加混合。既有 `requiredAxes` 硬拒与可选轴缺席的
`partial` 语义保持一致；工具冲突不按可选缺席处理。修正声明或绑定后可重新启用，当前生效结果取代该
Mod 的旧拒载状态，其他 pack 的已提交贡献保持可用。

发现阶段的诊断按 pack 保留当前尝试：清单读取、信封校验或绑定加载失败会在 overview 中显示
拒载及原始诊断原因，激活返回 false；缺少 Agent 节和用户停用按原发现码报告跳过事实。下一次
发现替换该 pack 的旧诊断，成功装载或停用清除此前发现错误。

## 三、内置行为零变化

随包 mod `velaros.agent.builtin` 恒加载，但它的三轴贡献 Desktop 早已直连消费
（`tools/collections/builtin/Collection.ts` 等），因此 **sink 只喂 pack 贡献**，内置载荷绝不
二次注册。等价性由构造级探针把守（工具名集合相等 + 载荷逐项 `===` 同一对象 + 段 id/顺序一致 +
执行模式走直连不经 mod 轴）——探针已转常驻门 `scripts/checks/agentModWiring.mjs`（已删除）
（`bun run scripts:run check:agent-mods`，挂进 `bun run check` 链），零 Electron / IO 全注入，
覆盖本文接线契约（合法/非法 manifest、requiredAxes 拒载、未接线轴诊断、清单不可读降级、
builtin 投影同一性、mod 门面四态 + 进程内启停免重启、skills 轴接线、subAgentTypes 轴接线、
未接线 seam 诊断、贡献级停用闭环、宿主落地提交/回滚与发现阶段诊断共十三组）；
不再是一次性构造探针。
进程内 Kernel 组装本身另有一门 `scripts/checks/kernelAssembly.mjs`（已删除）
（`check:kernel-assembly`）：module host 起→三能力注册→调用→dispose，零 socket 零子进程。

## 四、降级语义

- pack 清单读不动 → `assembleDegraded(reason)`：只装 builtin，`degradedReason` 一路透到设置页；
  **不 brick 启动**。
- 零 pack → 同上（无诊断噪音）。
- 能力模块 activate 失败 → Platform `Kernel` 按 Desktop 显式选择的 `degrade` 策略留日志并继续，`hasCapability` 随之为假；
  只影响需要该能力的 mod，装配链照常走。
- **聊天执行没有降级分支**：`SoloExecutionService` 是唯一执行路（kernel-contract §15.3
  「双执行路径合一」）。旧的 `hasCapability('velaros.agent')` 分叉——先出进程再回旋到本进程 Solo——
  已随 HostBridge 一并删除。

## 五、pack 布局与代码绑定

pack 目录里必须有 `velaros.mod.json`（分节信封：`module` / `agent` / `ui` 三节，各有唯一 owner）。读写端口住 `storage/kernel/AgentModPackStore.ts`：

| 面                                  | 语义                                                                                            |
| ----------------------------------- | ----------------------------------------------------------------------------------------------- |
| `list()`                            | 安装根 `storage/mods/<pack>/` 逐目录扫描 ∪ 注册表登记的外部目录；身份与版本现读 manifest 不缓存 |
| `setEnabled(id, enabled)`           | 只写 `storage/mods/mod-registry.json` 的显式启用/停用覆盖位                                     |
| `installFromDirectory(dir)`         | 校验有可读 manifest 后**原地登记**（不复制文件）                                                |
| `createDesktopAgentModPackReader()` | Loader 的有界 manifest/binding 端口：文本贡献直读，command Hook/Tool 转受控子进程 binding       |

`tools` 与 `hooks` 都只有一套 Loader 语义：官方编译期给函数/`VelaTool` binding，外部
`.velarmod` 由 `handler.type="command"` 在 reader 边界物化同形 binding。磁盘代码不 import 进
Electron main；包内真实路径、固定 Node argv、只读进程沙箱、权限 broker、输入/输出上限与中止进程树
由 `ExternalModCommandRuntime` 共用。Tool 的声明权限与 handler 权限并集保留在
`VelaTool.permissions`，继续经过 ToolExecutor / Approval；启动器另外要求 `agent:tools + process:exec`。
同一 reader 也会把外部 `toolCategories` 物化为标准类别载荷：类别域固定为 `mod:<modId>`、缺省状态
`loadable`，与工具一起进入 Loader，避免 Platform 投影因缺 payload 丢弃类别。
`module.isolation` 不表达逐调用 command handler 的执行方式，本路径不读取它。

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
共享容器，整块替换会让两个设置区的并发保存互相覆盖。`platform/config` 按当前 schema 归一化，
通过 Core 原子写入保存整个文件；分片中的用户值保持完整。

**门**：构造级探针 `scripts/checks/settingsRegistryWiring.mjs`（`check:settings-registry`）覆盖
注册表收集 / builtin 覆盖等价 / 声明物化与激活态 / 分片存储 / 宽容解析五组；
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

| 字段                                                                | 权威方            | 说明                                                                                  |
| ------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------- |
| `id` / `name` / `description` / `skillKind` / `spaces` / `priority` | **manifest 声明** | mod 的代码改不了自己在宿主里的身份                                                    |
| `markdown` / `allowedTools` / `argumentHint` / `enabled`            | 运行态绑定        | 正文与调用面                                                                          |
| `sourceKind='plugin'` / `sourceId='agent-mods'`                     | **宿主盖章**      | 技能库按 `sourceId` 回查供应方（资源读取路由），让 mod 自报会把路由指向不存在的供应方 |
| `baseDir` / `resourcePaths`                                         | 剥除              | 目录式捆绑资源 v1 不对 mod 开放，读不出来的指针不下发给模型                           |

**`role` 档不对 mod 开放**：`skillKind='role'` 是全文常驻注入档（每回合进系统提示），只留给宿主
内置角色供应方；mod 声明 role 一律降级成 `capability`（指针 + 按需 `tooling:read`）并留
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

### 8.5 技能页的来源标注与**贡献级停用**

`Skill_List` 的载荷从 `SkillSummary` 提到 `DesktopSkillSummary`（`packages/ipc/src/desktopSkillContracts.ts`，
多一个可选 `sourceModId`）。设置页据此渲染来源徽章：本地文件技能标「本地文件」，mod 技能标
「来自 mod「x」」。

**两来源一个开关**：mod 贡献的技能在技能页**可停用**（`toggleable: true`），删除 / 定位文件仍归
mod 生命周期——那两件事动的是安装物，技能页不该有第二套安装器。

这不是第二份真相，是两个层级：mod 级 `enabled` 回答「装没装 / 加不加载」，贡献级 disabled 回答
「这一条要不要用」，两者是**包含关系**不是竞争关系。一个多技能 mod 里「停用这条技能」与「停用
整个 mod」本来就是两件事；而此前写死 `toggleable: false` 的后果是：从技能市场装来一条技能想临时
关掉，用户得先学会「原来技能是 mod」，再去被文档自己称作高级视图的 mod 注册表里翻那个 id——
「不给普通用户强加 mod 心智」的裁决恰恰在最日常的动作上失守。

落法：`Skill_SetEnabled` 先问 `ModSkillProvider.setEnabled(id, enabled)`（它认得这个 id 才算命中），
没命中再落文件仓库。停用位写进**该 mod 的设置分片**的宿主保留键
`$contribution.skills.<skillId>.enabled`（读写经 §二 那个 `DesktopAgentModSettingsPort`），因此重启后
仍然成立、mod 卸载后按 orphaned-but-preserved 留着。被关掉的技能仍留在技能页列表里（`enabled:false`），
否则用户关掉之后就再也找不回那个开关；技能库那边它当场消失（`AgentSkillRepository` 过滤
`enabled:false`），模型不再看得到。

### 8.6 本刀不动的部分

技能市场（`SkillMarketClient` / 市场页 / `artifacts/skills` 产物链）**原样保留**：市场统一到 mod 分发是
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

| 字段                                                                   | 权威方            | 说明                                                                                                                                          |
| ---------------------------------------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `id` / `label` / `description` / `toolCategoryIds` / `readonlyDefault` | **manifest 声明** | mod 的代码改不了自己在宿主里的身份与能力面                                                                                                    |
| `promptAppend`                                                         | 运行态绑定        | 绑定里**唯一**被采信的字段（子 agent 提示词正文）                                                                                             |
| `workerType` / `roleId` / `routeCategory` / `workerPhase`              | **宿主盖章**      | 注入哪套角色提示词、走哪条模型路由、记哪个执行阶段全是宿主语义；声明 schema 里根本没这些字段，mod 类型一律钉在默认基座（`general`）的路由面上 |
| `toolNames` / `resourceLeaseScope`                                     | 剥除 / 按后果盖章 | 见 §9.3                                                                                                                                       |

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
- **写租约按后果盖章**：拿到 `project-changes` 能力的类型强制领 `ProjectMutateLeaseScope`，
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
（`legacy/execution/Runtime.ts` 的 `RunContext` 回调）——用户装了什么，模型就知道能派什么。

### 9.5 本刀不动的部分

自定义 agent 市场（`CustomAgentMarketClient` / 市场页 / manifest 校验链）**原样保留**，与技能市场同批次
（蓝图 §8.4「插件市场 → 唯一安装器」那一行）随 P5 后续波处理。文件式 agent 的 `base` 仍只认内置类型：
让本地文件 agent 继承 mod 类型会造出「停用 mod 就废掉用户手写 agent」的跨来源依赖，本刀不开这个口子。

## 十、唯一 mod 安装器（P5 三波，蓝图 §8.4 收敛表第三行 + §3.4 v4）

**判决**：mod 的**发现 / 校验 / 解析 / 安装 / 卸载 / 回滚**单一 owner，落在
`storage/kernel/AgentModPackStore.ts`（storage 层唯一持 `node:fs` 的地方）。蓝图 §3.4 v4 说「版本化寻址

- 签名验签 + 回滚 + 闭集开放化随拆浏览器仓先行」——本刀把这四件补齐。

### 10.1 生命周期（discover → validate → resolve → install → uninstall/rollback）

| 面            | 落法                                                                                                                                                                                                                                          |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **discover**  | `list()` 合成三源：① **managed 安装**（版本化寻址 `storage/mods/<id>/<version>/`，活跃版本住注册表）② **external 登记**（local-dev 原地目录）③ **bundled 官方包**（随构建图注入）。                                                           |
| **validate**  | 信封身份（module 节 id/version）+ **签名门**（见 10.2）；engines / 工具名唯一 / 冲突拒载归领域 Loader（`assembleAgentMods`），安装器只做落盘前的身份与签名校验。                                                                              |
| **resolve**   | 冲突拒载归 Loader；安装器侧对同 id 让位给 external（用户手写的赢，与技能/agent 轴一字不差）。                                                                                                                                                 |
| **install**   | `installStagedPack(dir)`：读身份 → 签名门 → 复制到 `<id>/<version>/` → 注册表记活跃版本（前一版本进 `previousVersion` 供回滚，更早版本清掉只留一档窗口）。**下载不在本层**：市场客户端把「下载→解压好的暂存目录」交进来，storage 层只管落盘。 |
| **uninstall** | 两段式（§3.7）：第一段停用（`setEnabled(id,false)`，摘贡献、数据孤儿保全）；第二段 `uninstall(id,{clearData})`——`false` 解除登记但**保留盘上产物**，`true` 才删。**永不静默硬删**。                                                           |
| **rollback**  | `rollback(id)`：活跃版本切回 `previousVersion`（目录已保留），当前版本降为可再回滚档。                                                                                                                                                        |

### 10.2 签名是安全门（Ed25519，挪用邀请码密码学基建）

- **验签器** `storage/kernel/ModSignature.ts` 是**纯模块**（只吃字节与摘要，绝不碰 `node:fs`——文件访问是
  storage 层职责）。键排序使用 Core `stableStringify`，Mod 域负责 `node:crypto` 的 Ed25519
  单发验签、签名载荷和 SPKI 公钥。
- **信任锚是内置公钥闭集**（`TrustedModSigningKeys`）：与租约的 TOFU 不同，mod 签名密钥不在闭集里一律拒
  ——「谁能给 marketplace-signed 背书」必须随包钉死，不能由产物自证。私钥只住仓外签发环境；
  默认从操作系统应用支持目录下的 `VelarOS Developer/Desktop/keys/invite-signing-key.pem` 读取，
  可用 `VELAROS_MOD_SIGNING_KEY_PATH` 显式覆盖。源码仓不得保存私钥；签名脚本只接收路径或环境配置。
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

managed 安装使用 `mods/<id>/<version>/`；活跃版本由注册表的 `installed[id].activeVersion` 寻址，
`previousVersion` 保留一档回滚窗口。首次启动没有注册表时使用空安装态。

### 10.4 外置插件闭集（AppResourcePluginId）

`AppResourcePluginId` 是 CodeGraph、MarkItDown、Computer Use、Whisper、LanceDB、Claude Agent
与 ChatGPT 七类重型/外部运行时的闭集；描述符、权限注册、目录、文案与安装器保持穷举。
Computer Use 的工具、原生运行时和系统权限由 `computeruse` 插件按启用态统一注册。
LanceDB、Claude Agent 与 ChatGPT 也只拥有插件身份，不再建立
同名 Mod manifest、catalog 条目或启停入口。

### 10.5 三旧通道的处置（各自去留）

| 通道                                                                                   | 现状                                      | 本刀处置                                                                                                               |
| -------------------------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **插件市场 / AppResourcePlugin**（原生二进制资源，tar.gz，SHA-256，云鉴权，闭集 7 id） | 无版本寻址 / 无签名 / 无回滚 / 无卸载     | **id 闭集开放化**落地（10.4）；签名 / 版本 / 回滚机制在唯一安装器就位，二进制安装器并入统一机制列**残余**（P1）。      |
| **技能市场** `SkillMarketClient`（住只读 Platform 包）                                 | 单 md + 可选 sha256，装成 local-file 技能 | 运行态已在首刀收敛为轴；市场入口**已于收尾批接进唯一安装器**（见 §十一）——Desktop 自持统一客户端，上游那份不再被消费。 |
| **自定义 agent 市场** `CustomAgentMarketClient`（本仓）                                | 单 md + 可选 sha256，无版本               | 运行态已在二波收敛为轴；**收尾批已删除本文件**，入口并入统一市场客户端（见 §十一）。                                   |

**收敛铁律（沿用 §8.4）**：收敛的是机制（一格式 / 一安装器 / 一注册表 / 一生命周期），**不是用户心智**
——市场页 / 技能页照旧按领域分视图，普通用户不被强加「mod」两个字。

### 10.6 IPC 与设置页

新增 `System_UninstallMod` / `System_RollbackMod` 两条通道（四处登记同步：`channels.ts` / `contracts.ts`
/ `system/Ipc.ts` 主处理 / `renderer/ipc` 绑定）。`ModsSettingsSection`（debugOnly 开发者视图）每行加
「回滚 / 卸载(保留数据) / 卸载并清除数据」三个入口——两段式卸载的「清数据」是**显式的第二个动作**。

### 10.7 门

构造级探针 `scripts/checks/modInstaller.mjs`（`check:mod-installer`，零 Electron 全注入，bun 直驱 TS）：
签名有效装得进 / 缺签名拒装 + 诊断 / 装后篡改隔离 / 版本化寻址 / 回滚 / 两段式卸载保数据 vs 清数据 /
local-dev 免签名 / 闭集开放化后旧 7 id 仍可解析，**外加收尾批的市场入口组**（§11.7），共 27 断言。
零真机——签名验签构造级验，真实产物上架是运维。

## 十一、市场入口接进唯一安装器（P5 收尾批，蓝图 §8.4 收敛表第三行收口）

**判决**：三个市场（技能 / 自定义 agent / 插件）**下载归市场、落盘归安装器**。三波把安装器建成了
唯一 owner，这一刀把两个 md 市场的入口真接上去——市场产物从此以 mod pack 形态进盘，因此自动
获得版本化寻址 + 一档回滚窗口 + 两段式卸载，声明 `marketplace-signed` 时过 Ed25519 签名门。

**收敛的是机制，不是用户心智**：技能页仍是技能页、agents 页仍是 agents 页，普通用户看不到「mod」
两个字（§3.5）。变的只有「装到哪里、能不能退回去、卸载时删不删数据」这些**本来缺席**的能力。

### 11.1 一个客户端两个领域（三份客户端 → 一份）

```
kernel/ModMarketClient.ts            // area='skill' | 'agent' 两个实例
   ├ 清单 / 下载 / sha256 / 安装态订阅        （市场那一段）
   └ storage/kernel/ModMarketStaging.ts       // 裸 md → 合成 pack 暂存目录
        └ ModService.installStagedPack()      // 落盘那一段（签名门 / 版本化 / 回滚）
```

- **`agent/custom-agents/CustomAgentMarketClient.ts` 已物理删除**（本仓那份）；
  上游只读仓的 `SkillMarketClient` **Desktop 不再消费**（Platform 侧去留见 11.6）。
- 领域差异收进一张表（`ModMarketAreaProfiles`）：清单文件名 / 承载键 / 落哪根轴 / mod id 前缀 /
  错误码前缀 / 市场根环境变量。没有第二条代码路径。
- **顺带修掉的真缺陷**：`SkillMarketClient` 在装配处从未注入 `marketBase`，技能市场因此长期
  `endpoint-not-configured`（`VELAROS_SKILL_MARKET_BASE` 被 `devFast.mjs` 设了却没人读）。
  新客户端两个领域同一套端点解析（环境变量 → 默认 Release 基址），技能市场随之复活。

### 11.2 落盘身份：mod id 与用户面 id 刻意分离

| 层          | 值                                        | 为什么                                                                                         |
| ----------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| mod pack id | `market.skill.<id>` / `market.agent.<id>` | 市场产物不该和第三方 mod 抢 id 空间；前缀让「这是市场装来的」在注册表页一眼可见                |
| 轴条目主键  | `<id>`（原样）                            | 它是**用户面 id**：技能 id / 子 agent 类型 id 是派发与 `tooling:read` 的键，改了等于换了个技能 |

市场暂存阶段把版本号规范为 `x.y.z`；安装器要求 manifest 提供非空 `module.version`，版本缺失、
路径穿越 id（`../evil`）或非法版本路径段一律拒绝落盘。

### 11.3 正文怎么进轴：纯数据 pack 的文本资产约定

`skills` / `subAgentTypes` 两轴的**声明**住 manifest，但正文按上游契约走「运行态绑定」，而绑定通常
来自 pack 里的 JS 入口。市场产物只是一份 markdown——**不该为了交付一段文字被迫携带可执行代码**
（那把「装一个技能」升级成「装一段代码」，安全面完全不同）。于是新增约定（`storage/kernel/ModPackTextAssets.ts`）：

```
<pack>/velaros.mod.json          # 声明（身份权威）
<pack>/skills/<skillId>.md       # → bindings.skills[skillId].markdown
<pack>/agents/<typeId>.md        # → bindings.subAgentTypes[typeId].promptAppend
```

- 实现落在 `createDesktopAgentModPackReader().loadBindings`（上游 `AgentModPackReader` 的可选口）：
  **只 `readFile`，不执行任何代码**；读不到某条不是错误（交既有「缺绑定」诊断指病因）。
- 键必须是安全路径段，否则不解析并留 `mods.text_asset_key_unsafe` 警告——manifest 里的 id 是外来数据。
- frontmatter 在读回时剥掉（`parseFrontmatter`）：它是文件式产物的元数据，不该进提示词。
- **声明仍是权威**：正文只是正文，id / 名称 / 描述 / 能力面 / 路由面照旧由声明与宿主盖章决定
  （§8.2 / §9.2 一字不改）。子 agent 绑定刻意**只交 `promptAppend`**，多一个字段就会被记成
  「绑定字段被忽略」诊断。

这条约定不是市场专用：任何纯数据 pack（含开发者手写的 local-dev pack）都能用它交付正文。

### 11.4 未签名旧产物的处置（终判）

**判决：裸 md 市场产物合成的 pack 恒声明 `local-dev`，并在两处标「未签名来源」。**

- 为什么不盖 `marketplace-signed`：签名 sidecar 钉的是 `{modId, version, artifactDigest}`，而摘要覆盖
  **宿主此刻合成出来的那份目录**（含合成的 `velaros.mod.json`）。签发侧无法稳定复现它，硬盖 signed
  只会让签名门变成装饰——**门是真的，标注也必须是真的**。
- 为什么不拒装：`local-dev` 免签名档是既有语义（§10.2），旧产物走它是最小破坏路径。
- 可见性：市场卡与 mod 注册表页各一处「未签名来源」（注册表页判据 = trust 不属
  `{bundled-official, marketplace-signed}`，因此开发者手放的 local-dev pack 同样被标注，语义一致）。
- **签名分发的正路**（残余）：市场改发**完整 pack 归档**（tar.gz + `velaros.mod.sig.json`），
  Desktop 解压后原样交安装器验签——不需要第二套通道，只差「下载归档 + 解压」这一跳与发布侧的
  `signMod.mjs` 上架流程。

### 11.5 卸载入口住市场页（一件事一个开关的正确落法）

市场装来的产物是 **1:1 单产物 pack**，「装它的地方」就该是「卸它的地方」：`Skill_UninstallFromMarket`
/ `CustomAgent_UninstallFromMarket` 两条新通道走 `ModService.uninstall(modId, { clearData: true })`。

这不违反 §8.5 / §9.4 的「技能页 / agents 页不给第二套生命周期入口」——那条规则挡的是
「多贡献第三方 mod 被从某个领域页拆掉一半」。市场页卸载的是**它自己装的那一个 pack**，
不存在第二份真相；反过来，把用户刚在市场装的技能只留给 debugOnly 的 mod 注册表页删除，
才是把机制收敛的代价转嫁给用户。

市场条目因此多带三件落盘事实：`modId` / `installedVersion` / `previousVersion`（可回滚窗口），
契约住 `packages/ipc/src/desktopModMarketContracts.ts`（`DesktopModMarketCatalog`，替换了两个
市场各自的核心 catalog 类型；`install.phase` 比核心类型多一个 `uninstalling`，免得借「安装中」说谎）。

**存量与迁移**：改造前装进 `storage/skills/*.md` / `storage/agents/*.md` 的市场产物**原样留着**
（本地文件来源，照旧可编辑/删除）。它们与新装的 mod 版本同 id 时，按既有裁决**本地文件那份赢**并留
`shadowed-by-local-file` 诊断——语义正确，但会出现「市场显示已装、生效的却是旧本地文件」。
判定为可接受：两个 md 市场在改造前都是**死链路**（技能市场端点从未注入、agent 市场清单从无生成脚本），
现实中几乎不存在存量产物；真撞上时用户在技能页删掉本地那份即可。不写迁移器——迁移器要猜
「这个本地文件是不是当年从市场装的」，而那个事实从来没被记账过（猜错就是删用户手写的东西）。

### 11.6 Platform（只读仓）待补导出面清单

Desktop 侧已不依赖 Platform 补东西才能跑；下列是**让上游更干净**的清单，按优先级：

| #   | 项                                                       | 为什么                                                                                                                          | 影响                                                                                                                                                                                                  |
| --- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `SkillMarketClient` 退役（或标 deprecated）              | Desktop 已不消费；市场客户端的正确归属是宿主（它要跟宿主的安装器、暂存根、IPC 打交道），留在 Ring 1 会长出第二条落盘路          | 删掉 `packages/agent/src/skills/SkillMarketClient.ts` 与 index 导出；`SkillMarketCatalog`/`SkillMarketEntry` 保留（Desktop 的 `DesktopModMarketEntry` 仍 `extends Omit<SkillMarketEntry,'install'>`） |
| 2   | 轴载荷类型放宽为窄载荷                                   | `AgentModBindings.subAgentTypes` 钉成完整 `SubAgentTypeDescriptor`，而宿主只采信 `promptAppend`；宿主合成绑定时因此需要一次断言 | 例如 `Readonly<Record<string, Partial<SubAgentTypeDescriptor>>>` 或新增 `AgentModSubAgentTypeBinding` 窄类型；`ModPackTextAssets.ts` 的断言随之删除                                                   |
| 3   | 带归属的技能投影 `projectAgentModSkillRecords()`         | §8.4 的老欠账：现有投影丢 modId 与声明，Desktop 只能自投影                                                                      | Desktop 可换回上游投影                                                                                                                                                                                |
| 4   | `AgentModPackReader.loadBindings` 文档化「文本资产」用法 | 本刀把它用成了「读纯数据正文」的口；上游注释只提「装载代码」，容易被后人理解成必须执行代码                                      | 只改注释/文档                                                                                                                                                                                         |
| 5   | `mcpServers` 贡献轴（见 §十二）                          | MCP 轴化的唯一阻塞项                                                                                                            | 九轴 → 十轴 + 一个 contribution schema                                                                                                                                                                |

### 11.7 门

`check:mod-installer` 扩到 **27 断言**（原 15 + 市场入口 12）：裸 md 产物合成 pack 并版本化落盘 /
正文按约定落盘且读回成绑定（frontmatter 已剥）/ 未签名产物声明 `local-dev` 且市场条目不冒充 signed /
市场目录回显 modId 与已装/可回滚版本 / 暂存目录装完即清且点前缀不进清单 / 市场页卸载走两段式 /
版本号形态宽容补齐 / agent 绑定只出 `promptAppend` / 穿越 id 拒装 / 缺 description 的 agent 条目拒装 /
**端到端**（市场装完 → 真实 reader → 领域 Loader → 技能库，pack 状态 active、正文正确、宿主盖章生效）。
零网络（`fetchImpl` 注入）、零 Electron、零真机。

i18n 双语补 4 键（`marketUnsignedSourceBadge` / `marketUninstallAction` / `marketUninstallingLabel` /
`modsUnsignedSource`）。四处登记同步：`channels.ts` / `contracts.ts` / 各自 `Ipc.ts` 主处理 /
`renderer/ipc` 绑定（两条卸载通道）。

### 11.8 收尾批**未做**的残余（按可执行度排序）

| #   | 残余                                                           | 为什么没做                                                                                                                                        | 怎么做                                                                                                                                                                                                                                                                                                                              |
| --- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **签名产物通道**：市场发完整 pack 归档（tar.gz + sidecar）     | 合成 pack 无法稳定复现摘要（11.4），签名只能走整包；发布侧也还没有上架流程                                                                        | 清单条目加 `pack`/`packSha256` 字段；下载 → sha256 → `tar.x` 解压到暂存 → **原样**交 `installStagedPack`（trust 读 pack 自己的声明，走真签名门）。`tar` 已是直接依赖（`AppResourcePluginInstaller` 在用）。发布侧跑 `scripts/tools/signMod.mjs` 后传 Releases                                                                       |
| 2   | **插件市场（AppResourcePlugin 二进制）并入唯一安装器**         | 它是**平台相关二进制 + 云鉴权**，收敛前置就是 #1 的归档通道；本批不动以免同时改两条下载链                                                         | #1 落地后，把 `AppResourcePluginInstaller` 的落盘段换成 `installStagedPack`（二进制作为 pack 内资产，manifest 声明 `provides` 而非 Agent 轴），保留其进度与云鉴权段                                                                                                                                                                 |
| 3   | **三市场页收敛为一个 mod 市场页**（统一入口 + 按功能领域分区） | 三个页面的市场区**内嵌在各自领域面板的 Tabs 里**（不是独立组件），抽出来是三个面板 + 样式的真重构；本批零真机，盲改一个用户天天用的页面风险不对称 | 先把每个面板的市场区抽成独立组件（`SkillMarketList` / `CustomAgentMarketList` / `AppResourcePluginMarketList`，纯投影 + 回调），再加一个 `market` 领域分区按功能领域摆三块；`settingsRouteContract` 加 tab、`check:settings-registry` 加断言。**注意**：领域页保留自己的管理区（列表 / 编辑器），市场页只放市场区，别把管理入口搬走 |
| 4   | **`agents-manifest.json` 发布链**                              | 本仓从来没有生成脚本（agent 市场因此一直是空清单）                                                                                                | 镜像 `scripts/build/packageSkillMarket.mjs` 写一支 `packageAgentMarket.mjs`（源目录如 `agents-market/`），产物随 Release 上架                                                                                                                                                                                                       |
| 5   | 真机验收                                                       | 本批零真机（约定）                                                                                                                                | 冷启动 → 技能页/agents 页市场区：装 → 看「未签名来源」标 → 技能/agent 出现在列表且可用 → 卸载 → 列表消失；`storage/mods/market.*/<version>/` 目录与 `mod-registry.json` 的 `installed` 记账逐一核对                                                                                                                                 |

## 十二、MCP 轴化判决（P5 收尾批：设计 + Platform 待补，Desktop 不硬造）

**判决：MCP server 以 mod 信封分发是对的（复用签名门 / 版本化 / 回滚，无需第二套安装器），
但「mod 声明 MCP server」需要 Platform 开一根新轴 —— 九轴闭集内没有能诚实承载它的轴，
因此本刀只出设计与待补清单，Desktop 侧不造替代物。**

### 12.1 现状（本刀不动）

```
config.mcpServers（用户手配：name/command/args/env/cwd/enabled/autoApprove）
   └ ToolService → McpServerManager.start()
        └ 逐个 stdio 连接 → listTools → translateMcpTool → McpToolProvider（kind:'mcp'）
             └ ToolRegistry.registerProvider（catalogRevision 递增）
```

用户手配面**保留不动**：手写 MCP 与 mod 声明的 MCP 并存，重名裁决同前两刀——**用户手写的赢**。

### 12.2 为什么不能复用 `tools` 轴（否决记录）

- `tools` 在上游 `PayloadRequiredAxes` 里：每个声明的工具名都必须有运行态绑定（一个 `VelaTool`）。
  而 **MCP 的工具清单只有连上服务器之后才知道**：manifest 里枚举等于把它冻死，服务器加一个工具
  用户就拿不到，且与 `translateMcpTool` 的动态注册路径打成两套。
- 贡献的实体也不是工具，是**一个要被 spawn 的进程**。把它塞进 `tools` 会污染工具名唯一性与
  类别可见性门的语义（一个「名字」背后没有工具）。
- `hooks` 轴是 seam handler，与「外部进程工具源」无关。信封只有 `module`/`agent`/`ui` 三节
  （strictObject），`ui` 归壳且语义错位——**没有第四节可发明**。
- 退而求其次的「pack 里再放一份 `velaros.mcp.json`」被否决：一个 mod 一份声明是铁律
  （`velaros.agent.mod.json` 已 clean break 退役），再开第二份 manifest 是走回头路。

### 12.3 设计（待 Platform 开轴后实装）

**① Platform：`AgentModContributionAxisNames` 加 `mcpServers`（九 → 十）**

```ts
const AgentModMcpServerContributionSchema = z.strictObject({
  /** 服务器 id：全宿主唯一键（与用户手配的 name 同一命名空间，冲突时用户赢）。 */
  id: TrimmedIdSchema,
  label: z.string().optional(),
  description: z.string().optional(),
  /** 传输方式闭集；v1 只放 stdio（远端 URL 传输涉及出网面，另开里程碑）。 */
  transport: z.enum(['stdio']),
  /** 可执行命令。相对路径按 pack 目录解析（宿主盖章，见 ②）。 */
  command: TrimmedIdSchema,
  args: tolerantArray(z.string()).optional(),
  /** 只允许**声明键名**，值由用户在设置页填（mod 不得内嵌密钥）。 */
  envKeys: tolerantArray(TrimmedIdSchema).optional(),
  /** 工具落哪个类别（走既有类别可见性闸门；越界剥除）。 */
  toolCategoryId: TrimmedIdSchema.optional(),
})
```

纯数据轴（进 `DataOnlyAxes`）：MCP server 声明不该带运行态绑定——它的「实现」是一个进程。

**② Desktop：宿主盖章与安全收窄（与二波 `subAgentTypes` 同构）**

| 面             | 判决                                                                                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `command` 解析 | 相对路径**必须**落在 pack 目录内（`assertSafeSegment` 同族校验）；绝对路径与 `PATH` 查找只对 `bundled-official` / `marketplace-signed` 开放——**未签名 pack 不许 spawn 任意系统命令** |
| `env`          | mod 只能声明键名，值走设置页（`mods.<modId>.*` 落盘面已就位）；mod 内嵌的 env 值一律剥除 + 诊断                                                                                      |
| `autoApprove`  | **不对 mod 开放**（恒 false）：自动批准是用户的授权动作，声明式旁路等于给 mod 发免审令                                                                                               |
| `cwd`          | 宿主盖章为 pack 目录                                                                                                                                                                 |
| 工具类别       | 只认已知类别，越界剥除回落 `general`；工具名冲突按既有工具名唯一性拒载                                                                                                               |
| 生命周期       | 停用 / 卸载 mod ⇒ `McpServerManager` 卸载该 provider 并关连接（与轴投影整批重放同一条：`setContributions` 形态）                                                                     |
| 重名           | **用户手配的赢**：同 id 时 mod 那条摘出可见集并留 `desktop.mod.mcp-server-shadowed-by-user-config` 诊断                                                                              |

**③ 落点**：`McpServerManager` 从「只读 config」改为「读 config ∪ mod 投影」，新增
`ModMcpServerProvider`（形态照抄 `ModSkillProvider` / `ModSubAgentTypeProvider`：声明权威 + 宿主盖章

- 诊断回 overview）。`DesktopAgentModSupportedAxes` 加一轴，`AgentModRuntime.bindSinks` 加一个落点。

**④ 门**：`check:agent-mods` 加一组断言（声明 → 连接可见 / 重名用户优先 / 未签名 pack 不许绝对路径
command / autoApprove 恒 false / 停用即断连），零真机。

### 12.4 Platform 待补清单（MCP 轴）

1. `protocol/mods.ts`：`AgentModContributionAxisNames` 加 `'mcpServers'`；新增
   `AgentModMcpServerContributionSchema` 并挂进 `AgentModContributesSchema`；导出类型。
2. `AgentModLoader`：`mcpServers` 进 `DataOnlyAxes`（纯数据轴，拒绝运行态绑定）。
3. `mods/AgentModProjection.ts`：补 `projectAgentModMcpServers()`（**带归属**：modId + 声明，
   别重复技能轴丢 modId 的老坑）。
4. `AgentModRegistry`：轴表加一格（`AgentModContributionAxisNames` 驱动，通常零改动）。
5. `test/protocol/mods.test.ts`：轴闭集断言从九条改十条。

上述五项落地后，Desktop 侧实装量 ≈ 一个 provider + 一个落点 + 一组探针（约半刀）。
