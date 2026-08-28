/** Desktop Hook 产品契约。 */

import type { ChatPromptFeatureId, ExecutionModeId } from '@velaros-ai/agent/protocol'
import type { RunProfileSelectionId } from '@velaros-ai/agent/protocol'
import type { ChatProviderId, ReasoningLevel } from '@velaros-ai/model/contracts'

import type { AgentEngineId } from './desktopAgentEngineContracts'
import type { DesktopCapabilityScope } from './desktopCapabilityContracts'
import type { ScheduledTaskSchedule } from './desktopScheduledTaskContracts'

export type VelarHookEventKind =
  | 'chat.send.accepted'
  | 'chat.abort.requested'
  | 'session.created'
  | 'session.saved'
  | 'session.loaded'
  | 'session.deleted'
  | 'execution.agent'
  | 'execution.state'
  | 'execution.debug'
  | 'command.received'
  | 'command.accepted'
  | 'command.completed'
  | 'command.rejected'
  | 'command.failed'

export type VelarHookCommandKind =
  | 'send_task'
  | 'start_workbench_session'
  | 'abort_session'
  | 'provide_guidance'
  | 'provide_input'
  | 'focus_session'
  | 'capture_window'
  | 'show_browser_preview'
  | 'get_status'
  | 'get_transcript'
  | 'get_debug'
  | 'resolve_confirmation'
  | 'get_runtime_status'
  | 'wait_for_idle'
  | 'list_sessions'
  | 'compact_session'
  | 'governance_op'
  | 'arm_handoff'
  | 'resolve_handoff'
  | 'create_scheduled_task'
  | 'plugin_op'
  | 'mod_op'
  | 'navigate_page'
  | 'config_op'
  | 'guide_op'
  | 'bridge_ping'
  | 'list_peers'
  | 'send_peer_message'
  | 'spawn_member'

export interface VelarHookEvent {
  id: string
  sequence: number
  timestamp: number
  kind: VelarHookEventKind
  source: string
  sessionId?: string
  executionId?: string
  payload: Record<string, unknown>
}

export type VelarHookEventInput = Omit<VelarHookEvent, 'id' | 'sequence' | 'timestamp'> & {
  id?: string
  timestamp?: number
}

export interface VelarHookEventQuery {
  afterSequence?: number
  limit?: number
  sessionId?: string
  kinds?: VelarHookEventKind[]
}

export interface VelarHookSnapshot {
  events: VelarHookEvent[]
  nextSequence: number
  droppedBeforeSequence: number
}

interface VelarHookBaseCommand {
  id?: string
  source?: string
  sessionId: string
  metadata?: Record<string, unknown>
}

/**
 * send_task 可选的发送配置覆盖：让外部 hook 像 UI composer 一样指定本次请求的运行参数。
 * 省略的字段回落到目标 session/workspace 上下文的默认值。非法值由后端 resolveChatSendRequest 兜底校验。
 */
export interface VelarHookSendTaskConfig {
  /** 思考力度 5 档（off/low/medium/high/ultra）。 */
  reasoningLevel?: ReasoningLevel
  /** 运行模式（工具面/提示词预算/上下文窗口）。 */
  runProfile?: RunProfileSelectionId
  /** 指定 provider（不指定用上下文已选 provider）。 */
  provider?: ChatProviderId
  /** 指定模型（不指定用上下文已选模型）。 */
  model?: string
  /** 严格按 provider/model 执行；未配置或解析成其他模型时直接失败。 */
  requireExactModel?: boolean
  /** 能力开关（**只含能力**）；省略时回落会话上次生效值。 */
  promptFeatures?: ChatPromptFeatureId[]
  /**
   * 执行模式轴（目标 / 计划）；省略时回落会话上次生效值。
   *
   * 与 `promptFeatures` 分开是 2026-08-06 拆轴的产物：两者的「省略即回落」语义相同，但
   * 挤在一根轴上时，任何一处只想改能力的调用都会连模式一起覆盖（proposal 模式漏传 footgun）。
   */
  executionModes?: ExecutionModeId[]
  /** @deprecated 已并入 `executionModes`；旧脚本入口保留。 */
  goalMode?: boolean
  /** 选中技能 id（等价 composer / 选择）；配合 $ARGUMENTS：消息文本即调用参数。 */
  selectedSkillIds?: string[]
  /** 纯聊天模式（与 space 正交）。 */
  pureChatMode?: boolean
}

/** hook 发送携带的图片输入;与 SerializedImageAttachment 同构(types 模块不反向依赖 index 聚合,先例同 scheduledTask)。 */
export interface VelarHookSerializedImageAttachment {
  id: string
  kind: 'image'
  filename: string
  mediaType: string
  /** base64(不带 data: 前缀)。 */
  data: string
  size: number
}

export interface VelarHookSendTaskCommand extends VelarHookBaseCommand {
  kind: 'send_task'
  message: string
  workspaceRoot?: string
  /** 新建成员的显式产品空间；具体绑定语义由空间 descriptor 声明。 */
  space?: DesktopCapabilityScope
  /**
   * 目标 folder（对话）id。存在时把本次 sessionId 作为**新成员**追加；不存在时以该 id
   * 创建 folder。省略才生成独立随机 folder。调用方因此可以稳定维护一段多工作区对话。
   */
  folderId?: string
  /** 浏览器工作区成员的目标站点 URL；给了则把新成员建成 browser 工作区。 */
  browserSiteUrl?: string
  /**
   * 外部 agent 引擎 id；**engine 空间新建会话必填**（配合 `workspaceRoot`）。
   *
   * 为什么不能省：engine 空间的 Velar 工具注入是空集（`VelarToolFreeSpaceToolScopes`），
   * 执行体只能来自 folder 的 `executionBinding`。没有它建出来的 engine 会话 = 零工具 + 无引擎
   * 的空壳，发什么都跑不动且不报错。所以缺席在网关判非法，而不是让它静默变砖。
   * 只在**新建**成员时使用；打进已存在会话时忽略（绑定不可变，切执行体必须新建 folder）。
   */
  engineId?: AgentEngineId
  /** 本次发送的运行参数覆盖；等价 UI composer 的模型/运行模式/思考力度等选择。 */
  config?: VelarHookSendTaskConfig
  /** 图片输入（等价 composer 贴图/选图）；renderer 会按 image part 发给模型。 */
  imageAttachments?: VelarHookSerializedImageAttachment[]
}

/**
 * 在指定 Workbench 项目中创建一个新的成员会话并发送首条消息。
 * sessionId 可选；省略时由 hook gateway 生成，调用方从命令结果中取得后继续 wait/stream/read。
 */
export interface VelarHookStartWorkbenchSessionCommand {
  kind: 'start_workbench_session'
  id?: string
  source?: string
  sessionId?: string
  metadata?: Record<string, unknown>
  projectRoot: string
  message: string
  config?: VelarHookSendTaskConfig
}

export interface VelarHookAbortSessionCommand extends VelarHookBaseCommand {
  kind: 'abort_session'
  /**
   * 中止原因。**不进内核**（`ChatAbortRequest` 是包契约，只有 sessionId，中止对模型是
   * 硬切断而不是一条消息），只记进 hook 事件账（`chat.abort.requested` 的 payload）——
   * 让事后翻 `events` 的人能知道这次中止是谁、为什么发的。想让模型"知道"为什么被打断，
   * 用 `provide_guidance`，不要指望这个字段。
   */
  reason?: string
}

export interface VelarHookProvideGuidanceCommand extends VelarHookBaseCommand {
  kind: 'provide_guidance'
  message: string
}

/**
 * 应答会话的"等待用户输入"提示（awaiting-input），等价前端在输入框回答被 agent 追问的问题。
 * 与 provide_guidance 不同：guidance 是运行中追加引导，provide_input 是应答显式的输入等待点。
 */
export interface VelarHookProvideInputCommand extends VelarHookBaseCommand {
  kind: 'provide_input'
  answer: string
}

/**
 * 把目标会话所在的窗口/界面聚焦到前台并选中该会话——不发消息、不改运行态，纯界面导航。
 * 让外部驱动能"把人的视线带到正在操作的会话上"，实现操作可见。
 */
export interface VelarHookFocusSessionCommand extends VelarHookBaseCommand {
  kind: 'focus_session'
}

/**
 * 截取主窗口当前画面并存成 PNG 文件，返回文件路径——供外部驱动自证界面反馈
 * （"我这一步操作后界面确实变成了这样"）。
 *
 * `sessionId` **可选**，两种语义刻意分开：
 * - 给了 = 「切到这个会话再拍」：会走窗口先行（前置 + 选中目标会话，界面被拉回聊天页）。
 * - 省略 = 「拍现在屏幕上的东西」：不聚焦、不选会话、不改路由。
 *
 * 后者是控制面自证的唯一可行路径：`navigate --page settings` 之后如果截图还强行选会话，
 * 主窗口会被拉回 `#/chat`，永远拍不到设置/插件市场/任务/归档页（真机踩坑）。
 */
export interface VelarHookCaptureWindowCommand {
  kind: 'capture_window'
  id?: string
  source?: string
  /** 省略 = 拍当前界面；给了 = 先切到该会话再拍。 */
  sessionId?: string
  metadata?: Record<string, unknown>
  /** 截图落盘目录；省略用系统临时目录。文件名由服务端按会话+时间生成。 */
  outputDir?: string
}

/**
 * 显示某条浏览器会话的系统级画中画观察窗。
 * 窗口由 Electron 主进程创建，不嵌在主窗口 DOM 中，可独立移动、缩放和跨桌面置顶。
 */
export interface VelarHookShowBrowserPreviewCommand extends VelarHookBaseCommand {
  kind: 'show_browser_preview'
  /**
   * 浏览器运行时作用域 id；省略时观察 `sessionId` 本身那张页面。
   *
   * 只有一个聊天会话挂了多张浏览器页面（多条 browser-site 线程）时才需要显式指定。
   * 前身是必填的 crew lane `instanceId`（例如 browser-1）——crew 实例已删除，那种 id
   * 在运行时不存在，填什么都定位不到页面。
   */
  browserScopeId?: string
  /** 观察窗标题；省略时使用 Browser <sessionId>。 */
  title?: string
  /** 观察窗界面语言；省略时使用 zh-CN。 */
  locale?: 'zh-CN' | 'en-US'
}

export interface VelarHookGetStatusCommand extends VelarHookBaseCommand {
  kind: 'get_status'
}

/** 读取会话转录（messages：role/text/工具调用 + 截断后的工具结果），用于外部调试分析。 */
export interface VelarHookGetTranscriptCommand extends VelarHookBaseCommand {
  kind: 'get_transcript'
  /** 只取最近 N 条消息；省略取全部。 */
  limit?: number
}

/** 读取会话调试包（等价调试面板下载的 providerTurns），用于外部分析执行链路。 */
export interface VelarHookGetDebugCommand extends VelarHookBaseCommand {
  kind: 'get_debug'
  /** 只取最近 N 轮 turnContext；省略取全部。 */
  limit?: number
  /**
   * full=true 返回未截断的完整上下文可观测性：系统提示词全文、逐段 promptSegments（含文本）、
   * 跳过的段及原因、召回记忆、完整消息与助手响应、允许工具全表、工具分配/规划/控制面账本。
   * 供自动化测试工作台把内部 agent 的每一步与完整上下文归档到磁盘。默认 false（紧凑截断视图）。
   */
  full?: boolean
}

/** 程序化 resolve 工具确认流（permission/confirmation 卡片），等价前端点「批准/拒绝」。 */
export interface VelarHookResolveConfirmationCommand extends VelarHookBaseCommand {
  kind: 'resolve_confirmation'
  /** true=批准，false=拒绝。 */
  approved: boolean
  /** 拒绝时给模型的说明（可选）。 */
  rejectionMessage?: string
  /**
   * 内嵌 user-action-card 的点选结果(可选),等价前端点卡片上的具体动作按钮。
   * 只传 approved 对「读卡结果决定语义」的工具不够——如 proposal_review 要求
   * actionKind==='acknowledge' 才算批准、scheduled-task 提案卡点确认才建任务;
   * headless 驱动(自驱测试/无人值守)不带该字段时这类卡会被判为退回。
   */
  cardResults?: Array<{
    cardId: string
    /**
     * 卡片动作 kind（如 'acknowledge' / 'enable_prompt_features' / 'submit_form'）。
     *
     * **可省略**：省略时主进程按该卡的真实动作面解析出同向的无载荷动作。调用方一般看不到卡面，
     * 自己猜一个默认值就会指向卡上根本没有的按钮（插件卡的批准位是 enable_prompt_features，
     * preset 确认卡没有 reject），而结果照样被收下。
     */
    actionKind?: string
    approved: boolean
    message?: string
    values?: Record<string, string | number | boolean | string[]>
  }>
}

/** 查询会话实时运行态（running / 待确认 / 待输入 / 排队 / 后台 job），用于实时观测与自动放行决策。 */
export interface VelarHookGetRuntimeStatusCommand extends VelarHookBaseCommand {
  kind: 'get_runtime_status'
}

/**
 * 长轮询等待：挂起直到目标会话**空闲**（running=false）、或出现**待确认/待输入**、或到达
 * timeoutMs 上限才返回，避免调用方 sleep 轮询。返回内容同 get_runtime_status，另带
 * waited/timedOut 与 `settleReason`（真结论位：completed / already-idle / never-ran /
 * pending-user / timeout / session-not-found / unknown）。
 */
export interface VelarHookWaitForIdleCommand extends VelarHookBaseCommand {
  kind: 'wait_for_idle'
  /**
   * 本次等待的**总预算**（ms）；省略用服务端默认，服务端会 clamp 到安全上限。
   * 启动宽限也被它钳住——所有路径都在这个预算内返回。
   */
  timeoutMs?: number
  /**
   * 启动宽限（ms）：`send` 是即发即回的，从命令返回到内核真的 `running=true` 之间有一段窗口，
   * 这段时间里"不忙"不等于"跑完了"。宽限内即使不忙也继续等，直到**看见过 running** 或宽限用完。
   *
   * 省略用服务端默认，并按 `timeoutMs` 钳制。已经确认在跑的会话不受影响（看见 running 后
   * 宽限立即失效）。**不会**按"这个会话以前跑过"提前收尾：`send` 是即发即回的，"以前跑过 +
   * 此刻不忙"与"新任务还在派发途中"在快照上一模一样，按前者提前返回就是把宽限白加了。
   * 明确知道没有发送在途（例如只是复核一下空闲）时传 `--startup-grace-ms 0` 立即取结论。
   */
  startupGraceMs?: number
}

/** 列出所有 folder（对话）及其工作区成员（id/space/标题/活跃），用于发现成员会话 id。无需 sessionId。 */
export interface VelarHookListSessionsCommand {
  kind: 'list_sessions'
  id?: string
  source?: string
  sessionId?: string
  metadata?: Record<string, unknown>
}

/**
 * 直通创建定时任务(等价 UI 在提案卡上点确认):自驱测试/无人值守闭环需要任务夹具,
 * 而 schedule:propose 的提案卡是 notice(非阻塞确认),headless 无法点击。无需 sessionId。
 */
export interface VelarHookCreateScheduledTaskCommand {
  kind: 'create_scheduled_task'
  id?: string
  source?: string
  sessionId?: string
  metadata?: Record<string, unknown>
  name: string
  prompt: string
  schedule: ScheduledTaskSchedule
  workspaceRoot?: string
  browserUrl?: string
  /**
   * 省略默认 system。
   *
   * 刻意不含 `engine`：定时任务由 Velar 自己的无人值守 runner 执行，engine 空间的执行体是
   * 外部 agent 进程（有自己的审批与会话账本），不是 runner 能驱动的东西。
   */
  space?: 'system' | 'project' | 'browser'
  /** 省略默认 true。 */
  enabled?: boolean
  /** 与立即派发任务相同的能力/模型运行覆盖，持久化到每次定时执行。 */
  config?: VelarHookSendTaskConfig
}

export interface VelarHookSessionMemberSummary {
  sessionId: string
  space: Nullable<string>
  workspaceRoot: Nullable<string>
  title: Nullable<string>
  messageCount: number
  updatedAt: number
}

export interface VelarHookSessionFolderSummary {
  folderId: string
  title: Nullable<string>
  activeMemberSessionId: string
  updatedAt: number
  /**
   * 归档时间；非 null = 该对话只在归档页显示。
   *
   * 必须出现在发现面上：`focus`/`send` 对归档 folder 与 UI 同策略**静默不切**，而命令层照样
   * 返回 `focused:true`——驱动方只有在这里看得见 archivedAt，才能把"界面没动"与"命令失败"分开。
   */
  archivedAt: Nullable<number>
  /**
   * folder 级执行体绑定；非 null = 该对话的全部成员由外部 agent 引擎执行。
   *
   * 同样是发现面必需：引擎会话的 `guide` / `input` 会被 ChatService 直接判 UNAVAILABLE，
   * 不透出绑定，驱动方只能靠踩雷才知道这条对话不吃 Velar 的运行中干预。
   */
  executionBinding: Nullable<{
    kind: 'engine'
    engineId: AgentEngineId
    workspaceRoot: string
  }>
  members: VelarHookSessionMemberSummary[]
}

export interface VelarHookListSessionsData extends Record<string, unknown> {
  folderCount: number
  folders: VelarHookSessionFolderSummary[]
}

/**
 * 手动开一次治理 epoch（上下文治理 v2）。
 *
 * 语义与模型调 `context:distill` 完全一致——**请求开一次 epoch**：绕过水位触发线，但反空转、
 * 尾保护、达标即停等器械纪律一条不减。手动不等于强拆，压不下去的出路是转交而非压尾。
 *
 * 就地在 main 进程做完（账本与治理器都住在那里），不再绕 renderer 跑压缩循环。返回 epoch
 * 报告摘要；目标会话还没编译过（没有账本）时 `applied:false` + `reason:'no-ledger'`，不是错误。
 */
export interface VelarHookCompactSessionCommand extends VelarHookBaseCommand {
  kind: 'compact_session'
}

/**
 * 上下文治理实验臂控制（B3 测量电池的臂切换机制）。
 *
 * 存在的理由：`config_op patch` 只把 `contextGovernance` 写进 settings.json，**活着的治理注册表
 * 不会重读**——它在装配期按值拿过一次配置就再也不问了。用 `config_op` 切臂等于把四条臂的
 * 数据全跑成同一条臂，而且没有任何报错。本命令是唯一同时做到"写盘 + 推给运行中治理器"的路径。
 *
 * - `op:'status'`：只读。返回治理器**当前生效**的完整配置、反查出的臂名、可用预设名单；带
 *   `sessionId` 时附该会话的 epoch 报告与转交信号。
 * - `op:'set_arm'`：按预设名切臂（可叠加 `overrides` 扫参），落盘 + 推给注册表。
 * - `op:'reset'`：把 `contextGovernance` 清回 `{}`（全默认），跑分收尾还原用。
 *
 * **生效边界**：注册表按设计只对**新会话**应用新配置（半程换水位会让同一本账本前后半段按两套
 * 规则治理，epoch 报告当场失去可比性）。所以切臂后必须开新会话；确实要就地生效时传
 * `invalidateSessionId` 丢弃该会话的全部治理状态。
 *
 * 无需 sessionId。内测门控：official/administrator 账号（与 `config_op` 同门）。
 */
export interface VelarHookGovernanceOpCommand {
  kind: 'governance_op'
  id?: string
  source?: string
  sessionId?: string
  metadata?: Record<string, unknown>
  op: 'status' | 'set_arm' | 'reset'
  /** `set_arm` 的预设名：`A0-truncation` | `A1-mechanical` | `A2-distill-always` | `A3-adaptive`。 */
  arm?: string
  /** 叠加在预设之上的旋钮覆盖（B4 扫参用；与预设做顶层浅合并，`instruments` 仍由预设决定）。 */
  overrides?: Record<string, unknown>
  /** 传入则同时丢弃该会话的治理状态，让新配置就地生效（默认只影响新会话）。 */
  invalidateSessionId?: string
}

/**
 * 测试驱动：绕过「压不下去+变频繁」自适应降级判定，直接给目标会话布防一张转交建议卡
 * （等价调试面板 forceArm）。触发数学另有纯函数单测覆盖；此命令只为 headless 驱动卡片后链路。
 */
export interface VelarHookArmHandoffCommand extends VelarHookBaseCommand {
  kind: 'arm_handoff'
}

/** 程序化解析转交建议卡（等价点击「开新会话续跑」/「暂不」），批准即走真实简报+新会话续跑链。 */
export interface VelarHookResolveHandoffCommand extends VelarHookBaseCommand {
  kind: 'resolve_handoff'
  /** true=开新会话续跑，false=暂不（snooze）。 */
  approved: boolean
}

/**
 * 资源插件运维命令(headless 驱动插件市场链路;无需 sessionId,直通 main 侧 installer)。
 * op=list 返回目录+安装态;install 后台起安装(结果轮询 list 观察 status);
 * set_enabled 启停已装插件。
 */
export interface VelarHookPluginOpCommand {
  kind: 'plugin_op'
  id?: string
  source?: string
  sessionId?: string
  metadata?: Record<string, unknown>
  op: 'list' | 'install' | 'set_enabled'
  /** install/set_enabled 的目标插件 id。 */
  pluginId?: string
  /** set_enabled 的目标状态。 */
  enabled?: boolean
}

/**
 * Agent-lab control-plane handle for the product mod registry. It must call the same ModService
 * activation path as Settings; this is not a second loader and cannot install or bypass signatures.
 */
export interface VelarHookModOpCommand {
  kind: 'mod_op'
  id?: string
  source?: string
  sessionId?: string
  metadata?: Record<string, unknown>
  op: 'list' | 'set_enabled'
  modId?: string
  enabled?: boolean
}

/**
 * 主窗口可导航页面 id（与 renderer 页面注册表一致；主进程侧映射到 hash 路径）。
 *
 * 刻意**不含** `workbench`：Workbench 已迁出本仓成为独立应用，主进程既没有它的 hash 路由、
 * 网关的 validPages 也不收它。留着这个枚举位只会让调用方以为能导航过去，然后拿到一句泛泛的
 * INVALID_PAGE（能力搬走了就不许继续宣称，见 code-standard §2.10）。
 */
export type VelarHookNavigatePageId =
  'chat' | 'tasks' | 'archive' | 'profile' | 'token-usage' | 'mods' | 'settings'

/**
 * 把主窗口导航到指定页面（AI 操控应用的基础动作之一）。page=settings 时可带
 * settingsTab/settingsFocus 深链（值由 renderer 设置路由契约校验，非法值按默认 tab 落地）。
 * 无需 sessionId。内测门控：official/administrator 账号。
 */
export interface VelarHookNavigatePageCommand {
  kind: 'navigate_page'
  id?: string
  source?: string
  sessionId?: string
  metadata?: Record<string, unknown>
  page: VelarHookNavigatePageId
  settingsTab?: string
  settingsFocus?: string
}

/**
 * 配置读写命令（AI 操控应用的基础动作之一）。get 返回整段配置；patch 做 read-merge-write：
 * **嵌套对象递归合并、数组与标量整块替换**，所以改一个深层键（如
 * `{"advancedRuntime":{"maxConcurrentSubAgents":6}}`）不会把同块兄弟键打回默认值。
 * 写入走 ConfigService 既有 normalizer 兜底。无需 sessionId。内测门控：official/administrator 账号。
 */
export interface VelarHookConfigOpCommand {
  kind: 'config_op'
  id?: string
  source?: string
  sessionId?: string
  metadata?: Record<string, unknown>
  op: 'get' | 'patch'
  key: 'chat' | 'system'
  /** op=patch 时的顶层浅合并补丁。 */
  patch?: Record<string, unknown>
}

export interface VelarHookGuideBubbleOption {
  id: string
  label: string
}

/**
 * 动态引导气泡内容（AI 引导编排器逐步下发；文案是最终字符串，不走 i18n key）。
 * anchorId 引用 renderer 锚点注册表（tourAnchors）；未知/缺省 → 居中卡片。
 */
export interface VelarHookGuideBubbleInput {
  anchorId?: string
  title: string
  body: string
  /** 选项按钮（AI 生成的兴趣方向等）；用户点选后经 wait_result 回报 optionId。 */
  options?: VelarHookGuideBubbleOption[]
  /** 是否显示自由输入框（用户自定义想去哪）。 */
  allowInput?: boolean
  inputPlaceholder?: string
  /** 是否显示「继续」按钮（纯讲解步骤）。 */
  showNext?: boolean
  placement?: 'top' | 'bottom' | 'left' | 'right' | 'auto'
}

export type VelarHookGuideResultKind = 'option' | 'input' | 'next' | 'dismiss'

/** 用户对动态引导气泡的应答（renderer 回报，经 guide_op wait_result 取回）。 */
export interface VelarHookGuideBubbleResult extends Record<string, unknown> {
  bubbleId: string
  kind: VelarHookGuideResultKind
  optionId?: string
  text?: string
}

/**
 * 动态引导气泡命令：show 在主窗口显示一个气泡（返回 bubbleId），wait_result 长轮询
 * 用户应答（点选/输入/继续/关闭），hide 收起。配合 navigate_page/send_task 组成
 * 「AI 带用户逛」的完整原语。无需 sessionId。内测门控：official/administrator 账号。
 */
export interface VelarHookGuideOpCommand {
  kind: 'guide_op'
  id?: string
  source?: string
  sessionId?: string
  metadata?: Record<string, unknown>
  op: 'show' | 'hide' | 'wait_result'
  /** op=show 的气泡内容。 */
  bubble?: VelarHookGuideBubbleInput
  /** op=wait_result 的目标气泡；省略等待最近一次 show 的气泡。 */
  bubbleId?: string
  /** op=wait_result 的最长挂起时间（ms）；服务端 clamp 到安全上限。 */
  timeoutMs?: number
}

/** 主进程 → renderer 的引导气泡推送载荷。 */
export type OnboardingGuideCommandEvent =
  { kind: 'show'; bubbleId: string; bubble: VelarHookGuideBubbleInput } | { kind: 'hide' }

/**
 * 探测 renderer hook 桥是否真在消费事件（main→renderer ping / renderer→main pong 往返）。
 * 与 list/runtime 等 main 侧命令的区别：HMR/整页重载可能让 renderer 监听静默断掉，
 * main 侧命令照常 completed 而 send_task 事件被丢弃——只有 renderer 往返能抓到这种假活。
 * 不建会话、不发消息、不聚焦窗口，零 UI 副作用。无需 sessionId。
 */
export interface VelarHookBridgePingCommand {
  kind: 'bridge_ping'
  id?: string
  source?: string
  sessionId?: string
  metadata?: Record<string, unknown>
  /** 等待 pong 的最长时间（ms）；省略用服务端默认，服务端会 clamp 到安全上限。 */
  timeoutMs?: number
}

/**
 * 同组同伴：与调用方**同一个 folder** 里的另一条成员会话。
 *
 * folder 是产品里唯一的会话分组边界（`FolderRegistryStore` 的「虚拟文件夹/会话组」），因此
 * 它也是同伴通信的**信任边界**：跨 folder 不可寻址。这条判决让同伴面不需要任何机器级发现——
 * 组名单本来就在注册表里，进程也只有一个（`SingleInstanceGuard` + `DataRootLock`）。
 */
export interface VelarHookPeerSummary {
  sessionId: string
  /** 该同伴的产品空间；注册表里有、manifest 还没落盘时为 null。 */
  space: Nullable<string>
  workspaceRoot: Nullable<string>
  title: Nullable<string>
  updatedAt: number
  /** 是否为本次调用方自己（同伴表含自己，便于调用方核对身份）。 */
  isSelf: boolean
  /** 该成员是否由外部 agent 引擎执行（引擎成员不吃 Velar 的运行中干预）。 */
  enginePowered: boolean
}

/** 列出与 `sessionId` 同组的成员会话。只读、无副作用、不聚焦窗口。 */
export interface VelarHookListPeersCommand extends VelarHookBaseCommand {
  kind: 'list_peers'
}

export interface VelarHookListPeersData extends Record<string, unknown> {
  folderId: Nullable<string>
  peers: VelarHookPeerSummary[]
}

/**
 * 给同组同伴投一条**署名的、不抢焦点的**消息。
 *
 * 与 `send_task` 的分工是这条命令存在的全部理由：`send_task` 是「外部驱动派任务」——它会把
 * 主窗口拉到前台并聚焦目标会话，因为那条路径假设有人正盯着看。同伴消息是**会话之间**的横向
 * 协调，一次协调抢一次焦点会让用户没法在任何一条会话里安静工作，所以这里刻意不聚焦。
 *
 * 消息带发信人署名落进目标会话，用户与模型看到的是同一份归属信息。
 */
export interface VelarHookSendPeerMessageCommand extends VelarHookBaseCommand {
  kind: 'send_peer_message'
  /** 目标同伴的成员会话 id；必须与 `sessionId` 同组，否则判 PEER_NOT_IN_FOLDER。 */
  toSessionId: string
  message: string
}

export interface VelarHookSendPeerMessageData extends Record<string, unknown> {
  delivered: boolean
  fromSessionId: string
  toSessionId: string
  folderId: string
}

/**
 * 请求在**同一个 folder** 里新开一条成员会话来分担任务，需用户批准。
 *
 * 与派子 agent 的分工（产品判决，别合并）：子 agent 绑在发起者的一轮里、用户看不见过程、
 * 只能返回一个值就消失；新成员会话是**一等公民**——有自己的界面位置、能被用户随时接手打字、
 * 生命周期独立于发起者、并且可以双向持续通信。所以它消耗的是用户要负责的资源（一条会话、
 * 一份上下文预算、事后要自己管的东西），必须过批准门，而派子 agent 不必。
 *
 * 绑定沿用发起者的 `workspaceRoot` 与空间：成员会话的工作区**创建即固定**，所以这件事只能在
 * 创建时定；同根意味着新成员天然与发起者在同一个协作租约域（`WorkspaceCollaborationCoordinator`）
 * 里，文件冲突由既有租约机制兜，而不是靠新开一套隔离。
 */
export interface VelarHookSpawnMemberCommand extends VelarHookBaseCommand {
  kind: 'spawn_member'
  /** 给用户看的一句话：为什么需要多开一条会话。批准弹窗直接显示它。 */
  purpose: string
  /** 新成员开工的第一条消息。 */
  initialTask: string
  /** 等待用户批准的最长时间（ms）；服务端 clamp 到安全上限。 */
  timeoutMs?: number
}

export interface VelarHookSpawnMemberData extends Record<string, unknown> {
  approved: boolean
  /** 批准后新成员的会话 id；未批准为 null。 */
  sessionId: Nullable<string>
  folderId: Nullable<string>
  /** 未批准时的原因：用户拒绝、等待超时，或调用方自己不在任何 folder 里。 */
  reason: Nullable<string>
}

export type VelarHookCommand =
  | VelarHookSendTaskCommand
  | VelarHookStartWorkbenchSessionCommand
  | VelarHookAbortSessionCommand
  | VelarHookProvideGuidanceCommand
  | VelarHookProvideInputCommand
  | VelarHookFocusSessionCommand
  | VelarHookCaptureWindowCommand
  | VelarHookShowBrowserPreviewCommand
  | VelarHookGetStatusCommand
  | VelarHookGetTranscriptCommand
  | VelarHookGetDebugCommand
  | VelarHookResolveConfirmationCommand
  | VelarHookGetRuntimeStatusCommand
  | VelarHookWaitForIdleCommand
  | VelarHookListSessionsCommand
  | VelarHookCompactSessionCommand
  | VelarHookGovernanceOpCommand
  | VelarHookArmHandoffCommand
  | VelarHookResolveHandoffCommand
  | VelarHookCreateScheduledTaskCommand
  | VelarHookPluginOpCommand
  | VelarHookModOpCommand
  | VelarHookNavigatePageCommand
  | VelarHookConfigOpCommand
  | VelarHookGuideOpCommand
  | VelarHookBridgePingCommand
  | VelarHookListPeersCommand
  | VelarHookSendPeerMessageCommand
  | VelarHookSpawnMemberCommand

/**
 * 不需要云端登录的**纯本地**命令。
 *
 * 判决（2026-08-28）：同伴面是同一个进程内、同一个 folder 内的会话横向协调，既不消耗云端资源
 * 也不出网。让它继承 hook 网关的登录门，意味着断网或未登录时同组会话之间彼此失联——而那正是
 * 最需要它们互相打招呼的时候。其余命令一律照旧过 `cloudSessionAccess.createLease()`。
 *
 * 闭集刻意写在契约里而不是网关里：豁免名单是安全面，读契约的人必须看得见它。
 */
export const VelarHookLocalCommandKinds = [
  'list_peers',
  'send_peer_message',
  'spawn_member',
] as const satisfies readonly VelarHookCommandKind[]

export function isVelarHookLocalCommandKind(kind: VelarHookCommandKind): boolean {
  return (VelarHookLocalCommandKinds as readonly string[]).includes(kind)
}

export interface VelarHookCommandResult {
  ok: boolean
  commandId: string
  kind: VelarHookCommandKind
  status: 'accepted' | 'completed' | 'rejected' | 'failed'
  data?: Record<string, unknown>
  error?: {
    code: string
    message: string
  }
}

export interface VelarHookHttpEndpoint {
  url: string
  host: string
  port: number
}
