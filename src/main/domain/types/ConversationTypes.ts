import type { ChatSendRequest, SystemAdvancedRuntimeConfig } from '@velaros/ipc'
import type {
  AppLocale,
  ExecutionHasPendingInteractionRequest,
  ExecutionHasPendingInteractionResult,
  ExecutionProvideGuidanceRequest,
  ExecutionProvideInputRequest,
  InteractionAnswer,
} from '@velaros/ipc/protocol'
import type { BrowserWindow } from 'electron'

import type {
  ActTracePage,
  ActTraceQuery,
  NodeExecutionOutput,
  VelarosAgentsOptions,
  VelarosSession,
} from '@velaros-ai/velaros'
import type { WidgetView } from '@velaros-ai/velaros/act/agents'
import type { BrowserSpacePort } from '@velaros-ai/velaros/browser'
import type { MemoryScopeApi, MemoryScopePort } from '@velaros-ai/velaros/memory'
import type { ModelDriver } from '@velaros-ai/velaros/model'
import type { ActEventProjectorApi, ActPresentation } from '@velaros-ai/velaros/renderer'
import type { SessionsSpacePort } from '@velaros-ai/velaros/sessions'
import type { SkillSelection } from '@velaros-ai/velaros/skills/contracts'
import type { WebSpacePort } from '@velaros-ai/velaros/web'

import type { MemoryCaptureSource } from '../rules/MemoryCaptureRules'

import type { AgentFeedbackApi } from './FeedbackTypes'

/** 当前提交的回复语言、执行模式与实际接入的长期记忆能力。 */
export type ConversationHostInstructionOptions = Pick<
  ChatSendRequest,
  'locale' | 'executionModes'
> & {
  memoryEnabled?: boolean
}
/** 一轮运行可按需读取的长期记忆作用域。 */
export interface ConversationMemory {
  scope: MemoryScopeApi
  capture?(source: MemoryCaptureSource): Promise<void>
}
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
  workspace?: string
}
/**
 * 这一轮交给模型的浏览器用哪个：浏览器工作区用界面上的内置浏览器（`embedded`），
 * 别的工作区用外部浏览器（`external`，优先接用户开着的 Chrome）。
 */
export type ConversationBrowserMode = 'embedded' | 'external'
/** 这一轮交给模型的浏览器；每个会话都有，模式按工作区定。 */
export interface ConversationBrowser {
  mode: ConversationBrowserMode
  /** 绑好会话的空间端口，取消信号是这一次调用的；登录墙门控由执行会话自己包。 */
  port(signal: AbortSignal): BrowserSpacePort
  /** 每帧交给模型的当前页面条目，和宿主环境条目放在一起。 */
  environment(): Readonly<Record<string, string>>
}
/** 执行会话的模型、权限及取消边界。 */
export interface ConversationWorkspaceOptions extends ConversationControlOptions {
  /** 注册的工作区身份；省略时由已有绑定推导内置默认工作区。 */
  space?: ChatSendRequest['space']
  /** 没有项目根时 shell 的执行根：系统会话的系统工作区。 */
  shellRoot?: string
  /** 内部依赖环境快照；产品选择使用 features。 */
  skills?: readonly SkillSelection[]
  features?: ChatSendRequest['features']
  instructions?: string
  agentInstructions?: string
  /** 原始用户选择交给 Platform 解释，不从供应商驱动推断执行策略。 */
  executionDepth?: ChatSendRequest['reasoningLevel']
  /** 每帧随当地时间交给模型的宿主环境条目。 */
  environment?: () => Readonly<Record<string, string>>
  /** 这一轮的长期记忆作用域；不给就不接记忆。 */
  memory?: MemoryScopePort
  /** 浏览器会话的浏览器；不给就不挂浏览器能力。 */
  browser?: ConversationBrowser
  /** 网上查资料（velaros:web）的无头页面；不给就不挂。 */
  web?: WebSpacePort
  /** 同一个对话里的会话互相交活、传话（velaros:sessions），已绑好这个会话；不给就不挂。 */
  sessions?: SessionsSpacePort
  feedback?: AgentFeedbackApi
  /** 把模型用 `velaros:widget` 交来的小部件显示到对话里。 */
  showWidget(widget: WidgetView): void
  /** 把 Node 执行进程跑着时吐出的输出画到它所在的脚本卡上。 */
  showCommandOutput(output: NodeExecutionOutput): void
  /** 子任务沿同一产品投影显示实时正文、思考和脚本。 */
  showAgentEvent?: VelarosAgentsOptions['onEvent']
  model: ConversationModel
  /** 当前发送使用的协议；省略跟随 Runtime 默认。 */
  toolProtocol?: 'tools' | 'text'
  /** 每次提交读取当前策略；省略时使用标准交付。 */
  completionPolicy?: SystemAdvancedRuntimeConfig['completionPolicy']
  confirmationMode: 'standard-open' | 'never-ask'
  signal: AbortSignal
}
/** 会话与其资源释放入口。 */
export interface ConversationWorkspaceHandle {
  session: VelarosSession
  /** 按页读这个会话（或它的一条支线）的模型回合追踪，不唤醒模型；给调试面板用。 */
  trace(query?: ActTraceQuery): Promise<ActTracePage>
  close(): Promise<void>
}
/** 本轮的模型与权限配置，外加解析出的服务商（用量记录按它计价）。 */
export type ConversationRunConfiguration = Pick<
  ConversationWorkspaceOptions,
  'model' | 'confirmationMode' | 'toolProtocol' | 'completionPolicy'
> & { provider: string }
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
  captureMemory?: ConversationMemory['capture']
  controller: AbortController
  completed: Promise<void>
  handle?: ConversationWorkspaceHandle
  projector?: ActEventProjectorApi
  presentation?: ActPresentation['runs'][string]
  /** 被拒响应后的恢复请求；不把实际重发次数冒充新的业务回合。 */
  requestRecovery?: { attempt: number; message: string }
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
  backgroundJobs: number
}

interface SessionExecutionSubmission {
  /** 本条输入已获运行时准入；不等模型执行完成。 */
  accepted: Promise<void>
  /** 本条运行已收尾；业务终态通过既有执行流投影。 */
  completed: Promise<void>
}

interface SessionExecutionAuthorization {
  assertCurrent(): void
}

/** 按会话取执行端口；会话运行时是唯一实现。 */
export interface SessionExecutionResolver {
  resolve(sessionId: string): SessionExecutionPort
}

/** 会话控制面不持有队列、运行状态或恢复状态；这些事实归各自 runtime owner。 */
export interface SessionExecutionPort {
  submit(
    window: BrowserWindow,
    payload: ChatSendRequest,
    onAccepted?: () => void
  ): SessionExecutionSubmission
  status(): Promise<SessionExecutionStatus>
  pending(
    kind: ExecutionHasPendingInteractionRequest['kind'],
    window?: BrowserWindow
  ): Promise<ExecutionHasPendingInteractionResult>
  input(answer: ExecutionProvideInputRequest['answer']): Promise<void>
  guidance(
    message: ExecutionProvideGuidanceRequest['message'],
    authorization?: SessionExecutionAuthorization
  ): Promise<void>
  /** 交互卡上的回答，按请求身份交回；请求已经不在等了抛「已过期」。 */
  answer(requestId: string, answer: InteractionAnswer): Promise<void>
  cancel(): Promise<{ aborted: boolean; retainedInputIds?: string[] }>
}
