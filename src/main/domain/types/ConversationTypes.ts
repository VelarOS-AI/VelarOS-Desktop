import type { ConversationActivity } from '@velaros-ai/host-runtime/ConversationContracts'
import type {
  AuxiliaryModel,
  TaskEntry,
  TaskObservation,
} from '@velaros-ai/host-runtime/TaskScheduler'
import type { SessionBriefRunApi } from '@velaros-ai/velaros'
import type { ChatSendRequest, Person } from '@velaros/ipc'
import type {
  AppLocale,
  ExecutionHasPendingInteractionRequest,
  ExecutionHasPendingInteractionResult,
  ExecutionProvideGuidanceRequest,
  InteractionAnswer,
} from '@velaros/ipc/protocol'

import type { BrowserSpacePort } from '@velaros-ai/capabilities/browser'
import type { SessionsSpacePort } from '@velaros-ai/capabilities/sessions'
import type { WebSpacePort } from '@velaros-ai/capabilities/web'
import type {
  ActTracePage,
  ActTraceQuery,
  RuntimeSessionBinding,
  WorkspaceScript,
  VelarosAgentsOptions,
  VelarosSession,
} from '@velaros-ai/velaros'
import type { WidgetView } from '@velaros-ai/velaros/act/agents'
import type { ApprovalDecision, OperationContext } from '@velaros-ai/velaros/kernel'
import type { MemoryScopePort } from '@velaros-ai/velaros/memory'
import type { MediaGenerationApi, ModelDriver } from '@velaros-ai/velaros/model'
import type { NodeExecutionOutput } from '@velaros-ai/velaros/node'
import type { ActEventProjectorApi, ActPresentation } from '@velaros-ai/velaros/renderer'

import type { ConversationHandoff } from './ConversationHandoffTypes'
import type { CuaPort } from './CuaTypes'
import type { AgentFeedbackApi } from './FeedbackTypes'
import type { MemoryBinding } from './MemoryTypes'

/** 当前提交的回复语言、执行模式与实际接入的长期记忆能力。 */
export type ConversationHostInstructionOptions = Pick<ChatSendRequest, 'locale' | 'executionModes'>
/** 当前模型驱动。 */
type ConversationModel = ModelDriver
/** 模型驱动声明的窗口上限。 */
export type ConversationModelLimits = ConversationModel['limits'] & {
  /** 未经服务商确认的试探容量；只用于说明分母的可信度。 */
  readonly contextWindowEstimated?: boolean
}
/** Platform 实时事件。 */
export type ConversationSessionEvent = Awaited<
  ReturnType<VelarosSession['events']>
>[number]['event']
/** Platform 用户输入。 */
export type ConversationInput = Exclude<Parameters<VelarosSession['submit']>[0], string>
/** 控制会话的身份与存储位置。 */
export interface ConversationControlOptions {
  sessionId: string
  dataDir: string
  /** 人员会话已持久固定的真实执行目录；展示切换不改变它，也不是目录沙箱证明。 */
  shellRoot: string
  /** 产品身份再绑定实际 Node 环境后的固定执行事实。 */
  binding: RuntimeSessionBinding
  /** 当前账号与登录代次的实时授权核验。 */
  assertCurrent(): void
}
/** 这一轮交给模型的会话受控页面，与人员工作视图共用。 */
export interface ConversationBrowser {
  /** 禁用或替换后不得复用旧端口。 */
  available?(): boolean
  /** 绑好会话的空间端口，取消信号是这一次调用的；登录墙门控由执行会话自己包。 */
  port(signal: AbortSignal): BrowserSpacePort
  /** 每帧交给模型的当前页面条目，和宿主环境条目放在一起。 */
  environment(): Readonly<Record<string, string>>
  /** 显式打开的外部页面随执行上下文释放，内置页面由产品会话持有。 */
  close?(): Promise<void>
}
export interface ConversationMediaOutcome {
  id: string
  status: 'ready' | 'failed' | 'cancelled'
}

/** 执行会话的模型、权限及取消边界。 */
export interface ConversationWorkspaceOptions extends ConversationControlOptions {
  /** 会话共享的项目事务与交接资源，不随工作人员切换。 */
  resourcesDir: string
  /** 本轮开始时绑定的项目，用于预载项目能力、提供环境事实和归档提交。 */
  projects: readonly string[]
  /** 调用时取得本次启用期，项目必须在本轮开始时绑定且目前仍可访问。 */
  scheduledTaskScope?: { activation(): AbortSignal; currentProjects(): readonly string[] }
  /** 宿主注册到会话工作区 ./scripts 的脚本；绑定项目时按 preload 进入上下文。 */
  readonly scripts?: readonly WorkspaceScript[]
  handoff: Nullable<ConversationHandoff>
  /** 产品层已验证且与本会话固定绑定的人员配置快照。 */
  person?: Person
  /** 本轮可选的已创建人员快照；匿名子任务不继承主任务人员。 */
  participants?: readonly Person[]
  memoryForPerson?(personId: string): Promise<MemoryBinding | undefined>
  projectMemory?: MemoryScopePort
  /** 为主、子执行会话提供显式使用的外部浏览器资源。 */
  externalBrowser?(sessionId: string): ConversationBrowser | undefined
  /** 当前会话的默认能力选择，与人员默认引用合并。 */
  features?: ChatSendRequest['features']
  locale?: ChatSendRequest['locale']
  executionModes?: ChatSendRequest['executionModes']
  /** 原始用户选择交给 Platform 解释，不从供应商驱动推断执行策略。 */
  executionDepth?: ChatSendRequest['reasoningLevel']
  /** 每帧随当地时间交给模型的宿主环境条目。 */
  environment?: () => Readonly<Record<string, string>>
  /** 主执行固定的长期记忆绑定，作用域由 Desktop 解析。 */
  memory?: MemoryBinding
  /** 浏览器会话的浏览器；不给就不挂浏览器能力。 */
  browser?(): ConversationBrowser | undefined
  /** 仅本轮可用的桌面控制端口。 */
  computer?: CuaPort
  /** 网上查资料（velaros:web）的无头页面；不给就不挂。 */
  web?: WebSpacePort
  /** 绑定当前会话身份的 velaros:sessions 通信端口。 */
  sessions?: SessionsSpacePort
  feedback?: AgentFeedbackApi
  /** 把模型用 `velaros:widget` 交来的小部件显示到对话里。 */
  showWidget(widget: WidgetView): void
  /** 把语言模型生成的媒体发布到当前聊天。 */
  generateMedia?(
    generator: MediaGenerationApi,
    prompts: readonly string[],
    signal: AbortSignal
  ): Promise<ConversationMediaOutcome[]>
  /** 能力调用交给模型的图像，展示时复用相同字节，不再次读取原始路径。 */
  showViewedImages?(
    images: readonly Parameters<OperationContext['attach']>[0][],
    signal: AbortSignal
  ): Promise<void>
  /** 把本机已有的图片直接显示到当前聊天，一张一条路径。 */
  showImage?(paths: readonly string[], signal: AbortSignal): Promise<ConversationMediaOutcome[]>
  /** 把 Node 执行进程跑着时吐出的输出画到它所在的脚本卡上。 */
  showCommandOutput(output: NodeExecutionOutput): void
  /** 子任务沿同一产品投影显示实时正文、思考和脚本。 */
  showAgentEvent?: VelarosAgentsOptions['onEvent']
  model: ConversationModel
  routeKey?: string
  onActivity?: (activity: ConversationActivity) => void
  environmentTask?: string
  taskEntry?: TaskEntry
  canAnswer?: boolean
  routingBrief?: () => SessionBriefRunApi | undefined
  onEnvironment?: (event: TaskObservation) => void
  allowToolSetup?: () => boolean
  assistantModel?: false | AuxiliaryModel
  /** 当前发送使用的协议；省略跟随 Runtime 默认。 */
  toolProtocol?: 'tools' | 'text'
  /** 每次提交读取当前策略；省略时使用标准交付。 */
  confirmationMode: 'standard-open' | 'never-ask'
  signal: AbortSignal
}
/** 空闲控制持有笔记、目标、只读追踪与本次存储租约，不冒充执行会话。 */
export interface ConversationControlHandle {
  session: Pick<VelarosSession, 'listNotes' | 'readNote' | 'getGoal' | 'getPlan' | 'controlGoal'> &
    Partial<Pick<VelarosSession, 'taskLedger'>>
  /** 按页读这个会话（或它的一条支线）的模型回合追踪，不唤醒模型；给调试面板用。 */
  trace(query?: ActTraceQuery): Promise<ActTracePage>
  traceBranches(): Promise<ActTracePage['branches']>
  close(): Promise<void>
}
/** 活动执行会话与其资源释放入口。 */
export interface ConversationWorkspaceHandle extends ConversationControlHandle {
  session: VelarosSession
  lastContextCompaction?(): Promise<number | undefined>
  /** 经 Platform 审批流程请用户确认；「完全访问」档由 decide 直接放行。 */
  requestApproval?(
    message: string,
    signal: AbortSignal
  ): Promise<ApprovalDecision & { userConfirmed: boolean }>
}
/** 本轮的模型与权限配置，外加解析出的服务商（用量记录按它计价）。 */
export type ConversationRunConfiguration =
  | (Pick<
      ConversationWorkspaceOptions,
      | 'model'
      | 'routeKey'
      | 'allowToolSetup'
      | 'assistantModel'
      | 'confirmationMode'
      | 'toolProtocol'
    > & {
      provider: string
      allowBrief?: () => boolean
      allowNextSuggestions?: () => boolean
      allowSkillCapture?: () => boolean
      allowAutomaticMemory?: () => boolean
      memoryModel?: (signal: AbortSignal) => Promise<ModelDriver>
    })
  | { provider: string; modelId: string; mediaGenerator: MediaGenerationApi }
/** 一轮运行怎么收场，给等它回答的一方（别的会话交来的活）。 */
export interface ConversationRunOutcome {
  sessionId: string
  /** 这一轮处理的那条用户消息；请求没带消息 id 时是 null。 */
  messageId: Nullable<string>
  /** 做完了、失败了、被停下，还是停下来等人回答。 */
  status: 'completed' | 'failed' | 'cancelled' | 'waiting'
  /** 这一轮模型说出来的话，按回合先后拼起来。 */
  answer: string
  /** 失败、停下或等输入时的说明；做完了是 null。 */
  reason: Nullable<string>
}
/** 单次运行的资源及当前展示快照。 */
export interface ActiveConversationRun {
  brief?: SessionBriefRunApi
  /** Platform 的执行流结束后，宿主收尾阶段仍复用同一张确认卡和回答通道。 */
  finalConfirmation?: {
    request: Extract<ConversationSessionEvent, { type: 'interaction' }>['request']
    resolve(value: unknown): void
  }
  /** 本轮句柄实际使用的私有执行存储身份，选定后不再改变。 */
  contextId?: string
  /** 准入时核验的不可变人员快照，整个运行及其能力装配共用。 */
  person?: Person
  controller: AbortController
  completed: Promise<void>
  handle?: ConversationWorkspaceHandle
  projector?: ActEventProjectorApi
  presentation?: ActPresentation['runs'][string]
  /** 被拒响应后的恢复请求；不把实际重发次数冒充新的业务回合。 */
  retryingModel?: boolean
  modelId?: string
  /** 这一轮解析出的服务商；用量记录带上它，按服务商计价。 */
  provider?: string
  /** 模型驱动的输入、输出与总窗口上限；上下文用量按它换算。 */
  modelLimits?: ConversationModelLimits
  /** 这一轮的界面语言；提问卡上的按钮与提示按它给。 */
  locale?: AppLocale
  /** 收场时记下的结局；运行结束后通知订阅方。 */
  outcome?: ConversationRunOutcome
}

/** Desktop 对运行时的观察合同；执行事实由各自运行时提供。 */
export interface SessionExecutionStatus {
  hasPendingConfirmation: boolean
  hasPendingInput: boolean
  running: boolean
  pendingPrompt: boolean
  cancelRequested: boolean
  cancellable: boolean
  queuedInputs: number
}

interface SessionExecutionSubmission {
  /** 本条输入已获运行时准入；不等模型执行完成。 */
  accepted: Promise<void>
  /** 本条运行已收尾；业务终态通过既有执行流投影。 */
  completed: Promise<void>
}

interface SessionExecutionAuthorization {
  /** 主进程投递票据携带的真实来源，不能由消息正文或渲染进程指定。 */
  readonly peerSessionId?: string
  assertCurrent(): void
}

/** 按会话取执行端口；会话运行时是唯一实现。 */
export interface SessionExecutionResolver {
  resolve(sessionId: string): SessionExecutionPort
}

/** 会话控制面不持有队列、运行状态或恢复状态；这些事实归各自 runtime owner。 */
export interface SessionExecutionPort {
  submit(
    payload: ChatSendRequest,
    authorization?: SessionExecutionAuthorization,
    signal?: AbortSignal
  ): SessionExecutionSubmission
  status(): Promise<SessionExecutionStatus>
  pending(
    kind: ExecutionHasPendingInteractionRequest['kind']
  ): Promise<ExecutionHasPendingInteractionResult>
  input(answer: string): Promise<void>
  guidance(
    message: ExecutionProvideGuidanceRequest['message'],
    authorization?: SessionExecutionAuthorization,
    signal?: AbortSignal
  ): Promise<void>
  /** 交互卡上的回答，按请求身份交回；请求已经不在等了抛「已过期」。 */
  answer(requestId: string, answer: InteractionAnswer): Promise<void>
  cancel(): Promise<{ aborted: boolean; retainedInputIds?: string[] }>
}
