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

| 项       | 判决                                                                                                                                                       |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 层名     | **`agent-engines`**；`ExternalAgent*` 前缀已被浏览器扩展桥占用（externalAgentContracts.ts），禁止复用                                                      |
| 引擎 id  | `'claude-code'` \| `'codex'`（`'pi'` 预留，只留枚举口不预写代码）                                                                                          |
| 空间     | 第五预制空间 **`engine`**（外部引擎空间），主场 surface；多宿主见 §八                                                                                      |
| 代码归属 | v1 = Desktop wing `apps/desktop/src/main/agent/engines/`；**抽取判据 = 独立消费者成真**（game 独立宿主 / `kernel/serve` headless）时按抽取地图升 Platform 包 |
| 复用     | 探针/安装引导/ShellEnv 整层复用 `apps/desktop/src/main/agent/connectors/cli/`（`CliConnectorDefinition` 的 probe/setup 原样吃进 descriptor）               |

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
type EngineId = 'claude-code' | 'codex' | 'pi' // pi 只占枚举，不实现

interface EngineDescriptor {
  id: EngineId
  name: string
  connector: Omit<CliConnectorDefinition, 'toolName'> // 复用 executable/probe/setup；去掉
  // toolName——引擎不暴露成 agent 工具（地基批修正）
  dialect: 'claude-agent-sdk' | 'codex-app-server' | 'jsonl-exec' // 富档×2 + 朴素档(pi 预留)
  invocation: {
    // 全部是数据；旗标漂移改声明不改代码
    dialectArgs: readonly string[] // 起富档传输通道的参数（codex=['app-server']；
    // Agent SDK 自己 spawn CLI 故为 []）（地基批新增）
    turnArgs: readonly string[] // headless 单轮参数模板
    resumeArgs: readonly string[] // 续跑参数模板（占位符 {sessionId}）
  }
  sandboxProfiles: {
    default: readonly string[] // 工作区内自动、区外拦截
    unattended: readonly string[] // 跑分/无人值守档
  } // 危险旗标（skip-permissions/bypass-sandbox）不进任何档
  capabilities: {
    // 能力位图：UI 与跑分按此诚实降级
    streaming: boolean
    toolEvents: boolean
    approvalCallback: boolean
    resume: boolean
    mcpConsumer: boolean
    costReport: boolean
  }
  sessionHome: string // 引擎自家账本目录（不搬家，只登记）
}

interface EngineDialectAdapter {
  // 一方言一文件，只做翻译，禁长业务
  startTurn(req: EngineTurnRequest): AsyncIterable<EngineStreamItem>
  reattach(req: EngineReattachRequest): AsyncIterable<EngineStreamItem>
  approve(approvalId: string, verdict: EngineApprovalVerdict): Promise<void>
  cancel(): Promise<void>
}
// EngineStreamItem = { seq: number } ∪ AgentEvent 子集 ∪ { kind:'approval-request', ... }
// 归一化目标 = **AgentEvent 子集**（@velaros-ai/agent/protocol），不自造第二套事件词汇——
// 由此 ChatStreamBridge / chatStreamProtocol / 快照回放 / 渲染卡片全复用，零第二渲染路。

interface EngineTurnWalRecord {
  // turn 开始前先写（WAL 纪律）
  velarSessionId: string
  engineId: EngineId
  engineSessionId: Nullable<string> // 首轮为 null，引擎回报后补写
  turnSeq: number
  lastEventSeq: number
  deliveredTextChars: number
  pendingApprovals: EnginePendingApproval[] // 重启后据此重建确认卡
  startedAt: number
  state: 'running' | 'completed' | 'aborted' | 'failed' | 'orphaned'
}
```

## 五、引擎事实清单（实现日必以 `--help` 与官方文档核实——两家旗标漂移快，此表只锁形态）

| 面            | Claude Code                                                                                                                | Codex                                                                                                           |
| ------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 嵌入正道      | **`@anthropic-ai/claude-agent-sdk`**（底下 spawn 本地 CLI，复用用户登录态；类型化流 + `canUseTool` 审批回调 + 进程内 MCP） | **`codex app-server`**（stdio JSON-RPC，`thread/start                                                           | resume`/`turn/start` / 事件流 / 审批请求）；薄客户端自写，`@openai/codex-sdk` 仅为 exec 包装不适合作常驻协议 |
| headless 兜底 | `claude -p --output-format stream-json --include-partial-messages`                                                         | `codex exec --json`                                                                                             |
| 续跑          | `--resume <sessionId>`                                                                                                     | `codex exec resume <sessionId>` / `--last`                                                                      |
| 权限/沙箱     | `--permission-mode acceptEdits` + `--add-dir <root>`；危险旗标 `--dangerously-skip-permissions` **禁默认**                 | `--sandbox workspace-write` + approval policy；危险旗标 `--dangerously-bypass-approvals-and-sandbox` **禁默认** |
| 登录          | 浏览器 OAuth（交互式 `claude`）或 `ANTHROPIC_API_KEY`；`claude auth status` 已稳定，可直接当 `authArgs=['auth','status']`  | `codex login`（ChatGPT OAuth）；`codex login status` 可直接当 authArgs                                          |
| 审批值域      | `canUseTool` 回调；default=`acceptEdits`、unattended=`dontAsk`（未批即拒）                                                 | `--ask-for-approval` 当前值域 = `untrusted                                                                      | on-request                                                                                                   | never`；default=`on-request`、unattended=`never` |
| 自家账本      | `~/.claude/projects/`                                                                                                      | `~/.codex/sessions/`                                                                                            |
| 凭据          | 全在 CLI 侧（钥匙串/家目录），Velar 零经手零注入——与 BYOK 商业口径一致                                                     | 同左                                                                                                            |

Codex 薄客户端初始化时保留 `capabilities.experimentalApi: true`：这是本实现使用 app-server V2
thread/turn 流与实验性审批字段的前置，不是绕过权限的危险开关。官方 `send-message-v2` 调试流同样
以该值初始化；命令审批文档也明确只有开启后才会下发实验性的 `additionalPermissions`。
出处：[Codex app-server V2 调试流](https://learn.chatgpt.com/docs/developer-commands#codex-debug-app-server-send-message-v2)、
[command execution approvals](https://learn.chatgpt.com/docs/app-server#command-execution-approvals)。

### 五之二、输入区能力声明（2026-08 落地，核实结果已写进 descriptor）

真机截图抓到 engine 会话的输入区还在显示 Velar 自己的 provider/模型选择器与运行档
（「AirJelly / Auto 均衡」）——外部引擎一个都不读。判决与形状：

- **正面查表**：引擎在 `EngineDescriptor.composer` 自报输入区能力声明
  （`controls` = 控件位 + 取值域来源 + 闭集取值；`goalMode` = 目标模式的原生机制）。
  输入区（`features/chat/hooks/useChatPageComposerSurface/buildEngineComposerSurface.ts`）
  **查表渲染，禁按 engineId 分派**：那种写法每接一个引擎都要回头改输入区。
- **反面一次判定**：Velar 专属控件（运行档 / 思考深度 / 纯聊天 / 提示词特性 / 技能 / 手工测试）
  在引擎会话里一律隐藏，判断写在装配层**一次**，不要求每个引擎各维护一份否决清单。
- **模型与推理档必须运行时问引擎**，声明里不带取值域：Claude 走
  `Query.supportedModels()`（逐模型 `supportedEffortLevels`），Codex 走 app-server 的
  `model/list`（逐模型 `supportedReasoningEfforts`，且协议明写推理档是「模型自报的非空字符串」
  不是闭集）。取不到即整格不渲染，**不许回落本地型号表**。
- **目标模式两家机制不同**：Claude = 原生 `permissionMode: 'plan'`（目标正文落
  `planModeInstructions`）；Codex = 原生 `thread/goal/set`（+ 本轮沙箱降到 `readOnly` 兑现
  「不落地」承诺，且关掉时必须 `thread/goal/clear`——只 set 不 clear 就是关不掉的目标模式）。
- **翻译只在方言**：中立层只携带 `EngineTurnOverrides`（model / reasoningEffort / personality /
  goalMode / goalObjective），`permissionMode` / `effort` / `thread/goal` 这些方言词只出现在
  各自适配器里。
- **协议核实结果**（codex-cli 0.146.0 的 `codex app-server generate-json-schema` +
  `@anthropic-ai/claude-agent-sdk` 的 `sdk.d.ts`）：`thread/start` / `thread/resume` /
  `turn/start` 三处 params **都没有** `runtimeProjectRoots` 字段——此前三处各传了一个，
  写它的人以为多绑了可写根，实际一个都没绑（已删除，可写根走 `sandboxPolicy.writableRoots`）。
- **仍未核实、因此刻意不声明**：codex `config` 自由对象能不能塞 `model_reasoning_effort`。
  没实测就不进声明面（反向的 code-standard §2.10：没接就不许声称）。

### 五之三、第二轮补齐（对抗校验抓出的四条，别再退回去）

第一版「声明驱动」只做了一半，四处退化都被真机/校验抓到，四条判决因此固化：

1. **按 `kind` 分派，不按 `id` 分派**。第一版写的是 `if (control.id !== 'personality') return []`
   ——两个引擎都声明了的审批档因此静默消失，且此后任何新控件位都会**无诊断地不渲染**。
   现在控件声明是按 `kind` 判别的联合（`model-catalog` / `reasoning-tier` / `choice`），
   渲染器的 `switch` 带 `never` 收尾（加一种形态不实现即编译红），运行期收到未知 `kind`
   则落一格**可见的**禁用占位 + 一条 warn。原来的 `source` 轴已删：形态本身就决定取值域从哪来，
   同一件事两个字段必漂。
2. **能力是逐模型的，不是逐引擎的**。Codex 的 `model/list` 逐模型上报 `supportsPersonality`
   （实测默认模型 gpt-5.6-sol 为 false，只有 gpt-5.5 及更早为 true），第一版把这一格丢了，
   于是默认模型上渲染了一个引擎读不到的「语气」选择器。两个字段固化这条：
   `EngineModelOption.unsupportedControlIds`（这个模型不支持哪些闭集控件）与
   `EngineComposerChoiceControl.modelScoped`（这一格是否逐模型；为真时**问不到模型目录就整格
   不渲染**——不知道跑哪个模型却给一个可能被静默忽略的档，与「显示已选、实际没生效」同罪）。
3. **显示的档必须等于真跑的档**。换模型只写 `model` 那一格时，旧模型的推理档会继续发给新模型，
   而滑杆因取值不在新取值域里回落到第一档显示「低」。现在生效选择由
   `resolveEngineComposerSelection`（纯函数）按所选模型的取值域**逐格钳制一次**，
   渲染与所有发送路径（直发 / 队列 / 目标续跑 / 转交种子）读同一份。刻意**不**在换模型时清空
   草稿：钳制既保住「切回旧模型时旧选择还在」的粘滞，又保证显示等于生效。
4. **审批档接通了，不再是「声明了但不渲染」**。`EngineTurnOverrides.approvalProfile` 复用
   Velar 沙箱轴的两档，协调器把它落到 `EngineSessionRunRequest.sandboxProfile`（方言唯一读的
   那一格），因此全链只有一个安全权威源。此前该字段无人传、恒 `default`，claude 侧
   `resolvePermissionMode` 因此恒 `acceptEdits`——引擎会话默认自动批准落盘且界面上没有开关。

### 五之四、引擎会话里必须让位的 Velar 机制（清单，新增机制照此判）

判据一句：**这条机制的权威在 Velar 执行链里，引擎不读它，就不许出现在引擎会话的界面上**。

| Velar 机制                                          | 处理                                                   | 理由                                                                                                                                                                                                                                        |
| --------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 计划模式发送前意图注入（`plan` 提示词特性）         | 引擎会话**不注入**                                     | 引擎只搬 `engineOverrides`，`promptFeatures` 一律不读；注入等于给用户一个引擎根本不执行的开关。（同一格上曾有方案模式的 P0：它还会把 `goalMode` 强制打成 false，用一个引擎不读的模式顶掉唯一被原生支持的目标模式。方案模式已于 2026-08-05 降级为技能，该 P0 随之消失） |
| 目标模式发送前询问卡                                | 按引擎声明判；声明没到先不问                           | 输入区里没有这个开关时弹「要不要开目标模式」= 问一个不存在的档                                                                                                                                                                              |
| 上下文用量仪表                                      | 整格不注入                                             | 百分比拿 Velar 选中模型的窗口算 Velar 侧转录，引擎自管上下文与压缩。**别指望「没数据自然隐身」**：icon 档传 `includeEmpty: true`，usage 永不为空，零消息会话上也会常驻一个恒 0% 的仪表                                                      |
| 运行档 / 思考深度 / 纯聊天 / 技能 / 手工测试 / 附件 | 能力位关掉                                             | 引擎一个都不读                                                                                                                                                                                                                              |
| 输入区首帧                                          | 按 `executionBinding`（同步可得）先关掉 Velar 专属控件 | 等能力声明（两跳 IPC）才关 = 每次打开/切换引擎会话都先闪一帧完整的 Velar 输入区                                                                                                                                                             |

### 五之五、第三轮终验的六条（文案与语义单源，别再退回去）

前两轮把「渲染哪些格」交给了声明，**文案与语义仍是 Velar 自己编的**——引擎声明的 label/hint 被
IPC 一路带到 renderer 然后丢掉。六条判决因此固化：

1. **控件的显示文案与语义说明由引擎声明单源，renderer 只负责渲染**。声明侧的形态是
   **每种语言一份**（`EngineLocalizedText` = `Record<AppLocale, string>`，IPC 镜像
   `AgentEngineLocalizedText`）：既不许 main 往 renderer 塞成品单语文案（en-US 界面里混中文），
   也不许 main 传 renderer 的 i18n **键**——那要求消息表为每个引擎各补一份键，等于「新接一个
   引擎要回头改 renderer」。**声明缺失时不许拿 Velar 文案顶替**：如实显示引擎给的，或者这一格
   不渲染。
2. **目标模式的 label/hint 必须落到全部三处**：「+」菜单开关、活动 chip、发送前询问卡。询问卡的
   卡壳（「开启『X』？」）是 Velar 界面文案走键 + 参数，模式名与正文来自声明。两家的声明已改成
   如实描述本轮**只读**，并写明这个开关是**粘的**（claude 每轮重算 `permissionMode`，Velar 侧
   「批准后下轮自动退出」在引擎侧不存在）。此前显示的是 Velar 的「模型会持续推进，直到目标
   完成」——与引擎收到的「只读」语义正好相反。
3. **同一标签不许对应两种行为**。审批档的取值 id 仍是 Velar 沙箱轴两档（安全轴单源，方言各自
   翻译），但**文案逐引擎写**：claude 的 `unattended` = `permissionMode:'dontAsk'`（不弹卡且未
   预批准即拒，本链路一条预批准规则都没配 → 连工作区内编辑一起拒），codex 的 = `never` + 沙箱
   仍 workspace-write（工作区内照常写、越界失败）。改方言映射必须同批改那份文案。
4. **「跟随引擎缺省」与「显式选最低档」是两个取值**。`ModelInfo` 没有逐模型缺省档字段，claude
   方言因此如实上报 `defaultReasoningEffort: null`；消费侧**不许回落 `efforts[0]`**（实测
   `'low'`，而 SDK 缺省是 `'high'`）。滑杆最左一档是 `EngineDefaultReasoningEffortValue`，
   含义是「本轮不发 effort」，覆盖项整格缺席。
5. **绑定与启用门是两个事实，不许合并；门关着时输入区当场禁用并说明原因**。上一版输入区只看
   绑定、顶栏/舞台看两个，于是关掉开关后存量引擎会话拿到一个什么控件都没有的输入区、按发送才
   抛「未启用」。修法**不是**把门合进 `useSessionEngineBinding`——绑定的权威是 `folders.json`，
   主进程的发送路由只读它，门关着它照旧路由给引擎协调器；把门合进去等于让选择器说谎（界面给
   一套 Velar 控件，发送照样抛）。现在门有自己的读法（`useAgentEnginesEnabled`，聊天各面不再
   内联 `advancedRuntime.config.agentEnginesEnabled`），门关着时：Velar 控件照样让位、引擎能力
   那一跳不发、输入区禁用且 placeholder 说明「到设置→系统重新开启」。
6. **`engineId` 变化即清空能力状态**。这个 hook 不按 sessionId 重挂，不清就会用上一个引擎的
   声明与型号目录渲染，且那段窗口里的自动发送（排队草稿抽干 / 转交种子 autorun）会把上一个
   引擎的 model id 发给新引擎。

组件库（`@velaros-ai/ui/conversation/composer`）为此新增三格可选协议，都是「宿主能给出比包内
回落更真的一份时才传」：`ChatInputExecutionControl.goalModeCopy`、
`ChatComposerModelSelectorControl.hint`（模型段头说明）、`ChatComposerControl.modelRunSummary`
（目录问不到时接管摘要按钮，替掉做不到的「选择模型 / 自动」）。同批把三处**声明了却从不渲染**的
文案接上：闭集档的选项正文（`ChatComposerCapabilityControl.choices[].description`）、动态档位的
逐档说明（`ComposerTierSliderOption.description`）、模型目录不可用的原因
（`AgentEngineModelCatalog.reason` → 模型菜单里一行可见的禁用诊断）。

**绑定下沉到工作区（2026-08-07）**：`executionBinding` 曾挂在 folder 上（全员共用一个执行体），
于是「在当前对话里加一个外部 agent 工作区」表达不出来——只能另开一个 folder，用户看到的是
「我在这个文件夹里点的加号，它却新建了一个文件夹」。现在注册表新增
`ChatFolderRegistryEntry.memberExecutionBindings`（成员级，写入面唯一权威），folder 级那格降为
**存量读取源**；解析顺序（成员级优先 → 回落 folder 级）写在
`apps/desktop/src/shared/chat/folderExecutionBinding.ts`，**主进程路由与 renderer 显示共用这一份**
（两处各写一遍就会出现「界面显示归 Claude、主进程路由给 Velar」）。不做落盘迁移：老数据按老语义
读得对。配套三条：成员跨 folder 拖动时绑定**跟着成员走**；新绑定的 `workspaceRoot` 校验从「只看新
folder」改成「看本次新出现的每一条绑定」；存量 folder 级绑定的 folder 仍拒收别的工作区（那时的
语义就是全员共用）。侧边栏 folder「+」弹层同批改成**每行最多 3 个的网格**，取值域换成
「注册表 + 运行门」筛出的可新建集合——game 与外部 agent 开了门就出现在里面。

**审批档改成「按需 / 完全访问」（2026-08-07，用户签字放开危险档）**：安全轴
`EngineSandboxProfileId` 从 `default | unattended` 改成 `default | full-access`。`full-access`
如实落到两家的危险档——claude `permissionMode: 'bypassPermissions'` +
`allowDangerouslySkipPermissions: true`（jsonl-exec 兜底路 `--dangerously-skip-permissions`），
codex `sandbox: 'danger-full-access'` + `approvalPolicy: 'never'`。它**不是默认值**（初始态恒为
`default`，fail-closed），每条会话要用户自己点开。删掉 `unattended` 而不是给它改标签：那一档
在两家的语义是「不问也不放行」（codex 越界即失败、claude 连工作区内编辑一起拒），贴上「完全访问」
就是标签与行为相反。重连路径（`thread/resume`）恒用最紧的一档——重连请求不带审批档，猜错的方向
必须是更紧。

**未登录改成一键登录（2026-08-07）**：顶栏「未登录」chip 不再点开说明面板，而是直接代跑 CLI 自己的
登录命令（`connector.probe.loginArgs`：`claude auth login` / `codex login`），CLI 自己开浏览器走
OAuth，回来只更新 chip（等待中 / 已就绪 / 登录未完成可重试）。新通道 `AgentEngine_Login`
**不回传任何凭据**，只回一份新探针报告；没声明 `loginArgs` 的引擎抛 UNAVAILABLE 回落引导文案。
未安装那一档仍保留安装引导面板（那确实需要用户照抄一条命令）。

**执行体身份的显示（2026-08-07 产品裁决）**：界面上两个执行体叫 **ChatGPT** 与 **Claude**，
图标是它们的**单色线框品牌标识**（`@lobehub/icons-static-svg` 的 `openai` / `claude`，走遮罩 +
currentColor，因此跟随所在控件前景色）。落点：侧边栏会话行、顶栏空间段与就绪 chip、新建引擎的
选择弹窗。`descriptor.name` 是显示名，`connector.name` / `executable` 仍是 CLI 真名
（`codex` / `claude`）——安装与登录引导必须与用户真正要装的东西对得上，那几张卡照旧说
Codex / Claude Code。组件库侧新增 `renderAgentIcon` 端口（与 `renderBrowserIcon` 同构，可缺席，
缺席回落通用机器人）：品牌资产住宿主，组件库不认识执行体注册表。

**闭集档的菜单形态（2026-08-07）**：模型菜单里的闭集档（审批档）从**原生 `<select>`** 换成与模型格
同一套级联菜单组件（`ComposerCapabilityChoiceMenuItems` + `ComposerCapabilityChoiceSubmenu`，
子菜单 id 带 `capability-choice:` 前缀，与 provider id 共用 `activeSubmenuId` 但不撞车）。原生下拉
自带边框与箭头、跟不上主题、逐档正文只能塞进 `title`；换成菜单项后审批档的「未预批准即拒」
与「越界即失败」能如实渲染成正文。菜单外的形态（工具条）走设计系统的 `Select`，同批不再有原生控件。

### 五之六、第四轮终验：一条判据、三种病灶（**用类型钉，不写第二轮 if 补丁**）

第四轮抓出的六条里有四条是同一条判据的重复例：

> 「**未知 / 未选**」与「**显式选了某个值**」被挤进同一个取值来表达。

三种病灶形态与各自的**类型闸门**（新接引擎时靠 typecheck 机械拦截，不靠评审记性）：

1. **sentinel 取值 → 判别联合的「初始态」**。凡「引擎自己有一份配置」的轴（推理档 / 语气 /
   未来同类），声明必须给
   `EngineComposerControlInitialValue = { kind:'engine-default'; label; description } | { kind:'explicit'; value }`。
   `engine-default` 语义 = 本轮**整格不发**该字段，且它**就是初始态**；取值域里因此多一格显式的
   「跟随引擎设置」（值 = `ENGINE_DEFAULT_CONTROL_VALUE`，由 `initial` 派生，不写进 `options`）。
   `explicit` 留给「引擎没有可 follow 的配置面」的轴（审批档 = 安全轴，fail-closed 要显式）。
   旧的 `defaultValue: Nullable<string>` 已删除——它表达不出这两种意图的差别。
   - 修掉的两例：codex 推理档草稿为空时回落 `model/list` 的 `defaultReasoningEffort`
     （**模型缺省**，实测 low/medium/high），每轮显式发 `effort:'medium'`，把
     `~/.codex/config.toml` 的 `model_reasoning_effort = "xhigh"` 静默顶掉；codex 语气档把协议的
     显式值 `none` 标成「默认」当 defaultValue，三处 RPC 每轮都发 `personality:'none'`，
     `personality = "pragmatic"` 从第一轮起失效。
   - `defaultReasoningEffort` 现在只剩**展示提示**，绝不再成为发出去的值。
   - 解析侧同批换成判别联合：`EngineComposerResolvedValue = { kind:'omit' } | { kind:'send'; value }`，
     accessor 的 `write` 只收 `string`——「不发」根本进不到写入口。
   - **修订（2026-08-07，产品裁决）：推理档轴的界面上没有「跟随」那一格。** 声明这一侧不变
     （`initial` 仍是 `engine-default`，它回答的是协议问题「这个轴有没有引擎侧配置可 follow」），
     变的是输入区：滑杆每一格都是真档位，用户没挑时由 `resolveDefaultReasoningTier` 钉到
     **模型自报的缺省档 → `medium` → 第一档**，并**显式发出去**。代价照实记：codex 的
     `model_reasoning_effort` 从此每轮被顶掉——与上面那条修掉的病灶同形，区别是现在滑杆上
     看得见跑的是哪档（「显示的 = 真跑的」仍然成立）。模型轴不受影响，仍有「跟随引擎设置」。
2. **判别联合取代 `X | null`**。凡「异步问来的东西」不许用 `null` 兼职表达「还在问」与「问不到」。
   `EngineComposerCapabilitiesState` = `idle | loading | unavailable | ready`，
   目录另有 `loading | resolved`；渲染层走穷尽 switch（`const unknown: never = …` 收尾）。
   修掉的是：claude 的 `listModels` 会 spawn 一次 CLI，那几秒里目录为 null，界面断言
   「Claude Code / 模型目录不可用」，几秒后自己变正常——一次假故障。
   同批给失败结果加 **60 秒负缓存**（`ModelCatalogFailureTtlMs`）：此前失败一律不缓存，未登录的
   引擎会话**每次挂载输入区都重 spawn 一次 CLI 探针**（延迟 + 持续发热）。
3. **单语文案禁入 = 改字段类型**。`EngineSetupGuidance` 与 `EnginePendingApproval` 的 title /
   description / commands[].label / nextSteps / detail 全部从 `string` 改成 `EngineLocalizedText`
   （IPC 镜像同批）。同时把 `setup` 从 `EngineConnectorDefinition` **结构性删除**
   （`Omit<CliConnectorDefinition, 'toolName' | 'setup'>`），引擎的引导改走
   `EngineDescriptor.setup`：CLI 连接器那一份引导是给 **agent** 看的（gh / lark-cli / gog 把它塞进
   工具结果让模型自愈），单语在那里是对的；引擎那一份直通就绪卡，必须多语。两个消费者答案相反，
   所以不共用一格，且旧格删掉后**没有第二处可写**。
   确认卡的语言由 `EngineExecutionCoordinator` 按会话最近一次发送的 `ChatSendRequest.locale`
   解析（语言是展示事实不是执行事实，刻意不进 WAL）。

另外两条：

4. **输入区的执行体分派按「声明身份」，不按「声明到没到」**（P1）。
   `buildChatPageComposerControl` 的入参从可选的 `engineComposer` 换成**必填判别联合**
   `ChatComposerExecutorProjection = { kind:'velar' } | { kind:'engine'; surface; gateClosedNotice }`。
   `buildEngineComposerSurface` 因此对**任何**引擎会话都产出一个面（声明没到时是 fail-closed 的空
   面）。修掉的是：关掉引擎启用门后停在存量 codex 会话上，能力那一跳不发 → 旧代码回落 Velar 的
   provider/模型下拉，而它**是可点的**，选一个型号会把 Velar 的 provider/model 写进一条主进程
   照旧路由给引擎协调器的会话；门开着时也会每次闪一帧 Velar 输入区。
5. **控件间的互斥由引擎声明，renderer 不写 if**（P2）。新增
   `EngineComposerChoiceControl.inactiveWhen: Nullable<{ when:'goal-mode'; reason }>`（**必填**，
   与 `modelScoped` 同一个理由：新增闭集控件必须当场表态）。claude 的审批档声明
   `goal-mode` 失效——SDK 的 `permissionMode` 只有一格，`plan` 与 `dontAsk` 不可能同时成立；
   codex 的目标模式只把沙箱降到 `readOnly`、`approvalPolicy` 照常传，因此**不**声明失效。
   渲染成禁用 + 引擎给的原因，覆盖项整格不发。
   **否决**「把 plan 与 dontAsk 真正组合起来生效」：plan 档本来就只读，再叠一层「未预批准即拒」
   会把 plan 档合法的 Read/Grep 一起拒掉，得到一个连文件都读不了的计划档，比现状更坏。
   `goalMode` 因此进入 `resolveEngineComposerSelection` 的入参（它决定别的格子还生不生效），
   三个发送入口各按自己的 goalMode 现算，不共用一份按草稿算的缓存。

**登记的欠账**（本批刻意不做，理由写在这里以免下一轮当新发现重报）：

- ~~**模型轴仍是「Velar 替引擎钉一个值」**~~ —— **第五轮 ⑥ 已还**，见五之七。
- **方言的 `notice` 事件（`engine-reattach-fail-closed` / `engine-goal-mode-unavailable` /
  `engine-usage`）在 renderer 侧被 `applyNoticeToSession` 的 `default` 分支整条丢弃**，从来没有
  显示给用户过。所以它们不属于「英文界面里的中文」，而是死文案 + 一条没接的诊断通道；
  reattach 那句「请重新发送」的信息已由协调器的 `aborted` 终态帧送达。要不要给引擎 notice 接一条
  可见通道，另议。
- ~~**main 侧运行态终态文案整族是中文单语**~~ —— **第五轮 ④ 已还**（引擎那一族），见五之七。

### 五之七、第五轮：真机第一手证据的六条

第一个真机窗口用 velar-hooks 跑了三条会话，抓到的六条（① ② 是新病灶，③ ⑤ 是前几轮判决的同构
残留，④ ⑥ 是上面两条登记欠账的兑现）：

1. **摘要按钮被固定 `max-width` 截成读不出意思的词头**（组件库 CSS）。输入区宽约 1150px、右侧一大片
   空白，按钮却在 178px 处打省略号，两格文案再各钉 7rem / 4.5rem —— codex 会话渲染成
   「Codex / GP…」+「跟随 Co…」。第四轮刚把「跟随引擎设置」这层语义做对，又被布局藏掉。
   固定上限想表达的是「别把发送键挤掉」，那是 flex 收缩的职责：`.toolbarLeft` 吃掉剩余宽度并
   `min-width: 0`、`.toolbarRight` 恒 `0 0 auto`、按钮 `flex: 0 1 auto` + `max-width: 100%`，
   两格文案本就带 `overflow: hidden`（自动最小尺寸即 0），按内容成比例让位。**窄窗口仍省略。**
2. **引擎会话不产 Velar 建议**。真机上一条已经一来一回的 codex 会话，输入框上方仍占着一大块三条
   建议——那不是静态起手语，是 `generateChatSuggestions` 拿 Velar 的**辅助模型**为引擎会话现编的。
   三条判据：内容作者错了（这一批的主线是「引擎会话里显示的是引擎说的话」）；每轮额外烧一次
   Velar 模型调用，而引擎会话的用户可能一个 Velar provider 都没配；两家协议都没有「下一步建议」
   这一面，所以正确答案是**这一格不渲染**而不是换个来源填上。落法 = `ChatComposerCapabilities`
   加一位 `suggestions`，引擎档关掉，`useChatSuggestions` 按它**连请求都不发**（藏起来只省像素）。
3. **`AgentEngineModelCatalog.reason` 是本批新开的第三条「main 塞成品单语文案给 renderer」**。
   第四轮把它接成了模型菜单里那行禁用诊断的正文，它从那时起就是用户可见文案，而字段类型仍是
   `string`，typecheck 拦不住。按主线判决 3 修：类型改成 `EngineLocalizedText` /
   `AgentEngineLocalizedText`，引擎与 CLI 的原文用 `sameEngineText` / `sameAgentEngineText` 包一层。
4. **运行终态文案族**（`'运行已中止。'` / `'外部引擎恢复失败。'` / `'上一轮已中断，请重新发送。'` /
   方言抛出的 `AppError` 消息）**确实渲染**——真机截图里的 `Claude Code 执行失败：authentication_failed`
   就是它，经 `ChatRuntimeEvents.aborted/error` → `setLastAssistantMessageRunMarker` 挂在最后一条
   回复消息上。`ChatRuntimeEvents` 的签名是 `string`（Platform 侧契约，本批不动），所以多语走
   **第三个原语** `EngineLocalizedAppError`（`AppError` 子类，多带一份多语正文）：方言抛它，
   协调器按 `localesBySession`（与确认卡同一格）落成一句话，不带多语的错误按引擎原文透传。
   收口范围 = **会渲染到运行终态帧上的那一族**（方言 + 传输客户端 + 会话服务 run/reattach 路径 +
   descriptor 查表）；`resolveConfirmation` / `approve` 这类经 IPC `Result` 回渲染层的抛错是**另一条
   通道**（全仓通病），刻意不在本批混进来。`AgentEvent.error` 里那句「工具执行失败。」同理——
   它的契约在 Platform 的 `AgentEvent` 上，另议。
5. **`idle` 兼职两种语义，门开着时首帧闪「引擎已关闭」**。`useEngineComposerCapabilities` 的
   `useState` 初值写死 `idle`，而改成 `loading` 的那句 `setState` 在 `useEffect` 里（跑在浏览器绘制
   之后），于是打开一条引擎会话的第一帧命中 `idle` → 副标题渲染 `chat.engineComposerGateClosed`。
   这是第四轮判决 2（判别联合）的同构残留：`idle` 的文档只写了「不是引擎会话 / 门关着」两种意思，
   漏了「挂载后、effect 前」。修法不是换初值，而是**让渲染值由 `engineId` 派生**：状态里存
   「哪个引擎问出来的什么」，`engineId` 对不上就恒 `loading`。「换引擎先清空」因此从一条要靠
   effect 执行的纪律变成结构事实。
6. **模型轴 = 同一条判据的第七例（登记欠账兑现）**。`EngineComposerModelCatalogControl` 补上
   `initial`，两家都声明 `engine-default`（文案分开：codex 读 `~/.codex/config.toml` 的 `model`，
   claude 读 `~/.claude/settings.json` 的 `model` 与命令行 `/model`）。解析走与推理档/语气档
   **同一处翻译** `resolveControlValue`，`omit` ⇒ 本轮整格不发 `model`。
   - 上一批登记的顾虑（「显示的型号 = 真跑的型号」会不再成立）已解决，且**不需要组件库改动**：
     `providers[].models` 本来就是宿主给的数据，把 `velar:engine-default` 当成一条同形的合成条目
     放进去即可，摘要按钮因此显示「Codex / 跟随 Codex 设置」。
   - 逐模型取值域（推理档档位、语气的 `unsupportedControlIds`）改挂 `EngineComposerModelSelection.reference`
     ——显式选了型号就是那一条，跟随引擎设置时退到目录自报的 `isDefault`、再退第一条。它**只决定
     取值域与可见性，从不被发出去**。刻意不采「模型不确定 ⇒ 两格都不渲染」：那条 fail-closed 规则
     针对的是**问不到目录**，而推理档/语气本身的初始态同样是 omit，用户不主动挑就一个字段都不发。

### 五之八、第六轮：摘要按钮上同一句话出现两次

第五轮 ⑥ 给模型轴补上「跟随引擎设置」之后，两个轴的初始态都是它，而 codex 两处声明的文案逐字
相同（`跟随 Codex 设置`）。组件库两格各自回落：模型格拼成 `Codex / 跟随 Codex 设置`、运行档格
再画一遍「跟随 Codex 设置」——真机截图里同一句话紧挨着出现两次。

判决三条：

1. **`ChatComposerModelRunSummary` 传了就统管两格**（组件库契约收紧）。上一版它只在
   `modelSelector` 缺席时接管主标签、副标题仅作最后回落，于是宿主**没有任何办法**表达
   「这两个轴现在说的是同一件事」。`secondaryLabel` 缺席现在等于**这一格不渲染**，
   不再回落 Velar 的「自动」（外部执行体没有这个概念）。
2. **主标签只在模型轴被显式选过时才带型号**（`buildSelectedModelRunSummary`）。四种组合：
   跟随/跟随 → `Codex` +「跟随 Codex 设置」；显式/跟随 → `Codex / gpt-5.5` +「跟随 Codex 设置」；
   跟随/显式 → `Codex` +「high」；显式/显式 → `Codex / gpt-5.5` +「high」。
3. **取舍写在这里，别当它不存在**：「模型轴处于跟随态」在按钮上靠**执行体名后面没有型号**表达，
   不是一句话。两种状态在按钮上可分辨，菜单里两段各自把选中项写清楚，悬停 title 仍是两格拼起来
   的完整句。**否决**了另外两条：给两个轴各写一句不同的「跟随」文案（更长，把第五轮 ① 刚修好的
   截断问题重新拉近，概念上仍说两遍「跟随 Codex」）；把两个轴拼进副标题一串
   （`跟随 Codex 设置 · high`，顺序即语义，读者无从知道哪半句对应哪个轴）。

### 五之九、第七轮：把前六轮的两条判据钉成「写不出来」

前六轮都是**发现一例、修一例**。第七轮的两条都不是新病灶，是**同两条判据的漏网构造**——
今天不可达（两家描述符恰好都写对了），但按构造是破的。判决因此都落在类型/状态上，不落在 if。

1. **「未选 vs 显式值」的第七例：模型轴的显示值**（P2，危害最大的一例）。
   `buildEngineComposerSurface.ts` 的模型格此前写
   `selected.kind === 'send' ? selected.value : engineDefault?.value ?? reference.value`。
   `reference` 按定义是「逐模型取值域的**参考模型**」，第五轮 ⑥ 明写它**从不被发出去**——拿它当
   显示值就是菜单里勾着一条真型号、本轮却整格不发 `model`。
   触发构造：任一引擎把模型格声明成 `initial: { kind:'explicit', value:'X' }` 而 `X` 不在它自报的
   目录里（型号下架 / 改名当天就会发生）→ `resolveControlValue` 判「初始态显式值不在取值域内 →
   整格不发」回 `omit`，而 `engineDefaultOption` 对 `explicit` 返回 undefined（「跟随引擎设置」
   那一档由 `engine-default` 派生），于是落到 `reference.value`。推理档格有**同构**的
   `?? active.reasoningEfforts[0].value`（滑杆高亮最低档、本轮不发 `effort`）。
   **判决：不在渲染层补 if，而是让这种声明写不出来。** 划一条线——

   > **取值域由引擎运行时上报的轴**（`model-catalog` / `reasoning-tier`）只许 `engine-default`
   > 初始态；`explicit` 只留给**取值域随声明静态给出**的闭集轴（`choice`：审批档 = 安全轴，
   > fail-closed 需要显式初始态，且它的初始值与取值域同批写、同批审，落不到域外）。

   落法 = `EngineComposerRuntimeDomainInitialValue` /
   `AgentEngineComposerRuntimeDomainInitialValue`（`Extract<…, { kind:'engine-default' }>`），
   两个轴的 `initial` 收窄到它，新接引擎写 `explicit` 当场编译红。于是 `omit` **一定**有一档能
   显示，两条兜底随之删除（渲染器里留了「别再加回来」的判决注释）。
   两家描述符零改动——这条只是把既有正确写法变成唯一可写的写法。

2. **「main 单语文案 → 界面」的第四条路，开在第三条路的收口代码自己身上**（P3）。
   `useEngineComposerCapabilities` 在模型目录那一跳失败时**现造**一个 `AgentEngineModelCatalog`，
   把 main 的成品中文 `AppError.getMessage(...)` 用 `sameAgentEngineText` 包成「多语」塞进
   `reason`——那个原语的契约写明只收「引擎 / CLI **自己回报**的一句话」，用它包 Velar 自己写的
   中文，既骗过了第五轮 ③ 刚为堵这条病立的类型门，也让 en-US 界面在模型菜单里渲染出一行中文。
   复现：界面切 en-US → 打开引擎会话 → 在 `listAgentEngineModels` 那一跳还在飞时（claude 要
   spawn 一次 CLI）去设置里关掉「外部智能体引擎」→ `engines/Ipc.ts` 的 `assertEnabled` 抛
   「外部 Agent 引擎当前未启用。」。
   **判决：本地这一跳失败**（门在两跳之间关掉 / IPC 断 / 未注册的 id）**不是引擎的回答**，
   不许伪造成一份目录。目录状态因此从两态加到三态（`loading | resolved | failed`，渲染层走穷尽
   switch），`failed` **不带正文**——引擎一个字都没说过，就没有引擎的话可转述；界面那句走
   renderer 自己的键 `chat.engineModelCatalogRequestFailed`（可自救：告诉用户去设置里看开关），
   main 的原文进 `Log.tag('EngineComposerCapabilities').warn`（开发面），不进界面。
   引擎**真的**回答「目录不可用」时照旧走 `resolved` + 引擎自己写的多语 `reason`，一字未动。

   > 仍在册的欠账（第五轮 ④ 已划过范围，本轮不扩）：`resolveConfirmation` / `approve` 这类经
   > IPC `Result` 回渲染层的抛错是**另一条通道**（全仓通病）；`descriptors.ts` 的
   > `EngineLocalizedAppError` 过 IPC 也只剩 `.message`（zh-CN 那格）。本轮的修法之所以成立，
   > 正是因为它**不依赖**那条通道变多语——它把「这句话该谁说」判对了。

3. **`CliConnectorDefinition.setup` 的单语：查证后维持原判，不改**（第四轮 ③ 那条判决的复核）。
   第四轮把引擎的就绪引导从 CLI 连接器那一格结构性删除时说过「连接器那一份是给 **agent** 看的，
   单语在那里是对的」。本轮把这句话核实了一遍——**问题从来不是「它是不是单语」，而是「有没有
   第二个消费者是人」**。全链只有三处从 `setup` 取值：
   - `service.ts` 的 `pickPlatformInstallCommand` 取 `install.commands[].command` 去**执行**；
   - 同处把 `documentationUrl` 摊成 `upstreamUrl` → 设置页连接器卡渲染成一个链接图标
     （URL 语言中立，不是文案）；
   - `toRecord` 把整段摊成 `CliConnectorRecord.setupInstall / setupAuth` 过 IPC 到 renderer，
     而 `useCliConnectorSettings` → `CliConnectorMarketplacePanel` **一格都没消费**。

   所以**没有第二个人类消费者**，处置 = 不改，只把判据与查证清单写进 `types.ts` 现场
   （`CliConnectorSetup` 的注释）。**登记两条**：
   - `setupInstall / setupAuth` 是过了 IPC 却零消费的投影（§2.10 邻域：声明面没有消费者）。
     刻意不删——删它要动 Platform 的 `packages/core` 共享类型并重建 dist，收益低于风险；
     但**哪天要把它渲染进设置页，必须先把这一族改成多语再渲染**。
   - **邻域发现（同一张卡上真的有一句给 agent 写的中文渲染给了人）**：
     `CliConnectorDefinition.description` —— 它是**工具描述**（正文写的是「参数以字符串数组传入，
     例如 ["pr","list"]…」），却被 `toRecord` → 卡片正文原样渲染在设置页的连接器卡上，
     en-US 界面同样是中文。这不属于 `setup` 那一格，修它需要产品判断（给连接器补一格面向人的
     多语简介，还是卡片干脆不显示描述），两条现成的错解都要先否掉：**不许**在 renderer 按连接器
     id 建一张文案表（那就是「抄一份闭集，它不跟着注册表长」），也**不许**把给 agent 的那段直接
     多语化（本条 ③ 的判据）。本批刻意不做，登记在此。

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

| 批                 | 谁   | 内容                                                                                                                                                                                                                                 |
| ------------------ | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 地基（**已完成**） | Opus | engines/ wing 骨架与契约（types/descriptors/Ledger 实现/Service 与 dialect 编译期骨架）+ 空间 spine 的 main 侧机械件（①②③⑥⑦，**不做 renderer UI**）；触碰文件 typecheck+lint 绿；未提交                                              |
| 大块（**已完成**） | GPT  | 两方言实装、EngineExecutionCoordinator、handleSend 分流、审批桥 + `Chat_Provide*` 路由、WAL reattach + 节流检查点、空间 UI（④⑤ + folder 创建 + 探针引导卡）、启用门、i18n、**装配根注册 EngineSessionLedger / EngineSessionService** |
| 审查               | F5   | GPT 完工后代码审查（对照本文与 §17 不变量）                                                                                                                                                                                          |
| 后续               | 另批 | workbench 宿主绑定、MCP 能力外挂（Velar 手借外脑）、派工工具、agent-lab 对比套件、pi 方言                                                                                                                                            |

**并行实例纪律**：仓内有 codex WIP（`git status` 大量未提交改动）；提交前必查
`git diff --cached --name-only`；`workstreams.json` 簇所有权门首次提交 engines 路径时可能需登记归簇。

## 十一、风险登记

- **ToS**：第三方壳驱动本地 CLI 复用用户订阅登录态，两家条款口径在变；上市场前须复核（用户自装自登 + 默认不启用已是最稳姿势）。
- **旗标漂移**：调用/沙箱/续跑模板全部落 descriptor 数据，漂移改声明不改代码。
- **双写冲突**：引擎改工作区文件与 Velar/并行实例同根竞写。当前代码只保证 **per-session**
  串行，不保证同一 `workspaceRoot` 上不同 engine 会话互斥；v1 仅靠「engine 会话不注入 Velar
  编辑工具」缩小冲突面，不能声称已有 per-root 锁。跨会话写租约留待派工副产品批对齐
  `ProjectMutateLeaseScope`，在此之前同根并发仍是显式登记风险。
