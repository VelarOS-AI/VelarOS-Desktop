import type {
  EngineExecutionBinding,
  EngineExecutionCoordinator,
} from '@agent-engines/main/chat/EngineExecutionCoordinator'
import type { ChatKernelSessionBridge, KernelRuntimeStatus } from '@velaros-ai/agent'
import type {
  ExecutionHasPendingInteractionRequest,
  ExecutionHasPendingInteractionResult,
  ExecutionProvideGuidanceRequest,
  ExecutionProvideInputRequest,
  ExecutionResolveConfirmationRequest,
  SerializedMessage,
} from '@velaros-ai/agent/protocol'
import { AppError } from '@velaros-ai/core/error'
import type { ModelMessage } from 'ai'
import type { BrowserWindow } from 'electron'

import type { ChatSendRequest } from '@velaros/ipc'

interface SessionExecutionSubmission {
  /** 本条输入已获运行时准入；不等模型执行完成。 */
  accepted: Promise<void>
  /** 本条运行已收尾；业务终态通过既有执行流投影。 */
  completed: Promise<void>
}

interface SessionExecutionAuthorization {
  assertCurrent(): void
}

/** 会话控制面不持有队列、运行状态或恢复状态；这些事实归各自 runtime owner。 */
export interface SessionExecutionPort {
  readonly kind: 'agent' | 'engine'
  readonly capabilities: { readonly guidance: boolean; readonly contextGovernance: boolean }
  submit(
    window: BrowserWindow,
    payload: ChatSendRequest,
    onAccepted?: () => void
  ): SessionExecutionSubmission
  status(): Promise<KernelRuntimeStatus>
  pending(
    kind: ExecutionHasPendingInteractionRequest['kind'],
    window?: BrowserWindow
  ): Promise<ExecutionHasPendingInteractionResult>
  input(answer: ExecutionProvideInputRequest['answer']): Promise<void>
  guidance(
    message: ExecutionProvideGuidanceRequest['message'],
    authorization?: SessionExecutionAuthorization
  ): Promise<void>
  approve(input: Omit<ExecutionResolveConfirmationRequest, 'sessionId'>): Promise<void>
  cancel(): Promise<{ aborted: boolean; retainedInputIds?: string[] }>
}

interface SessionExecutionResolverOptions {
  bindings: {
    resolveExecutionBinding(sessionId: string): Promise<Nullable<EngineExecutionBinding>>
  }
  agent: Pick<
    ChatKernelSessionBridge<BrowserWindow>,
    | 'submit'
    | 'runtimeStatus'
    | 'pendingInteraction'
    | 'answer'
    | 'provideGuidance'
    | 'approve'
    | 'cancel'
  >
  engine: Pick<
    EngineExecutionCoordinator,
    | 'run'
    | 'runtimeStatus'
    | 'pendingInteraction'
    | 'ensureReattached'
    | 'provideInput'
    | 'resolveConfirmation'
    | 'cancel'
  >
  toModelMessages(messages: SerializedMessage[]): ModelMessage[]
  beforeAgentSubmit(payload: ChatSendRequest): void
  prepareEnginePrompt(payload: ChatSendRequest, binding: EngineExecutionBinding): Promise<string>
}

/** folders.json 的 execution binding 是唯一派发依据；payload.space 不改变执行 owner。 */
export class SessionExecutionResolver {
  public constructor(private readonly options: SessionExecutionResolverOptions) {}

  public async resolve(sessionId: string): Promise<SessionExecutionPort> {
    const binding = await this.options.bindings.resolveExecutionBinding(sessionId)
    return binding
      ? new EngineSessionExecutionPort(sessionId, binding, this.options)
      : new AgentSessionExecutionPort(sessionId, this.options)
  }
}

class AgentSessionExecutionPort implements SessionExecutionPort {
  public readonly kind = 'agent'
  public readonly capabilities = { guidance: true, contextGovernance: true }

  public constructor(
    private readonly sessionId: string,
    private readonly options: SessionExecutionResolverOptions
  ) {}

  public submit(
    window: BrowserWindow,
    payload: ChatSendRequest,
    onAccepted?: () => void
  ): SessionExecutionSubmission {
    this.options.beforeAgentSubmit(payload)
    return this.options.agent.submit(window, payload, onAccepted)
  }

  public status(): Promise<KernelRuntimeStatus> {
    return this.options.agent.runtimeStatus(this.sessionId)
  }

  public async pending(
    kind: ExecutionHasPendingInteractionRequest['kind']
  ): Promise<ExecutionHasPendingInteractionResult> {
    const interaction = this.options.agent.pendingInteraction(this.sessionId, kind)
    return interaction ? { available: true, interaction } : { available: false }
  }

  public input(answer: ExecutionProvideInputRequest['answer']): Promise<void> {
    return this.options.agent.answer({ sessionId: this.sessionId, answer })
  }

  public async guidance(
    input: ExecutionProvideGuidanceRequest['message'],
    authorization?: SessionExecutionAuthorization
  ): Promise<void> {
    const [message] = this.options.toModelMessages([input])
    if (!message || message.role !== 'user') {
      throw new AppError('VALIDATION', 'Guidance requires a nonempty user message.')
    }
    await this.options.agent.provideGuidance(
      { sessionId: this.sessionId, message: input },
      message,
      authorization
    )
  }

  public approve(input: Omit<ExecutionResolveConfirmationRequest, 'sessionId'>): Promise<void> {
    return this.options.agent.approve({ ...input, sessionId: this.sessionId })
  }

  public cancel(): Promise<{ aborted: boolean; retainedInputIds?: string[] }> {
    return this.options.agent.cancel(this.sessionId)
  }
}

class EngineSessionExecutionPort implements SessionExecutionPort {
  public readonly kind = 'engine'
  public readonly capabilities = { guidance: false, contextGovernance: false }

  public constructor(
    private readonly sessionId: string,
    private readonly binding: EngineExecutionBinding,
    private readonly options: SessionExecutionResolverOptions
  ) {}

  public submit(
    window: BrowserWindow,
    payload: ChatSendRequest,
    onAccepted?: () => void
  ): SessionExecutionSubmission {
    let submitted = false
    let accept!: () => void
    let reject!: (error: unknown) => void
    const accepted = new Promise<void>((onAccept, onReject) => {
      accept = onAccept
      reject = onReject
    })
    const completed = this.options.engine.run(window, {
      sessionId: this.sessionId,
      binding: this.binding,
      // 回调在 engine 注册 active run 以后才执行，准备和启动清理期间也可取消。
      prompt: () => this.options.prepareEnginePrompt(payload, this.binding),
      // 引擎参数独立：provider/model/reasoning 等 Agent 参数不映射到原生引擎。
      overrides: payload.engineOverrides ?? {},
      locale: payload.locale ?? 'zh-CN',
      rootInputId:
        [...payload.messages].reverse().find((message) => message.role === 'user')?.messageId ??
        null,
      onSubmitted: () => {
        onAccepted?.()
        submitted = true
        accept()
      },
    })
    void completed.then(() => {
      if (!submitted) reject(new AppError('INVARIANT', 'Engine execution ended without admission.'))
    }, reject)
    return { accepted, completed }
  }

  public status(): Promise<KernelRuntimeStatus> {
    return this.options.engine.runtimeStatus(this.sessionId)
  }

  public async pending(
    kind: ExecutionHasPendingInteractionRequest['kind'],
    window?: BrowserWindow
  ): Promise<ExecutionHasPendingInteractionResult> {
    if (window) await this.options.engine.ensureReattached(window, this.sessionId, this.binding)
    return this.options.engine.pendingInteraction(this.sessionId, kind)
  }

  public input(answer: ExecutionProvideInputRequest['answer']): Promise<void> {
    return this.options.engine.provideInput({ sessionId: this.sessionId, answer })
  }

  public async guidance(): Promise<void> {
    throw new AppError('UNAVAILABLE', 'External engine sessions do not support live guidance.')
  }

  public approve(input: Omit<ExecutionResolveConfirmationRequest, 'sessionId'>): Promise<void> {
    return this.options.engine.resolveConfirmation({ ...input, sessionId: this.sessionId })
  }

  public async cancel(): Promise<{ aborted: boolean }> {
    return { aborted: await this.options.engine.cancel(this.sessionId) }
  }
}
