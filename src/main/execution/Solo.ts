import type { ModelMessage } from 'ai'

import type {
  BrowserPagePreviewFrame,
  BrowserPagePreviewStreamEvent,
  ChatWorkspaceCrewBrowserPreviewRequest,
  ChatWorkspaceCrewDebugScope,
  ExecutionRecord,
} from '@velaros/core/types'

import type { AgentRunner, AgentRunnerConfig } from '../agent/AgentRunner'

import type { ExecutionService } from './domain/ExecutionService'
import type { ExecutionEventBus } from './Events'

/**
 * {@link SoloExecutionService.run} 入参。
 */
interface RunSoloExecutionParams {
  /** renderer 会话 id；串联 stream、ExecutionRecord、workspace 上下文。 */
  sourceSessionId: string
  /** 同一 renderer session 内的 workspace context。 */
  sourceWorkspaceContextId?: LooseOptional<string>
  /** 已由 {@link ChatExecutionCoordinator} 转换的历史。 */
  messages: ModelMessage[]
  /** 模型、权限、skills、surface、abortController（由 ManagedRunner 注入）等。 */
  config: AgentRunnerConfig
  /** 调用方的取消信号；托管执行启动后会桥接到内部 abortController。 */
  abortSignal?: AbortSignal
  /** 事件出口；Coordinator 绑到 {@link ChatStreamBridge}。 */
  events: ExecutionEventBus
}

/**
 * 统一主 Agent 执行入口的薄包装。
 *
 * ## 在链路中的位置
 * ```
 * ChatExecutionCoordinator.run
 *   → SoloExecutionService.run
 *   → ExecutionService.runManagedExecution（互斥、记录、abort、tool API）
 *   → AgentRunner.streamSoloWorker（@velaros/agent-runtime loop）
 * ```
 *
 * 复杂任务通过主 Agent 的 `dispatch_agent` 工具按需派发子 Agent。
 */
class SoloExecutionService {
  constructor(
    /** 执行生命周期托管：create record、session 互斥、complete/fail/abort。 */
    private readonly executionService: ExecutionService,
    /** 主进程 AgentRunner；实际 multi-turn 在 agent-runtime SoloStreamLoop。 */
    private readonly agentRunner: AgentRunner
  ) {}

  /**
   * 启动一轮主 Agent 聊天执行并返回最终 {@link ExecutionRecord}。
   *
   * run 回调内补齐 AgentConfig.sessionId / abortController / execution API，
   * 再委托 `streamSoloWorker`；`consumeGuidance` 消费用户中途注入的 guidance 消息。
   */
  public async run(params: RunSoloExecutionParams): Promise<ExecutionRecord> {
    return this.executionService.runManagedExecution({
      sourceSessionId: params.sourceSessionId,
      sourceWorkspaceContextId: params.sourceWorkspaceContextId,
      messages: params.messages,
      events: params.events,
      collaborationActor: {
        kind: 'main-agent',
        operation: 'main agent run',
        summary: 'running agent turn',
      },
      run: async ({ execution, abortController, executionApi, events, consumeGuidance }) => {
        const unbindAbortSignal = bindAbortSignal(params.abortSignal, abortController)
        try {
          const soloWorkerConfig: AgentRunnerConfig = {
            ...params.config,
            sessionId: execution.sourceSessionId,
            abortController,
            execution: executionApi,
          }

          await this.agentRunner.streamSoloWorker(params.messages, soloWorkerConfig, events, {
            consumeGuidance,
          })
        } finally {
          unbindAbortSignal()
        }
      },
    })
  }

  public getWorkspaceCrewPresenceSnapshot(
    sessionId: string
  ): Nullable<Record<string, unknown>> {
    return this.agentRunner.getWorkspaceCrewPresenceSnapshot(sessionId) as Nullable<Record<
      string,
      unknown
    >>
  }

  public getWorkspaceCrewDebugSnapshot(
    sessionId: string,
    selectedScope: ChatWorkspaceCrewDebugScope
  ): Nullable<Record<string, unknown>> {
    return this.agentRunner.getWorkspaceCrewDebugSnapshot(sessionId, selectedScope) as Nullable<
      Record<string, unknown>
    >
  }

  public captureWorkspaceCrewBrowserPreview(
    request: ChatWorkspaceCrewBrowserPreviewRequest
  ): Promise<BrowserPagePreviewFrame> {
    return this.agentRunner.captureWorkspaceCrewBrowserPreview(
      request.sessionId,
      request.instanceId,
      { maxWidth: request.maxWidth, quality: request.quality }
    )
  }

  public startWorkspaceCrewBrowserPreviewStream(
    request: ChatWorkspaceCrewBrowserPreviewRequest,
    onEvent: (event: BrowserPagePreviewStreamEvent) => void
  ): Promise<() => Promise<void>> {
    return this.agentRunner.startWorkspaceCrewBrowserPreviewStream(
      request.sessionId,
      request.instanceId,
      { maxWidth: request.maxWidth, quality: request.quality },
      onEvent
    )
  }

  public cancelWorkspaceCrewInstance(
    sessionId: string,
    instanceId: string,
    reason?: string
  ): Array<Record<string, unknown>> {
    return this.agentRunner.cancelWorkspaceCrewInstance(sessionId, instanceId, reason) as unknown as Array<
      Record<string, unknown>
    >
  }

  public async retryWorkspaceCrewEnvelope(
    sessionId: string,
    envelopeId: string,
    reason?: string
  ): Promise<Record<string, unknown>> {
    return this.agentRunner.retryWorkspaceCrewEnvelope(
      sessionId,
      envelopeId,
      reason
    ) as unknown as Record<string, unknown>
  }

  public reconcileWorkspaceCrewSession(
    sessionId: string,
    reason?: string
  ): Array<Record<string, unknown>> {
    return this.agentRunner.reconcileWorkspaceCrewSession(sessionId, reason) as unknown as Array<
      Record<string, unknown>
    >
  }

  public clearWorkspaceCrewSession(
    sessionId: string,
    reason?: string
  ): Array<Record<string, unknown>> {
    return this.agentRunner.clearWorkspaceCrewSession(sessionId, reason) as unknown as Array<
      Record<string, unknown>
    >
  }
}

function bindAbortSignal(
  source: LooseOptional<AbortSignal>,
  target: AbortController
): () => void {
  if (!source) return () => {}
  const abort = (): void => {
    if (!target.signal.aborted) target.abort(source.reason)
  }
  if (source.aborted) {
    abort()
    return () => {}
  }
  source.addEventListener('abort', abort, { once: true })
  return () => source.removeEventListener('abort', abort)
}

export { SoloExecutionService }
export type { RunSoloExecutionParams }
