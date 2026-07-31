# Agent Engines 蓝图：外部 agentic CLI 引擎接入（Claude Code / Codex，pi 留口）

> 上游判决：[kernel-contract.md §17](./kernel-contract.md#17-外部-agent-引擎判决2026-07-30)。
> 本文是实施蓝图：分层、契约形状、引擎事实、执行链路、空间 spine、分批分工。
> **实现者能动性 mandate 对本文全文生效**：方向参考，实现者一手判断更高；推翻判决级内容须先并回
> kernel-contract §17，推翻蓝图级形状须同步修实本文（活文档纪律）。

## 一、定位（一句话版）

把 Claude Code / Codex 这类**完整外部 agent**（自带工具、自管上下文与压缩、有自己的会话账本）
以「**执行体（executor）**」身份接入：**以对方为主体，Velar 打辅助**——渲染增强、原生审批、
登录探针、记忆注入、工作区绑定。对标物 = VS Code / JetBrains 嵌入 Codex/Claude Code 的形态；
仓内同哲学先例 = 浏览器扩展桥（`packages/ipc/src/externalAgentContracts.ts`，provider 为主体 +
Desktop 工具委托）。

三个刻意**不做**的方向（否决记录）：
- **不接模型适配器层**：它们不是补全端点，塞进 ModelRuntime = 双 agent loop 打架（工具/上下文/审批三双份）。
- **不走 MCP 当主路**（`codex mcp-server` 可让用户手配尝鲜，写文档即可）：同步工具调用挂整轮、无探针自愈、无续跑、无原生审批。
- **不派子 agent 当主形态**：派工是引擎落地后的廉价副产品（exec 一次性方言 + task.lifecycle），不是主干。

## 二、命名与归属

| 项 | 判决 |
| --- | --- |
| 层名 | **`agent-engines`**；`ExternalAgent*` 前缀已被浏览器扩展桥占用（externalAgentContracts.ts），禁止复用 |
| 引擎 id | `'claude-code'` \| `'codex'`（`'pi'` 预留，只留枚举口不预写代码） |
| 空间 | 第五预制空间 **`engine`**（外部引擎空间），主场 surface；多宿主见 §八 |
| 代码归属 | v1 = Desktop wing `apps/desktop/src/main/agent/engines/`；**抽取判据 = 独立消费者成真**（game 独立宿主 / kernel-serve headless）时按抽取地图升 Platform 包 |
| 复用 | 探针/安装引导/ShellEnv 整层复用 `apps/desktop/src/main/agent/connectors/cli/`（`CliConnectorDefinition` 的 probe/setup 原样吃进 descriptor） |

## 三、分层与文件地图

```
apps/desktop/src/main/agent/engines/          ← surface 中立核心（不知道谁在消费它）
├─ types.ts                    契约单源：EngineId/EngineDescriptor/能力位图/
│                              EngineDialectAdapter/EngineDriver/WAL 记录/挂起审批
├─ descriptors.ts              两引擎声明式描述符（纯数据：连接器+调用模板+沙箱档+能力位图）
├─ dialects/
│  ├─ claudeAgentSdk.ts        Claude Agent SDK 事件 → AgentEvent；canUseTool → 审批桥
│  ├─ codexAppServer.ts        codex app-server JSON-RPC → AgentEvent；审批请求 → 审批桥
│  └─ index.ts                 方言注册表：按 descriptor.dialect 造适配器
├─ EngineDriver.ts             进程生命周期：spawn/探针/startTurn/approve/cancel/reattach
├─ EngineSessionLedger.ts      turn WAL 折叠/串行化/不变量（**零 fs**，持久化经注入端口）
├─ EngineSessionService.ts     按 sessionId 服务的唯一 owner：driver 实例注册表、
│                              per-session 互斥、审批路由、reattach
└─ index.ts

apps/desktop/src/main/storage/agent/
└─ engineTurnWalStore.ts       WAL 读写源（member `engine/` 分区）。**位置是架构守卫要求**：
                               主进程持久化文件访问只许在 storage/ 下发生，账本层只做逻辑。

宿主 surface（只挂视图与增强，禁自起 driver）：
├─ engine 空间（主场，folder 声明式绑定 engineId+workspaceRoot）
├─ workbench（后续里程碑：侧栏挂绑定当前项目根的引擎会话，类 VS Code）
├─ game 空间（它立项后同款，零新设计）
└─ 派工副产品（后续：Velar 会话 dispatch 一次性 exec）
```

## 四、核心契约形状（types.ts 为准，本节是方向参考）

```ts
type EngineId = 'claude-code' | 'codex' | 'pi'   // pi 只占枚举，不实现

interface EngineDescriptor {
  id: EngineId
  name: string
  connector: Omit<CliConnectorDefinition, 'toolName'>  // 复用 executable/probe/setup；去掉
                                                 // toolName——引擎不暴露成 agent 工具（地基批修正）
  dialect: 'claude-agent-sdk' | 'codex-app-server' | 'jsonl-exec'  // 富档×2 + 朴素档(pi 预留)
  invocation: {                                  // 全部是数据；旗标漂移改声明不改代码
    dialectArgs: readonly string[]               // 起富档传输通道的参数（codex=['app-server']；
                                                 // Agent SDK 自己 spawn CLI 故为 []）（地基批新增）
    turnArgs: readonly string[]                  // headless 单轮参数模板
    resumeArgs: readonly string[]                // 续跑参数模板（占位符 {sessionId}）
  }
  sandboxProfiles: {
    default: readonly string[]                   // 工作区内自动、区外拦截
    unattended: readonly string[]                // 跑分/无人值守档
  }                                              // 危险旗标（skip-permissions/bypass-sandbox）不进任何档
  capabilities: {                                // 能力位图：UI 与跑分按此诚实降级
    streaming: boolean; toolEvents: boolean; approvalCallback: boolean
    resume: boolean; mcpConsumer: boolean; costReport: boolean
  }
  sessionHome: string                            // 引擎自家账本目录（不搬家，只登记）
}

interface EngineDialectAdapter {                  // 一方言一文件，只做翻译，禁长业务
  startTurn(req: EngineTurnRequest): AsyncIterable<EngineStreamItem>
  reattach(req: EngineReattachRequest): AsyncIterable<EngineStreamItem>
  approve(approvalId: string, verdict: EngineApprovalVerdict): Promise<void>
  cancel(): Promise<void>
}
// EngineStreamItem = { seq: number } ∪ AgentEvent 子集 ∪ { kind:'approval-request', ... }
// 归一化目标 = **AgentEvent 子集**（@velaros-ai/core/types），不自造第二套事件词汇——
// 由此 ChatStreamBridge / chatStreamProtocol / 快照回放 / 渲染卡片全复用，零第二渲染路。

interface EngineTurnWalRecord {                   // turn 开始前先写（WAL 纪律）
  velarSessionId: string; engineId: EngineId
  engineSessionId: Nullable<string>              // 首轮为 null，引擎回报后补写
  turnSeq: number; lastEventSeq: number; deliveredTextChars: number
  pendingApprovals: EnginePendingApproval[]      // 重启后据此重建确认卡
  startedAt: number; state: 'running' | 'completed' | 'aborted' | 'failed' | 'orphaned'
}
```

## 五、引擎事实清单（实现日必以 `--help` 与官方文档核实——两家旗标漂移快，此表只锁形态）

| 面 | Claude Code | Codex |
| --- | --- | --- |
| 嵌入正道 | **`@anthropic-ai/claude-agent-sdk`**（底下 spawn 本地 CLI，复用用户登录态；类型化流 + `canUseTool` 审批回调 + 进程内 MCP） | **`codex app-server`**（stdio JSON-RPC，`thread/start|resume` / `turn/start` / 事件流 / 审批请求）；薄客户端自写，`@openai/codex-sdk` 仅为 exec 包装不适合作常驻协议 |
| headless 兜底 | `claude -p --output-format stream-json --include-partial-messages` | `codex exec --json` |
| 续跑 | `--resume <sessionId>` | `codex exec resume <sessionId>` / `--last` |
| 权限/沙箱 | `--permission-mode acceptEdits` + `--add-dir <root>`；危险旗标 `--dangerously-skip-permissions` **禁默认** | `--sandbox workspace-write` + approval policy；危险旗标 `--dangerously-bypass-approvals-and-sandbox` **禁默认** |
| 登录 | 浏览器 OAuth（交互式 `claude`）或 `ANTHROPIC_API_KEY`；`claude auth status` 已稳定，可直接当 `authArgs=['auth','status']` | `codex login`（ChatGPT OAuth）；`codex login status` 可直接当 authArgs |
| 审批值域 | `canUseTool` 回调；default=`acceptEdits`、unattended=`dontAsk`（未批即拒） | `--ask-for-approval` 当前值域 = `untrusted | on-request | never`；default=`on-request`、unattended=`never` |
| 自家账本 | `~/.claude/projects/` | `~/.codex/sessions/` |
| 凭据 | 全在 CLI 侧（钥匙串/家目录），Velar 零经手零注入——与 BYOK 商业口径一致 | 同左 |

Codex 薄客户端初始化时保留 `capabilities.experimentalApi: true`：这是本实现使用 app-server V2
thread/turn 流与实验性审批字段的前置，不是绕过权限的危险开关。官方 `send-message-v2` 调试流同样
以该值初始化；命令审批文档也明确只有开启后才会下发实验性的 `additionalPermissions`。
出处：[Codex app-server V2 调试流](https://learn.chatgpt.com/docs/developer-commands#codex-debug-app-server-send-message-v2)、
[command execution approvals](https://learn.chatgpt.com/docs/app-server#command-execution-approvals)。

## 六、执行链路

```
ChatService.handleSend（apps/desktop/src/main/chat/Service.ts:292）
 ├─ hook 记录 / turn-context commit / 记忆召回 / 记忆证据采集   ← 四件事对 engine 会话全保留
 └─ 按会话执行体绑定分流：
      engine 会话 → EngineExecutionCoordinator.run（新，ExecutionCoordinator 的同级兄弟）
      其余        → kernelSessionBridge.send（原路，一字不动）
```

- **分流键 = 主进程从 `folders.json` 权威读取的会话执行体绑定（folder 声明）**，空间和发送
  payload 均不参与路由、renderer 无法据此伪造——这一条使 workbench/game 多宿主免费。执行路由
  使用严格读：文件存在却不可读/损坏、任一 entry 的 `executionBinding` 存在却非法、同一 member
  重复归属时一律 fail-closed，禁止把权威源失效降级成「没有绑定」后误进 Solo。非权威 UI 恢复读
  可以跳过坏 entry；它不得参与路由。
- turn-context chips 与记忆召回结果改为**文本前缀**拼进发给引擎的 prompt（引擎无感知）。
- engine 的记忆召回是可等待入口，但有 **≤2s 硬预算**；超时即跳过注入，本轮不阻塞、不重试，
  任意召回失败都不得拦发送。Solo 继续走原 fire-and-forget 行为，零变化。
- EngineExecutionCoordinator 继承 ExecutionCoordinator 头注释的三条不变量 + 多宿主一条：
  1. **流事件只走 chatStreamProtocol 帧**（经 ChatStreamBridge，不旁路——否则复刻「后台会话答案永不落盘」事故）；
  2. **一次发送一次 run**（per-session 互斥在 EngineSessionService）；
  3. **中止/失败也走完终态帧**；
  4. **一条引擎会话只有一个 driver 实例/一把互斥/一条流**，surface 只做视图，关面板不杀 turn（reattach 语义覆盖「关了再开」）。

## 七、审批桥与持久化

- canUseTool / applyPatchApproval → EngineSessionService 登记挂起审批（**先落 WAL**）→ 发既有确认帧
  → 用户在原生确认卡上批 → `Chat_Provide*` 按会话种类路由回引擎协调器 resolve。
- **WAL 纪律**：turn 开始前先写记录；app 崩溃/重启后凭 WAL + 引擎原生 resume 走 `reattach()`
  补收或补拉结果，不留半孤儿（内部引擎的「并发会话丢答案」事故在外部引擎上的预防版）。
  WAL 文件不存在才等于空；文件存在却读失败必须抛出，禁止把读失败伪装成「无 turn / 无审批」。
  renderer 恢复 engine 会话时会主动向主进程查询确认态，覆盖“WAL 已落、确认帧尚未发出就崩溃”
  的窗口；主进程在任何确认查询返回前先完成 `running → orphaned` 与旧 resolver 清卡，只有原生
  协议随后重发的审批才可能重新成为可操作卡。并发恢复查询由协调器单飞，禁止重复起流。
- 挂起审批持久化与恢复遵守引擎协议的真实不对称：
  - **Codex**：`thread/resume` 后 app-server 重发待审批请求，Velar 先让旧卡失效，再以重发的原生
    RPC id 写 WAL、重建可操作确认卡并续跑；
  - **Claude Code**：原 SDK 进程亡故后旧 `canUseTool` resolver 不可恢复；只补收已持久化结果，
    清掉失效审批，发 `aborted` 终态并复用「上一轮已中断，请重新发送」提示，**禁止伪装可批**。

## 八、空间 spine（engine 第五空间）与治理边界

descriptor 定调（单源 `apps/desktop/src/shared/capabilities/DesktopCapabilityScopeDescriptors.ts`）：
`binding:'root'`（绑项目根）/ `toolScope:'engine'` **专属新档且类别为空集**（= Velar 工具零注入的
机械表达）/ `memoryScope:'project-root'`（复用）/ turnContextSourceIds 最小集（实现者定）。

**地基批落地补充（三处形状定案）**：
- **类别空集的机械表达 = 判定入口一票否决**，不是给每条规则补 `deniedIn`。
  `DesktopToolSpacePolicy` 的 `VelarToolFreeSpaceToolScopes`（当前 = `{'engine'}`）在
  `canUseToolCategoryInSpace` / `isCategoryDefaultForSpace` / `isToolCategoryHiddenByWorkspaceIsolation`
  三处最先短路，`DesktopAgentRuntimePolicy.getResidency` 同步清空常驻集（否则
  `ResidentControlToolNames` 会在「零注入」上开一个控制工具口子）。逐条补 `deniedIn` 的做法
  被否决：新增类别忘一次就是判决的静默破口。
- **turnContextSourceIds 最小集 = `['task.lifecycle','memory.recall']`**（跨空间共有的地板）。
  项目根 / 文件触碰两源刻意不给：引擎在同一个根上自己跑工具，比 Velar 的 watcher 更早知道
  自己改了什么，再拼一份 chips 只会自相矛盾。
- **「默认不出现」需要一个机械口**，否则注册 descriptor 当天 engine 就会出现在启动页与侧栏
  「添加工作区」菜单里。新增 `SpaceDescriptor.availability: 'default' | 'gated'`，engine 为
  `gated`，`spaceRegistry.listDefaultAvailable()` 供产品入口列表使用（`WORKSPACE_SPACE_ORDER`
  已改读它）。**刻意与枚举合法性分离**：gated 空间仍是合法的持久化与 IPC 取值，门关上不会把
  存量会话打成非法数据。真正的启用门（载体、开关位置）仍归大块批。

分派点清单（照 §16.2 裁决五的五点，对 engine 逐一复核，多两条存储/契约）：
① `DesktopCapabilityScopes.ts` 的 `WorkspaceSpaceKind` 扩值 + descriptor 单源 + `SpaceToolScope` 扩 `'engine'`；
② `DesktopToolSpacePolicy.ts` 映射加行；
③ `DesktopAgentRuntimePolicy.ts` 的硬分派点（game 批已改 `binding==='root'` 查表的，engine 自动继承；未改的补）；
④ 空间切换器三项硬编码数组 + action 闭集扩第五段（**受启用门控，未启用不可见**）；
⑤ `ChatWorkspaceStageChrome.tsx` 舞台挂载（engine v1 舞台 = 会话面板为主，中央可放探针/引导卡）；
⑥ `PathService` member 分区加 `engine/`（WAL 与映射落盘）；
⑦ ipc 各 space union（`DesktopCapabilityScope` / hook contracts `space?` 等）。

**⑦ 的判据（地基批定案）**：语义是「空间**全集**」的扩，语义是「某功能只支持这几个空间」的
**不扩并留一行注释说明为什么**。据此 `DesktopCapabilityScope` 已扩 `'engine'`（它与
`WorkspaceSpaceKind` 逐字同底，`desktopChatContracts` / `desktopScheduledTaskContracts` /
`desktopFlaggedTaskContracts` 经别名自动跟随）；hook 的 `create_scheduled_task.space` 与
`pet_create_scheduled_task.space` **不扩**（定时任务由 Velar 自己的无人值守 runner 执行，
engine 的执行体是外部进程）；`WebConversationWorkspaceSpace` **不扩**（网页 agent 桥的执行体是
远端 provider，与本机引擎是两个主体，不能绑同一条会话）。

**治理边界**：engine 会话不进上下文治理 v2 / 压缩 / handoff（引擎自管，Claude Code 有 auto-compact）；
不注册进 `ContextGovernanceSessionRegistry`；renderer 对 engine 关闭 goal mode，主进程还会按
`folders.json` 拒绝 handoff、活动上下文治理与目标生命周期入口；Velar 工具注册表对其零注入。

**folder 边界**：`executionBinding`（engineId + workspaceRoot）创建后不可变；换引擎或目录必须新建
folder。renderer 的拖动/合并原语对 engine↔solo、不同 engine 或不同 workspaceRoot 一律拒绝，
主进程保存门还会逐 member 比较前后绑定并拒绝重复归属，避免绕过 UI 后让一条会话混入两种执行账本。
新绑定的 `workspaceRoot` 必须存在且是目录，并拒绝文件系统根与用户主目录。存量数据若已有重复成员
归属，主进程不猜测删除哪一份：错误会带出 `folders.json` 路径，要求先备份、从重复 folder 中移除
该 member id 后重启；在修复前所有权威写入与受影响路由保持 fail-closed。

## 九、交付形态与验收

- **交付**：随包能力 + 设置中的高级运行时开关。判决锁四条行为：**默认不出现、启用才可见、
  停用净退场、关门时运行中 turn 仍完整发出 aborted 终态并把 WAL 收敛到终态**，不得遗留
  「执行中」僵尸。关门从 `folders.json` 枚举全部 engine member，连尚未创建 driver 的 orphaned
  turn 也改成 aborted 并清空失效审批；应用以关闭态启动时重跑同一清场事务，覆盖上次退出发生在
  异步关门尚未收敛的窗口。后续空间注册轴成熟时可迁 bundled-official mod pack，不改变行为合同。
- **验收口径（本阶段）**：`bun run typecheck` 触碰文件口径（跨仓中间态已知红，勿代修）+ lint +
  相关 check；**不跑 agent-lab 电池**（用户明令）；真机冒烟由实现者自证（截图/转录）。
- **后续验收**：journey-engines 独立套件 + 四引擎对比套件（论文对照），**不并入 friction 默认门**。

## 十、分批分工

| 批 | 谁 | 内容 |
| --- | --- | --- |
| 地基（**已完成**） | Opus | engines/ wing 骨架与契约（types/descriptors/Ledger 实现/Service 与 dialect 编译期骨架）+ 空间 spine 的 main 侧机械件（①②③⑥⑦，**不做 renderer UI**）；触碰文件 typecheck+lint 绿；未提交 |
| 大块（**已完成**） | GPT | 两方言实装、EngineExecutionCoordinator、handleSend 分流、审批桥 + `Chat_Provide*` 路由、WAL reattach + 节流检查点、空间 UI（④⑤ + folder 创建 + 探针引导卡）、启用门、i18n、**装配根注册 EngineSessionLedger / EngineSessionService** |
| 审查 | F5 | GPT 完工后代码审查（对照本文与 §17 不变量） |
| 后续 | 另批 | workbench 宿主绑定、MCP 能力外挂（Velar 手借外脑）、派工工具、agent-lab 对比套件、pi 方言 |

**并行实例纪律**：仓内有 codex WIP（`git status` 大量未提交改动）；提交前必查
`git diff --cached --name-only`；`workstreams.json` 簇所有权门首次提交 engines 路径时可能需登记归簇。

## 十一、风险登记

- **ToS**：第三方壳驱动本地 CLI 复用用户订阅登录态，两家条款口径在变；上市场前须复核（用户自装自登 + 默认不启用已是最稳姿势）。
- **旗标漂移**：调用/沙箱/续跑模板全部落 descriptor 数据，漂移改声明不改代码。
- **双写冲突**：引擎改工作区文件与 Velar/并行实例同根竞写。当前代码只保证 **per-session**
  串行，不保证同一 `workspaceRoot` 上不同 engine 会话互斥；v1 仅靠「engine 会话不注入 Velar
  编辑工具」缩小冲突面，不能声称已有 per-root 锁。跨会话写租约留待派工副产品批对齐
  `WorkspaceMutateLeaseScope`，在此之前同根并发仍是显式登记风险。
