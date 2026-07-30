/**
 * 域：外部 agent 引擎接入层的**契约单源**（Claude Code / Codex，pi 留口）。
 *
 * ## 这一层解决什么
 * Claude Code / Codex 是**完整外部 agent**——自带工具、自管上下文与压缩、有自己的会话账本。
 * 接入形态是「以对方为主体，Velar 打辅助」：Velar 负责渲染增强、原生审批、登录探针、记忆注入、
 * 工作区绑定，**不**负责替它决定调什么工具、怎么压上下文。本文件只定义形状，不含任何行为。
 *
 * ## 三条硬边界（改这些会破什么）
 *  1. **归一化目标 = `AgentEvent` 子集，不造第二套事件词汇**（见 {@link EngineStreamItem}）。
 *     由此 ChatStreamBridge / chatStreamProtocol / 快照回放 / 渲染卡片全复用，零第二渲染路。
 *     自造一套 `EngineEvent` 就等于给引擎会话开第二条渲染管线，历史上这类分叉必然漂。
 *  2. **调用/沙箱/续跑模板全部是数据**（见 {@link EngineDescriptor}）。两家 CLI 旗标漂移很快，
 *     漂移应当改声明而不是改代码；危险旗标（skip-permissions / bypass-sandbox）不进任何档。
 *  3. **凭据零经手**：引擎用用户自己的订阅或 key（钥匙串 / 家目录），Velar 不注入不存储不读取。
 *     `EngineDescriptor` 里刻意没有任何凭据字段，这是判决不是遗漏。
 *
 * ## 从哪读起
 * `EngineDescriptor`（引擎是什么）→ `EngineDialectAdapter`（引擎事件怎么变成 AgentEvent）→
 * `EngineTurnWalRecord`（崩溃后凭什么把一轮接回来）。
 */
import type { AgentEvent, ApprovalDecision } from '@velaros-ai/core/types'

import type { CliConnectorDefinition } from '../connectors/cli'

/** 引擎 id 闭集。`pi` 只占枚举位，v1 不实现（留口是为了让方言表从一开始就不是二值）。 */
export type EngineId = 'claude-code' | 'codex' | 'pi'

/**
 * 方言 id：一个方言一个适配器文件。
 *
 * `jsonl-exec` 是**朴素档**（一次性 `exec --json` 行流），富档拿不到时的兜底形态，也是 pi 预留位。
 */
export type EngineDialectId = 'claude-agent-sdk' | 'codex-app-server' | 'jsonl-exec'

/**
 * 沙箱档。`default` = 工作区内自动、区外拦；`unattended` = 无人值守/跑分档。
 *
 * **两档都不含危险旗标**（`--dangerously-skip-permissions` /
 * `--dangerously-bypass-approvals-and-sandbox`）——这是安全铁律，不是默认值选择：
 * unattended 的含义是「不弹卡就拒绝」，不是「一律放行」。
 */
export type EngineSandboxProfileId = 'default' | 'unattended'

/** 调用模板里的续跑句柄占位符。展开由调用方做，descriptor 只存模板。 */
export const ENGINE_SESSION_ID_PLACEHOLDER = '{sessionId}'

/** 调用模板里的工作区根占位符（`--add-dir` / `--cd` 这类参数用）。 */
export const ENGINE_WORKSPACE_ROOT_PLACEHOLDER = '{workspaceRoot}'

/**
 * 能力位图：UI 与跑分按此**诚实降级**，而不是试探。
 *
 * 判据：两家能力差异真实存在（Claude Code 有 `canUseTool` 审批回调，codex 走 app-server 的审批
 * 请求；成本上报只有一家给）。把差异写成位图而不是 try/catch 探测，界面才能在一轮都没跑之前
 * 就说清「这个引擎没有审批回调」。
 */
export interface EngineCapabilities {
  /** 是否有增量流（否则只能整轮出结果）。 */
  streaming: boolean
  /** 是否上报自身工具调用的开始/结束（否则渲染只有文本）。 */
  toolEvents: boolean
  /** 是否有原生审批回调（否则 Velar 的确认卡接不上，只能靠沙箱兜底）。 */
  approvalCallback: boolean
  /** 是否支持按会话句柄续跑（reattach 的前提）。 */
  resume: boolean
  /** 是否能消费 MCP（后续「Velar 手借外脑」批的接口面）。 */
  mcpConsumer: boolean
  /** 是否上报用量/成本。 */
  costReport: boolean
}

/**
 * 调用参数模板（纯数据，占位符见本文件常量）。
 *
 * 三格分工：`dialectArgs` 起**富档**的传输通道（常驻进程），`turnArgs`/`resumeArgs` 是
 * **headless 兜底**（一次性 exec）。富档拿不到时降级走后两格，两条路的旗标因此都在声明里。
 */
export interface EngineInvocationTemplate {
  /**
   * 启动方言传输通道的参数。
   *
   * 空数组是合法值且有明确含义：该方言的 SDK 自己负责 spawn CLI，宿主不另起进程
   * （`claude-agent-sdk` 即如此），不是「忘了填」。
   */
  dialectArgs: readonly string[]
  /** headless 单轮调用参数模板。 */
  turnArgs: readonly string[]
  /** headless 续跑参数模板；`capabilities.resume === false` 时为空数组。 */
  resumeArgs: readonly string[]
}

/**
 * 引擎的 CLI 连接面：整份复用连接器定义的 executable / probe / setup 形状，只去掉 `toolName`。
 *
 * 去掉 `toolName` 是判决：引擎**不暴露成 agent 工具**。把引擎包成 Velar 的一把手就回到了
 * 「双 agent loop 打架」，正是接入形态否决掉的路。
 */
export type EngineConnectorDefinition = Omit<CliConnectorDefinition, 'toolName'>

/** 一个外部 agent 引擎的声明式描述符（纯数据；行为在 driver / dialect）。 */
export interface EngineDescriptor {
  id: EngineId
  name: string
  connector: EngineConnectorDefinition
  dialect: EngineDialectId
  invocation: EngineInvocationTemplate
  sandboxProfiles: Record<EngineSandboxProfileId, readonly string[]>
  /**
   * 能力位图。**别和 `connector.capabilities` 搞混**：那一格是连接器继承下来的展示用标签
   * （字符串数组，只影响筛选与图标），这一格是决定 UI 与跑分怎么降级的行为位。
   */
  capabilities: EngineCapabilities
  /**
   * 引擎自家会话账本目录，**相对用户主目录**（`.claude/projects` / `.codex/sessions`）。
   * 只登记不搬家：Velar 不解析、不复制、不清理这些文件——那是引擎自己的持久化领地。
   */
  sessionHome: string
}

/** 审批种类；`unknown` 是兜底档，方言认不出的请求也必须能落卡而不是被吞掉。 */
export type EngineApprovalKind = 'tool-use' | 'apply-patch' | 'command-exec' | 'unknown'

/**
 * 一条挂起的引擎审批。
 *
 * `payload` 刻意是不透明记录：Velar 只渲染与回传，不解释方言语义。解释它就等于在抽象层之外
 * 复制一份方言知识，两处必漂。
 */
export interface EnginePendingApproval {
  approvalId: string
  turnSeq: number
  kind: EngineApprovalKind
  /** 确认卡标题（方言给的一句话摘要）。 */
  title: string
  /** 确认卡正文；方言没给就是 null，不要用空串冒充「有正文」。 */
  detail: Nullable<string>
  payload: Readonly<Record<string, unknown>>
  requestedAt: number
}

/**
 * 审批结论：直接复用既有的 {@link ApprovalDecision} 信封。
 *
 * 不新造 verdict 类型是刻意的——审批走既有确认链（`Chat_Provide*`），另造一个形状只会在
 * 路由处多一次翻译，且两份「批准」的语义迟早分叉。
 */
export type EngineApprovalVerdict = ApprovalDecision

/**
 * 归一化流里来自引擎的 `AgentEvent` 子集。
 *
 * 只收这六种：文本、思考、工具三件套、notice。刻意排除的：
 *  - `turn-context` / `worker-thread` / `runtime` —— 那是 Velar 自己的执行语义，引擎不产生；
 *  - `assistant-generated-file` / `assistant-source` —— 引擎产物走工作区文件，不走内联附件。
 * 需要新增时在这里加一项，而不是在方言里塞自定义 type。
 */
export type EngineStreamAgentEvent = Extract<
  AgentEvent,
  {
    type: 'text-delta' | 'reasoning-delta' | 'tool-start' | 'tool-progress' | 'tool-done' | 'notice'
  }
>

/** 审批请求条目：归一化流里**唯一**的非 AgentEvent 成员。 */
export interface EngineApprovalRequestItem {
  seq: number
  kind: 'approval-request'
  approval: EnginePendingApproval
}

/**
 * 归一化流条目 = `AgentEvent` 子集 + 单调 seq，外加审批请求。
 *
 * **判别方式**：带 `kind` 的是审批请求，带 `type` 的是 AgentEvent 直译。两个判别字段而不是一个，
 * 是为了让 AgentEvent 成员保持**原样可转发**——多塞一个 `kind` 就得在转发前剥字段，
 * 「零第二渲染路」也就名存实亡。
 *
 * `seq` 由方言适配器逐条单调递增，是 WAL 里 `lastEventSeq` 的唯一来源（reattach 靠它去重）。
 */
export type EngineStreamItem =
  | ({ seq: number } & EngineStreamAgentEvent)
  | EngineApprovalRequestItem

/** turn 的生命周期状态。`orphaned` = 进程没了但 WAL 还停在 running（重启扫描时判定）。 */
export type EngineTurnState = 'running' | 'completed' | 'aborted' | 'failed' | 'orphaned'

/**
 * turn WAL 记录：**turn 开始前先写**，引擎回报会话句柄后补写。
 *
 * 不变量：
 *  - `(velarSessionId, turnSeq)` 唯一，`turnSeq` 在一条会话内单调递增；
 *  - `state === 'running'` 的记录在进程重启后一律先判 `orphaned`，再由 reattach 决定补收还是弃掉；
 *  - `pendingApprovals` 是**权威**的挂起集：重启后确认卡从它重建，不从内存快照重建。
 */
export interface EngineTurnWalRecord {
  velarSessionId: string
  engineId: EngineId
  /** 引擎自己的会话句柄；首轮为 null，引擎回报后补写（续跑靠它）。 */
  engineSessionId: Nullable<string>
  turnSeq: number
  lastEventSeq: number
  /** 已桥接给 chatStreamProtocol 的文本字符数；原生补拉整段文本时按此裁掉已交付前缀。 */
  deliveredTextChars: number
  pendingApprovals: EnginePendingApproval[]
  startedAt: number
  state: EngineTurnState
}

/** 单轮请求。prompt 已由上游拼好（turn-context chips 与记忆召回是纯文本前缀，引擎无感知）。 */
export interface EngineTurnRequest {
  velarSessionId: string
  /** Velar WAL 的当前 turn 序号；审批条目必须逐字带回这一值。 */
  turnSeq: number
  /** 续跑句柄；null = 首轮。 */
  engineSessionId: Nullable<string>
  prompt: string
  /** 引擎的工作目录 = 会话绑定的项目根；沙箱档以它为写边界。 */
  workspaceRoot: string
  sandboxProfile: EngineSandboxProfileId
  signal: AbortSignal
  /** 引擎首次回报原生会话句柄时立即补写 WAL；调用方不得等到 turn 结束。 */
  onEngineSessionId(engineSessionId: string): Promise<void>
}

/** 重启补收请求；方言只能按原生协议能力恢复，不能伪造仍可 resolve 的审批。 */
export interface EngineReattachRequest {
  velarSessionId: string
  engineSessionId: string
  turnSeq: number
  lastEventSeq: number
  deliveredTextChars: number
  pendingApprovals: readonly EnginePendingApproval[]
  workspaceRoot: string
  signal: AbortSignal
  onTerminalState(state: Extract<EngineTurnState, 'completed' | 'aborted' | 'failed'>): void
}

/**
 * 方言适配器：**只做翻译，禁长业务**。
 *
 * 记忆注入 / 渲染增强 / 跑分采集一律在抽象层之外消费归一化流。判据：方言文件是两家 CLI 协议
 * 漂移的接触面，业务混进来就会跟着协议一起被重写。
 */
export interface EngineDialectAdapter {
  readonly dialect: EngineDialectId
  startTurn(request: EngineTurnRequest): AsyncIterable<EngineStreamItem>
  reattach(request: EngineReattachRequest): AsyncIterable<EngineStreamItem>
  approve(approvalId: string, verdict: EngineApprovalVerdict): Promise<void>
  cancel(): Promise<void>
  close(): Promise<void>
}

/** 方言适配器工厂：一条引擎会话一个实例（适配器持有进程/连接，不可跨会话共享）。 */
export type EngineDialectAdapterFactory = (descriptor: EngineDescriptor) => EngineDialectAdapter

/** 引擎就绪度：直接沿用连接器探针的语义，不另立一套状态词。 */
export type EngineReadinessStatus =
  | 'ready'
  | 'available'
  | 'missing'
  | 'unauthenticated'
  | 'error'

/**
 * 引擎探针报告：状态 + 该状态下的自救引导。
 *
 * `guidance` 在 ready/available 时为 null——「失败了」不是诊断，「缺 X、装法是 Y」才是，
 * 所以引导跟着失败状态一起给出，而不是让调用方自己去 descriptor 里翻。
 */
export interface EngineProbeReport {
  engineId: EngineId
  engineName: string
  executable: string
  status: EngineReadinessStatus
  /** 已装且已鉴权（两家均使用 descriptor 声明的稳定 auth 子命令探测）。 */
  ready: boolean
  versionOutput: Nullable<string>
  error: Nullable<string>
  guidance: Nullable<EngineSetupGuidance>
}

/** 探针失败时给出的一步引导（原样取自 descriptor 的 connector.setup）。 */
export interface EngineSetupGuidance {
  /** 需要用户做什么：装它，还是登录它。 */
  action: 'install' | 'auth'
  title: string
  description: Nullable<string>
  commands: readonly EngineSetupCommand[]
  documentationUrl: Nullable<string>
  nextSteps: readonly string[]
}

export interface EngineSetupCommand {
  label: string
  command: string
}
