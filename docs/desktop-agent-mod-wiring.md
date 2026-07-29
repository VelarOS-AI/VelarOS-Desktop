# Desktop 侧 Agent mod 接线（两级注册机的宿主面）

> 上游权威：[mod-architecture-blueprint.md](./mod-architecture-blueprint.md)（裁决 9 / §3.4 两级注册机 / §3.5 设置页即注册表 / §3.7 数据生命周期）；
> 领域主干落地形态见 VelarOS-Agent 仓 `docs/agent-mod-trunk.md`。本文只记 **Desktop 这一侧怎么接**。

> **⚠️ 2026-07-29 进程拓扑判决：本文记的是当前接线现状，其中四处已被判取代，不得当作目标形态援引**
> （判决与「为什么」见 [kernel-contract.md §15](./kernel-contract.md#15-进程拓扑判决2026-07-29)，
> mod 侧影响见 [mod-architecture-blueprint.md §八](./mod-architecture-blueprint.md#八v6-修订2026-07-29-进程拓扑判决)）：
>
> 1. **§1 装配链的 `hostBridgeServer` / HostBridge**：能力 mod 改**进程内装载**，HostBridge 自进程**退役**。
> 2. **§4 降级语义的 `hasCapability('velaros.agent')` 分叉**：**双执行路合一，Solo 即唯一**，该保险删除。
> 3. **§5 的 `velaros.agent.mod.json` + Kernel ModStore**：折叠进**分节单文件 `velaros.mod.json`** 的
>    `agent` 节；**pack 管理 owner 从 Kernel 收归 Agent 主干 Loader**（两级注册机语义不变）。
> 4. **§5「需要代码的能力走 Kernel sidecar + HostBridge」**：随 1/3 一并取代。
>
> 未点名部分（宿主自述九轴、未接线轴诊断、builtin 投影同一性探针、设置页四态）**继续有效**。

## 一、装配链（改了哪几处）

```
Composition.createServiceBundle
  ├ new DesktopKernelRuntime()                     // 版本轴：kernelRuntime.version
  ├ new DesktopAgentModRuntime({versions, reader}) // Loader 立即就位（seams/registry 可注入）
  ├ createExecutionRuntime(…, agentModRuntime.seams)
  │    ├ promptRegistry = createBuiltInPromptRegistry()   // 显式持有（等价原默认注册表）
  │    ├ new ContextBuilder(promptRegistry, undefined, seams)   // turn-context:assemble
  │    └ new ExecutionService(…, { seams })                     // session:start / session:end
  ├ agentModRuntime.bindSinks({ tools, promptSegments })   // 投影落点
  └ new DesktopModService(kernelRuntime, agentModRuntime)  // 设置页门面

MainServices.warmup
  ├ hostBridgeServer.start() → kernelRuntime.setHostBridgeEndpoint
  ├ kernelRuntime.start()
  └ modService.assembleAgentAxis()   // listMods() → assembleAgentMods(loader 复用同一个)
```

**为什么 Loader 构造与装载分离**：拦截 seam 派发器必须在 `ContextBuilder` / `ExecutionService`
构造**之前**就位，而 pack 清单要等 Kernel 起来才有。因此构造期建空 Loader，warmup 期把 pack
装进同一个 Loader；`assembleAgentMods({ loader })` 支持这条路径。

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
覆盖本文六条接线契约（合法/非法 manifest、requiredAxes 拒载、未接线轴诊断、Kernel 缺席降级、
builtin 投影同一性）；不再是一次性构造探针。

## 四、降级语义

- Kernel 不可达 / `mods.list` 失败 → `assembleWithoutKernel(reason)`：只装 builtin，
  `degradedReason` 一路透到设置页；**不 brick 启动**。
- 零 pack → 同上（无诊断噪音）。
- 聊天执行同理：只有 `kernelRuntime.hasCapability('velaros.agent')` 为真才走
  `session.call(agent.execute)`，否则回落本进程 `SoloExecutionService`。

## 五、pack 布局与代码绑定

pack 目录里必须有 `velaros.agent.mod.json`（读取端口住 `storage/kernel/AgentModPackStore.ts`，
有界读取、不遍历、不写入）。**v1 不加载第三方代码绑定**：`tools` / `hooks` 是必需运行态载荷的轴，
纯数据 pack 声明它们会被 Loader 拒载并给可读诊断（这是设计行为，不是 bug）；需要代码的能力走
Kernel sidecar + HostBridge，不走进程内 import。

## 六、设置页四态（蓝图 §3.5）

`settings` 的 `mods` 标签是 `debugOnly`（开发者视图，不给普通用户强加 mod 心智）。
每行展示：`active` / `partial`（附缺席轴）/ `rejected`（附可读原因）/ `inactive`（未装载或被停用），
外加已生效轴、未接线轴、贡献条数。启停只改 Kernel ModStore 持久状态，`reloadRequired` 原样提示用户。
