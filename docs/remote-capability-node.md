# 远程能力节点(Remote Capability Node)

> **什么时候读它**:要让一台机器上的 Agent 去操作另一台机器时(典型场景:Mac 上跑大脑,
> Windows 上做构建 / USB Token 代码签名 / 只有 Windows 才有的软件)。
>
> 判决依据 = [kernel-contract.md](./kernel-contract.md) §15 原则一与 Ring 0 第 9 项。本文只讲
> 这条判决怎么落地成代码,不新增判决。

## 一、它是什么,不是什么

**是**:把另一台机器变成本机 Kernel 的**能力提供者**。远端只有手,没有脑——零会话权威、
零 Agent 主干、零上下文治理。所有推理、规划、会话账本仍然只在发起端一处。

**不是**:远程桌面,也不是第二个宿主。宪章 §15.2 判死「只有两种角色」:完整宿主与瘦客户端。
远程能力节点是**完整宿主的一种部署形态**(`velaros serve`),不是第三种角色。

反过来说也成立:如果两端都持有会话权威,那就违反了 §15 原则三「每份状态单一 owner」,
必然长出同步补丁链。远端不许有脑,是这条判决的直接推论,不是实现偷懒。

## 二、承载位:isolation 轴,不是第二条桥

宪章 §15 原则一:**进程边界是部署决策,不是架构决策**,承载位 = module descriptor 的
`isolation` 轴;换 isolation 值就换部署形态,descriptor 之外零改动。

Ring 0 第 9 项把三个合法值写死为 `in-process | worker | remote`。落地前代码里是
`'in-process' | 'worker' | 'sidecar'`——`sidecar` 是 HostBridge 时代的存量值,而 §15.2 已经
判决 HostBridge 自进程退役。因此本次落地:

- 补齐 `remote`(`packages/kernel/src/contracts/abi/module.ts`、协议 `CapabilityIsolationSchema`、
  mod manifest `module.isolation` 三处同源)。
- **保留 `sidecar` 不动**:`BundledKernelPacks` 里 agent / model / browser 三个 pack 仍靠它在
  `velaros serve` 下声明「provider 在产品进程里」。清退它是独立的一批活,与本次远程能力无关,
  混在一起只会把 diff 搅浑。这是**已知的宪章欠账**,不是遗漏。

### 为什么不是泛化插件桥

插件桥(External Agent Bridge v2)走的是「瘦客户端 → 宿主」那条路——网页里的模型是脑,
本机是手。本场景方向相同但**角色不同**:发起端是完整宿主,自带 Kernel 与主干。让完整宿主
去冒充瘦客户端,等于给自己强加远程语义的税(§15.3 明确反对),而且会绕开 Ring 0 权限 broker。

## 三、agent 面:统一走 MCP

不同 agent(Claude Code / Codex / VelarOS Desktop)要能用**同一套东西**操作机器。但
`isolation: 'remote'` 那条路天然要求调用方自带 VelarOS Kernel——外部 agent 永远不会有。
它们能说的唯一通用协议是 **MCP**。

所以分层是:**到 Host 只有 remote-node 一条线**(一套配对认证、一份审计、一个授权核心),
**agent 面统一是 MCP**。

```text
        ┌─ Claude Code ─┐
        ├─ Codex ───────┤   都只会说 MCP
        └─ Desktop ─────┘
                │  MCP
                ▼
        velaros-remote-mcp(本地 stdio 适配器)
                │  remote-node(配对认证 / 审计 / 幂等 / epoch)
                ▼
             Velar Host ── 操作这台电脑
```

agent 侧配置一次即可:

```jsonc
{
  "velaros-remote": {
    "command": "velaros-remote-mcp",
    "args": ["--url=ws://<host>:43180/v1/remote-node/ws", "--host=windows-main"],
    "env": { "VELAROS_REMOTE_NODE_PAIRING_CODE": "123456" }  // 只首次配对需要
  }
}
```

**MCP 边界上必须守住的一条**:MCP 只有 `isError` 一个布尔位。「结果未知」(连接在调用期间断掉,
操作可能已半执行)如果被压成普通报错,读到它的 agent 下一步几乎必然是重试——而一次可能跑了
一半的签名或构建,重试正是最不该自动做的动作。因此这一档在返回文本里说死,不靠布尔位表达。

Desktop 因为有 Kernel,可以额外走能力级路线(多一道 Ring 0 权限闸);其余 agent 走 MCP。

## 四、交付形态:bundled mod,默认不启用

宪章 §15 原则四(万物收敛为 mod 轴)与 §16.3(不默认常驻)。远程能力**不是 Desktop 的一部分**:

- `defaultEnabled: false` —— 装了但默认关着,设置里一键启用,免重启。
- 启用才建连接、才注册工具、设置分组才出现;停用即断连、整批摘除工具面,用户面零痕迹。
- 领域代码全在 `@velaros-ai/remote-host/composition`,Desktop 只剩薄壳允许的三类(§16.2
  薄壳可拆铁律②):**端口适配**(safeStorage 凭据、工具面 sink)、**注册行**(类别身份 +
  bundled 清单一行)、**门控谓词**。换个宿主提供同样三类端口即可原样接走。

配置住 mod 自己的设置分片(`ui.settings` 四型字段),不再有独立配置文件——停用后按 mod 体系
孤儿保全,重新启用原样复活。

> **顺带开的一格基建**:随包 mod 原先在 `AgentModPackStore` 三处硬写 `ui: null`,于是「装了才
> 出现的设置页」对随包能力整体缺席——而随包恰恰是**唯一能贡献工具的档位**(磁盘包拿不到工具
> 绑定,`PayloadRequiredAxes` 直接拒载)。现在 `ui` 节透传,后续随包 mod 都能声明设置分组。

**第一版只支持一台远程主机**:设置轴的全部表达力就是 toggle / select / text / number 四型标量,
可增删的主机列表编辑器要走 T3 侧栏,那是下一步。

## 五、两侧形态

```
Mac(完整宿主 / 脑)                      Windows(能力节点 / 手)
┌────────────────────────────┐          ┌────────────────────────────┐
│ Agent 主干                  │          │ velaros serve(无头组装)    │
│  └ ToolRegistry             │          │  └ Kernel + 能力模块        │
│      ↑ registerProvider     │          │      ↑ permission broker    │
│  RemoteHostToolProvider     │          │  RemoteNodeServer           │
│      ↓ invoke               │          │      ↑                      │
│  RemoteNodeClient ─────────────WSS──────────┘                        │
│  RemoteNodeIsolationAdapter │          │  审计 JSONL / 配对 / 设备密钥 │
└────────────────────────────┘          └────────────────────────────┘
```

包:`@velaros-ai/remote-host`,三个子路径——`./node`(被调侧)、`./client`(主调侧,能力级)
与 `./mcp`(agent 面适配器),共享 `./`(编解码 / 密钥 / 清单摘要)。wire 契约住
`@velaros-ai/kernel/contracts/protocol` 的 `remote-node.ts`。

### 工具为什么不走 kernel 模块注册

`KernelModuleHost.registerModule` 在 `start()` 之后会抛 `MODULE_STATE`——**模块必须在开机前
注册完**。而远程主机是开机之后才连上的,清单也可能在运行期变化。所以:

- **工具面走 `ToolRegistry.registerProvider` / `unregisterProvider`**(连上注册、断开摘除、
  清单变更重投影),这条路本来就是动态的,mod 工具用的也是它。
- **`isolation: 'remote'` 的 kernel 模块**适用于开机期就知道能力面的部署(`velaros serve`
  自身消费远程节点),Desktop 侧留待清单缓存落地后接入。

两条路都在主干的注册机上,没有第二条注入路(§15 原则二)。

## 六、安全模型

### 认证:配对一次,之后签名

| 阶段 | 机制 |
| --- | --- |
| 配对 | 6 位配对码,5 分钟 TTL,5 次失败锁 30 秒;Client 交出 **Ed25519 公钥** |
| 每次连接 | Node 下发随机 challenge,Client 用私钥签名应答 |
| 长期凭据 | **私钥永不上线**,不进协议帧、不进日志、不进模型上下文 |

与插件桥的关键差别:插件桥的设备令牌是长期 bearer,每次连接明文重发,永不轮换。跨机链路上
不该存在可重放的长期秘密,所以这里换成了挑战应答。

已知修正:插件桥里「重新发起配对会重置失败计数器」是个洞,本实现不复制该行为。

### 网络层

**优先用 Tailscale / WireGuard 一类私有覆盖网承担加密与网络隔离,不要把节点裸露到公网。**
v1 刻意不自建 TLS/PKI:局域网自签证书的分发与 pinning 是长期运维负担,而覆盖网直接给到双向
加密 + 设备身份。绑定地址可配置,默认仍是 `127.0.0.1`——**必须显式配置才会对外监听**,
不装覆盖网的用户不会因为升级而误暴露。

### 授权:两道闸,都默认拒绝

1. **发起端(Mac)**:工具调用照常过 `ApprovalPort`(宪章 §4,Desktop 适配器 = execution 本体),
   危险操作弹确认卡。走 kernel 模块那条路时还会先过 Ring 0 permission broker。
2. **执行端(Windows)**:节点自己的 permission broker + 配置开关,默认全拒。

发起端批准**不等于**执行端放行。这台机器的主人始终保留最终否决权。

### 审计

节点侧 append-only JSONL,按 UTC 日轮转,每次调用落一行:时间、callId、clientId、能力、
操作、状态、耗时、错误码。**永不记录 input / output**——签名 PIN、令牌都可能在里面。

### 铁律

- **Token PIN、私钥、凭据永不进协议帧、日志、配置文件或模型上下文。** SafeNet 一类弹窗
  出现时由人在 Windows 上当场输入。
- 路径型 RPC(如 `mods.installFromDirectory` 收裸文件路径)**不过远程网关**;远程装 mod 是
  另一个需要签名验证的议题。

## 七、可靠性

跨机链路和本机 socket 不是一回事,以下每条都是必需项而非打磨:

| 关注点 | 做法 |
| --- | --- |
| 幂等 | `callId` 由 Client 生成(UUID),Node 侧去重表(上限 256,FIFO 淘汰);重复 callId 不二次执行,已完成的回放结果 |
| 超时 | 调用携 `deadlineMs`,Node 侧 watchdog 到期 abort;Client 侧稍长的兜底超时 |
| 取消 | `cancel` 帧 abort 对应 AbortController;**每个 callId 有且仅有一帧终态 result** |
| 重连 | 指数退避 + 抖动;`ProtocolMismatch` / `Unauthorized` 两个关闭码不重连(重连无用) |
| 重启检测 | Node 每次启动换 `epoch`;epoch 变了则在途调用按 **`NODE_RESTARTED`「结果未知」** 上抛——一个可能跑了一半的签名或构建必须**可见地存疑**,不许静默当失败 |
| 心跳 | Client 主动 ping,Node 侧空闲超时关闭;半开连接不会伪装成空闲 |
| 队头阻塞 | 消息并发处理,只有能力执行进有界池;cancel 与 ping 永不排在长调用后面 |
| 新鲜度 | 清单摘要 `revision` 变了则旧 revision 的在途调用被拒(与 surface-protocol 的 catalogRevision 同一纪律) |

## 八、Windows 侧欠账(已知,未做完)

补齐能力面之外,以下是**尚未处理**的平台差异,排期前别当它们已经好了:

- `chmod 0600` 在 Windows 上是静默 no-op。凭据文件目前只靠 `%APPDATA%` 的按用户隔离,
  需要改用 ACL(`icacls`)或 DPAPI。
- computer-use 权限模型是 macOS 形状(辅助功能 / 屏幕录制)。Windows 需要的是「是否在交互式
  会话」——**节点必须以登录时启动的方式部署(Task Scheduler at-logon / 启动项),不能装成
  Windows 服务**,否则 session 0 里的 helper 根本看不到桌面,截图与输入全部失效。
- `serve-host` 目前不暴露 browser 能力(`tool-gateway` 显式排除)。GlobalSign 的 Edge IE 模式
  页面即便接了 browser 也够不着 CDP,那部分要留给截图 + 点击,或后续的 Windows UI Automation
  能力模块。

## 九、当前交付状态（2026-08-06）

**已落地**

| 位置 | 内容 |
| --- | --- |
| `kernel/contracts/abi/module.ts` | isolation 轴补 `remote`；`KernelModuleIsolationValues` 作为校验单源 |
| `kernel/contracts/protocol/remote-node.ts` | 全部 wire 契约（22 个 schema，已进快照基线：29 → 51） |
| `kernel/runtime/host/dependency-resolver.ts` | descriptor 校验改读单源（原先硬编码数组会让 `remote` 类型合法但校验被拒） |
| `packages/remote-host`（新包） | `./node` 服务端 + `./client` 客户端与 isolation 适配器 + 共享编解码/密钥/清单摘要 |
| `packages/serve-host` | 节点监听面、能力派发器、清单来源、配置开关与控制页配对入口 |
| `packages/system`、`packages/project` | 两份命令策略都补了 Windows 危险命令与只读命令词表 |
| `packages/remote-host/src/mcp` + bin `velaros-remote-mcp` | agent 面 MCP 适配器（Codex / Claude Code 走这条） |
| `packages/remote-host/src/composition` | 领域服务 + bundled mod 定义（`defaultEnabled: false` + `ui.settings`） |
| `apps/desktop`（薄壳） | safeStorage 凭据端口、工具面 sink、类别身份注册、启停门控 |

**没做完，别当它已经好了**

- **只支持一台主机**：设置轴四型标量表达不了可增删列表；多台要 T3 侧栏渲染器。
- **配对码走设置页文本框**：一次性、5 分钟过期，配对成功后连接改用密钥签名，但它会留在设置值里直到手动清空。真正需要藏的私钥从不经过这里（在 safeStorage）。
- **`isolation: 'remote'` 适配器在 Desktop 侧未接线**：`registerModule` 必须在开机前调用，而清单要连上才知道。Desktop 走的是 ToolProvider 那条路；适配器目前只对开机期就知道能力面的部署（`velaros serve` 自身消费远程节点）可用。接 Desktop 需要先做清单缓存。
- **`progress` 帧没有生产者**：`RemoteNodeCapabilityInvoker` 端口没有进度通道，协议里的 `progress` 目前无人发送。长任务先用 system 包已有的后台任务三件套（`run` + `listTasks` + `terminateTask`）。
- **清单热切换要重投影**：`createKernelCallableCapability` 建的是闭表，`manifest_changed` 只发事件，重注册由装配层负责。
- **`packages/remote-host` 不在 eslint 覆盖范围**（`eslint.config.mjs` 没有对应域 glob），目前只有 tsc + arch-guard 把门。
- **`sidecar` 隔离值仍在**（§15.2 已判其退役），清退是独立一批。

## 十、相关

- [kernel-contract.md](./kernel-contract.md) §15 进程拓扑判决 / §4 ApprovalPort / Ring 0 第 9 项
- [web-agent-bridge.md](./web-agent-bridge.md) — 另一条方向(瘦客户端 → 宿主),别和本文混淆

## 十一、下一个解耦目标:浏览器扩展桥

同一条判决（§15 原则四）也适用于扩展桥，但它**不是一批能搬完的**，先记清体量再排期：

- 散在 Desktop 的 **22 个文件**（`grep -rl ExternalAgent apps/desktop/src`）。
- `assembleExternalAgent` 吃 **9 个运行时依赖**：execution / tool / config / memory / knowledge /
  system / workspace / cloudAccount / 网页桥准入谓词。

**真正的阻塞不是"搬文件"，是那 9 个依赖。** 一个需要 9 个宿主运行时的 mod 不叫可插拔，只叫
"写在别处的 Desktop 代码"。所以顺序必须是：① 先把依赖收敛成窄端口；② 再把领域判断搬进包；
③ 最后才是 manifest 与启停。跳过①直接搬，只会把耦合从 import 换成构造参数。

### ① 已完成（2026-08-06）

量完之后发现耦合比看上去轻：**九个依赖里有五个一个动词都没有**（`memoryRuntime` /
`knowledgeRuntime` / `systemRuntime` / `workspaceDomainService` / `workspaceKernelRegistry` /
`browserRuntime`），它们只是 `ToolContextBuilder.buildToolContext` 的入参，借道桥透传。
真正的依赖是那一次调用，不是这个服务。

- `WebConversationToolService` 的 12 个运行时成员收敛成 `WebConversationSessionPort`
  （`fingerprint` / `build` + 一格宿主隐藏名），运行时落到 composition 侧的端口实现。
- `ExternalAgentBridgeService`（1333 行）**本来就是端口形状**——构造面全是闭包，零 Electron
  导入，零领域服务。它已经是可搬的。
- 顺手修了两格「装了才有」被违背的地方：桥不可用时开机不再绑 `127.0.0.1:43137`；renderer 的
  状态 hook 按插件可用性门控，桥缺席不再每次挂载抛未处理 rejection。
- 新增 `check:external-agent` 探针（8 个断言）。**探针能跑本身就是解耦到位的证据**——以前起
  这条链路要先起半个 Electron 主进程。

**九个依赖已全部收敛完**：`assembleExternalAgent(deps)` 现在只要三格端口 + 一个结构化工具
注册表，装配面不再出现任何 Desktop 运行时类型（探针第⑨条把这七个类型名列成禁词，回流即红）。

| 端口 | 动词 | 收敛掉的 |
| --- | --- | --- |
| `WebConversationSessionPort` | `fingerprint` / `build` + `hostHiddenToolNames` | execution / config / memory×2 / knowledge / system / workspace×2 / browser / dispatchSubAgent |
| `ProviderWorkspacePort` | `listSessions` / `release` / `activate` | `workspaceRootService` 的 7 个动词 |
| `BridgeHostIdentityPort` | `isAvailable` / `authorizeAccess` / `resolveExtensionRoot` + 版本/edition | `cloudAccountService` / `getWebAgentBridgeAccess` / artifact store / updateChannel |

唯一剩下的 Electron 直用是目录选择器（宿主 UI 能力，没有别处可去）。`IpcDefinition` 还没有
`when` 谓词，适配器目前无条件注册——真要做到"停用即消失"，这一格得开。

### 还有一件更大的事：桥有两份实现

`packages/serve-host/src/extension-bridge.ts`（853 行）是**同一个 External Agent Bridge v2 的
第二份完整实现**——同协议、同配对、同 provider-owned surfaces，两边都 import 同一个
`ExternalAgentBridgeProtocolVersion`（所以 wire 版本漂移不了，但实现会）。

它只要 **3 个依赖**，其中一个是 `VelarHostToolGateway`。差别的根源只有一个：serve-host 把工具
执行投影到 **Kernel capability ABI**（`toolName → {capabilityId, operation}` 一张表 +
`session.call`），能力面归能力模块持有、路由归 Kernel；而 Desktop 投影到 `buildToolContext`，
那个函数的入参表要八个具体领域服务。**九依赖问题的全部来源就是这一次调用。**

所以终局大概率不是「把 Desktop 那份做成 mod」，而是**两份合一**：一份实现，两个宿主消费。
在那之前别往任何一份里加新功能——加一次就要抄一次。

### 合并前已铺好的三格（2026-08-06）

1. **wire 契约漂移已机械拦截**。同一套 provider-owned surface 契约有两份（Desktop 的
   `@velaros/ipc` 是 TS interface，Platform 的 `@velaros-ai/surface-protocol` 是 zod
   strictObject），逐字段核对相同但没有任何东西拦着它们分叉。现在
   `external-agent/WireContractParity.ts` 用四条双向可赋值断言把它们钉死，任一侧改动即编译红。
   *这个门验证过真的会咬*（故意造不匹配 → `true 不满足 never`）。
2. **领域层对 Desktop 主进程 import 归零**。`WebConversationToolService` / `SessionPort` 已按
   `TContext` 泛化，工具注册表换成 Platform 的结构接口，描述压缩直接引 Platform。只剩
   `ProviderWorkspaceCatalog` 的空间语义（`@shared/capabilities`）——那是真正的 Desktop 知识，
   要么随描述符表一起进包，要么再收一个端口，需要单独决定。
3. **停用态的 IPC 行为已钉住**。原以为要给 `IpcDefinition` 加 `when` 谓词跳过注册——**那是错的**：
   不注册会让 renderer 的 `invoke` 在 Electron 层 reject（不是 `result.ok === false`，是未处理
   rejection）。仓库里 `agent-engine` 早就是正确形态：谓词传进 adapter，**拒绝也是应答**。桥这边
   `getStatus` 报 disabled、`startPairing` 抛 AppError、`disconnect` 正常收束，本来就对，探针
   第⑩条把它锁住。

4. **入站 wire 已在观察中**。`WireContractObserver` 用 surface-protocol 的 schema 跑
   `safeParse`，**只告警不拒绝**：放行仍归手写校验，观察器的判决不参与。两条硬约束——绝不记录
   载荷值（工具入参是用户真实内容），同一形状同一组问题只报一次且上限 32 条。

### 硬切的判据（下一步怎么决定）

跑一到两周真实流量，看 `ExternalAgentWireParity` 这个 tag 有没有告警：

- **零告警** → 直接把 `normalizeWebWireToolCallEnvelope` 换成 surface-protocol 的 schema 解析，
  删掉观察器与 `WireContractParity`，两份 wire 合一。
- **有告警** → 告警里的 `path` + `code` 直接指出哪个字段的历史宽容行为要保留。先改 schema
  （或修扩展），再切。**不要改断言去迁就现状**。

这一步之后才轮到搬代码：`ExternalAgentBridgeService` 本来就是端口形状、零 Electron 导入，
领域层对 Desktop 主进程的 import 也已归零，搬运届时是机械动作。
