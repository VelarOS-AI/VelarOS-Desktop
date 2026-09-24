import type { BrowserWindow } from 'electron'
import { AppError } from '@velaros-ai/core/error'
import type {
  ExecutionHasPendingInteractionRequest,
  ExecutionHasPendingInteractionResult,
  ExecutionProvideInputRequest,
  ExecutionResolveConfirmationRequest,
} from '@velaros-ai/agent/protocol'
import type { ChatSendRequest } from '@velaros/ipc'
import type { SessionExecutionPort, SessionExecutionSubmission, SessionExecutionStatus } from '../../../main/platform/domain/types/ConversationTypes'
import type {
  EngineExecutionBinding,
  EngineExecutionCoordinator,
} from './EngineExecutionCoordinator'

/** 外部引擎端口借用应用所有者的准入与运行能力。 */
export interface EngineSessionExecutionOptions {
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
  assertAvailable(): void
  preparePrompt(
    payload: ChatSendRequest,
    binding: EngineExecutionBinding,
    signal: AbortSignal
  ): Promise<string>
}

/** 将原生引擎会话接入产品控制接口；队列和恢复仍归引擎运行时。 */
export class EngineSessionExecution implements SessionExecutionPort {
  public readonly kind = 'engine'
  public readonly capabilities = { guidance: false, contextGovernance: false }

  public constructor(
    private readonly sessionId: string,
    private readonly binding: EngineExecutionBinding,
    private readonly options: EngineSessionExecutionOptions
  ) {}

  public submit(
    window: BrowserWindow,
    payload: ChatSendRequest,
    onAccepted?: () => void
  ): SessionExecutionSubmission {
    this.options.assertAvailable()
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
      prompt: (signal) => this.options.preparePrompt(payload, this.binding, signal),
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

  public status(): Promise<SessionExecutionStatus> {
    return this.options.engine.runtimeStatus(this.sessionId)
  }

  public async pending(
    kind: ExecutionHasPendingInteractionRequest['kind'],
    window?: BrowserWindow
  ): Promise<ExecutionHasPendingInteractionResult> {
    if (window) this.options.assertAvailable()
    if (window) await this.options.engine.ensureReattached(window, this.sessionId, this.binding)
    return this.options.engine.pendingInteraction(this.sessionId, kind)
  }

  public input(answer: ExecutionProvideInputRequest['answer']): Promise<void> {
    this.options.assertAvailable()
    return this.options.engine.provideInput({ sessionId: this.sessionId, answer })
  }

  public async guidance(): Promise<void> {
    throw new AppError('UNAVAILABLE', 'External engine sessions do not support live guidance.')
  }

  public approve(input: Omit<ExecutionResolveConfirmationRequest, 'sessionId'>): Promise<void> {
    this.options.assertAvailable()
    return this.options.engine.resolveConfirmation({ ...input, sessionId: this.sessionId })
  }

  public async cancel(): Promise<{ aborted: boolean }> {
    return { aborted: await this.options.engine.cancel(this.sessionId) }
  }
}
