import { randomUUID } from 'node:crypto'

import type { ChatMessageHelper } from '@velaros-ai/agent-runtime'
import { ExecutionEventBus } from '@velaros-ai/agent-runtime'
import { type SoloExecutionService } from '@velaros-ai/agent-runtime'
import type {
  BrowserPagePreviewFrame,
  BrowserPagePreviewStreamEvent,
} from '@velaros-ai/browser-core'
import {
  isArray,
  isEmpty,
  isFiniteNumber,
  isNonBlankString,
  isNumber,
  isObject,
  isPresent,
  isString,
  Log,
  toNullable,
  trimmedStringOrEmpty,
  truncate,
} from '@velaros-ai/core'
import { chatStreamProtocol } from '@velaros-ai/core/chat-stream'
import { reasoningLevelToThinkingDepth } from '@velaros-ai/core/constants/typedFieldAsserts'
import { AppError } from '@velaros-ai/core/error'
import type {
  AgentEvent,
  ChatCompactContextRequest,
  ChatCompactContextResponse,
  ChatSendContextView,
  SerializedMessage,
  StreamExecutionGraphPayload,
  StreamStatePayload,
} from '@velaros-ai/core/types'
import { ChatRuntimeEvents } from '@velaros-ai/core/types'
import {
  renderTurnContextBlock,
  TurnContextMidRunNoteLead,
} from '@velaros-ai/core/utils/TurnContextFormat'
import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'
import type { MemoryEvidenceBridge } from '@velaros-ai/memory-adapter-kernel'
import type { AgentModelResolver } from '@velaros-ai/model-runtime'
import type { ModelMessage } from 'ai'
import type { BrowserWindow } from 'electron'

import type { ChatSendRequest } from '@velaros/ipc'
import type {
  ChatWorkspaceCrewBrowserPreviewRequest,
  ChatWorkspaceCrewDebugScope,
} from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import type { AgentPermissionPolicy } from '../agent/AgentPermissionPolicy'
import type { ConfigService } from '../config/Service'
import type { VelarHookRuntime } from '../hooks/VelarHookRuntime'
import { AgentExecutionEventType, type DesktopKernelRuntime } from '../kernel/Runtime'
import { embeddingChatProviderContext } from '../memory/EmbeddingChatProviderContext'
import type { ExecutionChatConfigResolver } from '../model/ExecutionChatConfig'
import type { ToolContext } from '../tools/ToolTypes'
import type { WorkspaceRootService } from '../workspace/domain/Roots'

import type { ChatTurnContextFanIn } from './turncontext/FanIn'
import {
  ContextViewCompactionService,
  type ContextViewSemanticSummarizeFn,
} from './ContextViewCompactionService'
import type { ChatCompactionLedgerSink } from './ledger'
import { type PureChatExecutionService } from './PureChatExecutionService'
import { resolveChatRunPlan } from './RunPlan'
import { ChatStreamBridge } from './StreamBridge'

interface ChatExecutionCoordinatorRunOptions {
  internalFollowUps?: readonly ModelMessage[]
  /** 隐式等待：收尾前若仍有后台子 agent 在跑则阻塞等待（返回 true），不让对话结束。 */
  awaitPendingBackgroundJobs?: () => Promise<boolean>
  readBackgroundJobOutput?: ToolContext['readBackgroundJobOutput']
  waitBackgroundJobs?: ToolContext['waitBackgroundJobs']
  cancelBackgroundJob?: ToolContext['cancelBackgroundJob']
}

/** Kernel 侧 Agent 能力 id（与 Agent 轴 pack 的 provides 令牌同值）。 */
const KernelAgentCapabilityId = 'velaros.agent'

/**
 * 聊天执行协调：run 链路 + context view 压缩。
 *
 * ## run 链路
 * ```
 * ChatService.handleSend
 *   → ChatExecutionCoordinator.run(window, request)
 *       → resolveChatRunPlan
 *       → buildRequestModelMessages
 *       → ChatStreamBridge + ExecutionEventBus → Kernel session.call(agent.execute)
 * ```
 *
 * ## compact 链路
 * ```
 * ChatService.handleCompactContext → compactContextView → ContextViewCompactionService.compact
 * ```
 */
class ChatExecutionCoordinator {
  private readonly log = Log.tag('ChatExecutionCoordinator')
  private readonly contextViewCompaction: ContextViewCompactionService
  /** In-flight Kernel `session.call` aborts keyed by source session id. */
  private readonly kernelCallAborts = new Map<string, AbortController>()

  constructor(
    private readonly soloExecutionService: SoloExecutionService,
    private readonly pureChatExecutionService: PureChatExecutionService,
    private readonly messageHelper: ChatMessageHelper,
    private readonly permissionPolicy: AgentPermissionPolicy,
    private readonly configService: ConfigService,
    modelResolver: AgentModelResolver,
    private readonly resolveExecutionChatConfig: ExecutionChatConfigResolver,
    contextSemanticSummarizer?: ContextViewSemanticSummarizeFn,
    private readonly workspaceRootService?: Pick<WorkspaceRootService, 'runWithRootOverride'>,
    private readonly velarHookRuntime?: VelarHookRuntime,
    /** 环境回合上下文 fan-in；缺省时不做 mid-run 投递（如测试或纯聊天组合）。 */
    private readonly turnContextFanIn?: ChatTurnContextFanIn,
    private readonly memoryEvidenceBridge?: Pick<
      MemoryEvidenceBridge,
      | 'captureComputerUseObservation'
      | 'captureWorkspaceToolObservation'
      | 'captureExecutionObservation'
    >,
    /** 阶段 B 影子镜像压缩产物入账本端口；缺省时不写账本（旧 contextView 路径不变）。 */
    compactionLedgerSink?: ChatCompactionLedgerSink,
    /**
     * Kernel 运行时；注入后聊天走 `session.call(agent.execute)`。
     *
     * 只有 `hasCapability('velaros.agent')` 为真才切过去；Kernel 不可达或未装 agent
     * 模块时自动回落本进程 SoloExecutionService，聊天不因此不可用。
     */
    private readonly kernelRuntime?: Pick<
      DesktopKernelRuntime,
      'callCapability' | 'subscribeEvent' | 'hasCapability'
    >,
  ) {
    this.contextViewCompaction = new ContextViewCompactionService(
      messageHelper,
      configService,
      modelResolver,
      contextSemanticSummarizer,
      compactionLedgerSink
    )
  }

  public async run(
    window: BrowserWindow,
    request: ChatSendRequest,
    options: ChatExecutionCoordinatorRunOptions = {}
  ): Promise<void> {
    const streamBridge = new ChatStreamBridge({
      window,
      sourceSessionId: request.sessionId,
    })
    const observedToolCalls = new Map<
      string,
      { toolName: string; args: Record<string, unknown>; categoryId: string }
    >()
    let hasStreamFailureEvent = false
    const events = new ExecutionEventBus({
      agent: (agentEvent) => {
        this.captureObservedToolEvidence(request, agentEvent, observedToolCalls)
        this.recordExecutionHookEvent(
          'execution.agent',
          request,
          this.summarizeAgentEvent(agentEvent)
        )
        if (chatStreamProtocol.isFailureAgentEvent(agentEvent)) {
          hasStreamFailureEvent = true
        }

        streamBridge.handleEvent(agentEvent)
      },
      state: (executionState) => {
        this.captureExecutionStateEvidence(request, executionState)
        this.recordExecutionHookEvent(
          'execution.state',
          request,
          this.summarizeStatePayload(executionState)
        )
        streamBridge.handleExecutionState(executionState)
      },
      debug: (debugPayload) => {
        this.recordExecutionHookEvent(
          'execution.debug',
          request,
          this.summarizeDebugPayload(debugPayload)
        )
        streamBridge.handleExecutionDebug(debugPayload)
      },
    })

    try {
      await this.runWithRequestWorkspaceRoot(request, async () => {
        const runPlan = resolveChatRunPlan(
          {
            request,
            chatConfig: this.configService.chatConfig,
            systemConfig: this.configService.systemConfig,
          },
          this.resolveExecutionChatConfig
        )
        const {
          chatConfig: effectiveChatConfig,
          surfaceProfile,
          requestOptions: resolved,
          runProfilePolicy,
        } = runPlan

        const canUsePureChat =
          resolved.pureChatMode &&
          surfaceProfile.id === 'chat' &&
          !isPresent(request.developerContext)
        const modelMessages = this.buildRequestModelMessages(request, options.internalFollowUps)

        if (resolved.pureChatMode && !canUsePureChat) {
          this.log.warn('忽略非 chat surface 的纯净聊天模式请求，回退 Agent 路径', {
            sessionId: request.sessionId,
            agentSurfaceId: surfaceProfile.id,
            developerContext: request.developerContext,
          })
        }

        if (canUsePureChat) {
          await embeddingChatProviderContext.runWithAnswerProvider(
            effectiveChatConfig.provider,
            async () => {
              await this.pureChatExecutionService.run({
                sourceSessionId: request.sessionId,
                messages: modelMessages,
                config: {
                  provider: effectiveChatConfig.provider,
                  model: effectiveChatConfig.model,
                  apiKey: effectiveChatConfig.apiKey,
                  baseURL: effectiveChatConfig.baseURL,
                  locale: request.locale,
                  sessionId: request.sessionId,
                  windowId: window.id,
                },
                events,
              })
            }
          )
          return
        }

        const executionParams = {
          sourceSessionId: request.sessionId,
          sourceScopeMetadata: {
            resourceId: request.workspaceRoot,
            capabilityScope: resolved.space,
            surface: resolved.space,
          },
          messages: modelMessages,
          config: {
            modelSelection: {
              provider: effectiveChatConfig.provider,
              model: effectiveChatConfig.model,
              apiKey: effectiveChatConfig.apiKey,
              baseURL: effectiveChatConfig.baseURL,
              reasoningLevel: resolved.reasoningLevel,
              thinkingDepth: resolved.reasoningLevel
                ? reasoningLevelToThinkingDepth(resolved.reasoningLevel)
                : runProfilePolicy.defaults.thinkingDepth,
            },
            locale: request.locale,
            sessionId: request.sessionId,
            windowId: window.id,
            promptFeatures: resolved.promptFeatures,
            executionIsolationEnabled: resolved.workspaceSandboxEnabled,
            goalMode: resolved.goalMode,
            scope: resolved.space,
            reasoningLevel: resolved.reasoningLevel,
            thinkingDepth: resolved.reasoningLevel
              ? reasoningLevelToThinkingDepth(resolved.reasoningLevel)
              : runProfilePolicy.defaults.thinkingDepth,
            sessionLineage: request.sessionLineage,
            selectedSkillIds: request.selectedSkillIds,
            skillArguments: request.selectedSkillIds?.length
              ? [...request.messages]
                  .reverse()
                  .find((message) => message.role === 'user')
                  ?.textBlocks.join('\n')
                  .trim()
              : undefined,
            toolSurfaceProfile: runProfilePolicy.defaults.toolSurfaceProfile,
            runProfile: resolved.runProfile,
            permissionConfirmationMode:
              this.configService.systemConfig.advancedRuntime.permissionConfirmationMode,
            unattended: false,
            agentSurfaceId: surfaceProfile.id,
            surfaceProfile,
            developerContext: toNullable(request.developerContext),
            grantedPermissions: this.permissionPolicy.resolveGrantedPermissions(),
          },
          events,
        }

        await embeddingChatProviderContext.runWithAnswerProvider(
          effectiveChatConfig.provider,
          async () => {
            // Kernel 的 agent 能力真绑上了才走 session.call；没绑（Kernel 不可达 / 未装
            // agent 模块）就回本进程直连路径——聊天绝不因 Kernel 缺席而不可用。
            if (this.kernelRuntime?.hasCapability(KernelAgentCapabilityId) === true) {
              await this.runAgentViaKernelSession(request.sessionId, executionParams, events)
              return
            }
            await this.soloExecutionService.run({
              ...executionParams,
              config: {
                ...executionParams.config,
                consumeTurnContextNote: this.buildConsumeTurnContextNote(
                  request.sessionId,
                  resolved.space
                ),
                awaitPendingBackgroundJobs: options.awaitPendingBackgroundJobs,
                readBackgroundJobOutput: options.readBackgroundJobOutput,
                waitBackgroundJobs: options.waitBackgroundJobs,
                cancelBackgroundJob: options.cancelBackgroundJob,
              } as never,
            })
          }
        )
      })
    } catch (error) {
      const appError = AppError.from(error)
      this.log.error('聊天执行失败', appError)

      if (!hasStreamFailureEvent) {
        events.emitRuntime(
          ChatRuntimeEvents.error(appError.message, appError.code, appError.context)
        )
      }
    }
  }

  public getWorkspaceCrewPresenceSnapshot(sessionId: string): Nullable<Record<string, unknown>> {
    void sessionId
    return null
  }

  /**
   * Abort an in-flight Kernel `session.call` for the source session.
   * Complements `ExecutionService.abortSourceSession` so cancel frames reach HostBridge.
   */
  public abortKernelCapabilityCall(sessionId: string, reason = '用户停止了运行。'): boolean {
    const controller = this.kernelCallAborts.get(sessionId)
    if (controller === undefined) return false
    if (!controller.signal.aborted) controller.abort(reason)
    return true
  }

  private async runAgentViaKernelSession(
    sessionId: string,
    executionParams: {
      sourceSessionId: string
      sourceScopeMetadata?: Record<string, unknown>
      messages: ModelMessage[]
      config: Record<string, unknown>
    },
    events: ExecutionEventBus,
  ): Promise<void> {
    const kernel = this.kernelRuntime
    if (kernel === undefined) {
      throw new AppError('INVARIANT', 'Kernel runtime is required for session.call agent path')
    }
    const executionId = `desktop-exec-${Date.now().toString(36)}-${randomUUID()}`
    const abortController = new AbortController()
    this.kernelCallAborts.get(sessionId)?.abort('运行被新的请求取代。')
    this.kernelCallAborts.set(sessionId, abortController)
    const subscription = await kernel.subscribeEvent(
      AgentExecutionEventType,
      (event: { payload?: unknown }) => {
        const payload = asRecord(event.payload)
        if (payload == null) return
        if (payload.executionId !== executionId) return
        if (payload.sourceSessionId !== sessionId) return
        const channel = payload.channel
        const channelPayload = payload.payload
        if (channel === 'agent' && isPresent(channelPayload)) {
          events.emitAgent(channelPayload as AgentEvent)
          return
        }
        if (channel === 'state' && isPresent(channelPayload)) {
          events.emitState(channelPayload as StreamStatePayload)
          return
        }
        if (channel === 'debug' && isPresent(channelPayload)) {
          events.emitDebug(channelPayload as StreamExecutionGraphPayload)
        }
      },
    )
    try {
      const {
        consumeTurnContextNote: _note,
        awaitPendingBackgroundJobs: _awaitJobs,
        readBackgroundJobOutput: _readJobs,
        waitBackgroundJobs: _waitJobs,
        cancelBackgroundJob: _cancelJobs,
        ...serializableConfig
      } = executionParams.config
      await kernel.callCapability({
        capabilityId: KernelAgentCapabilityId,
        operation: 'execute',
        input: {
          protocolVersion: 1,
          execution: {
            id: executionId,
            source: {
              productId: 'velaros.desktop',
              sessionId: executionParams.sourceSessionId,
            },
            scopeMetadata: executionParams.sourceScopeMetadata,
          },
          messages: executionParams.messages,
          config: serializableConfig,
        },
        signal: abortController.signal,
      })
    } finally {
      if (this.kernelCallAborts.get(sessionId) === abortController) {
        this.kernelCallAborts.delete(sessionId)
      }
      await Promise.resolve(subscription.dispose()).catch(() => undefined)
    }
  }

  private runWithRequestWorkspaceRoot<T>(request: ChatSendRequest, action: () => T): T {
    const workspaceRoot = request.workspaceRoot?.trim()
    if (!workspaceRoot || !this.workspaceRootService) return action()

    return this.workspaceRootService.runWithRootOverride(request.sessionId, workspaceRoot, action)
  }

  private recordExecutionHookEvent(
    kind: Parameters<VelarHookRuntime['recordEvent']>[0]['kind'],
    request: ChatSendRequest,
    payload: Record<string, unknown>
  ): void {
    if (!this.velarHookRuntime) return

    try {
      this.velarHookRuntime.recordEvent({
        kind,
        source: 'velar',
        sessionId: request.sessionId,
        payload,
      })
    } catch (error) {
      this.log.warn('Velar hook execution event recording failed', AppError.from(error))
    }
  }

  private summarizeAgentEvent(event: AgentEvent): Record<string, unknown> {
    const record = asRecord(event)!
    const summary: Record<string, unknown> = {
      type: record.type,
    }
    for (const key of ['toolCallId', 'toolName', 'categoryId', 'id', 'code', 'kind']) {
      if (isPresent(record[key])) summary[key] = record[key]
    }
    // runtime 事件的判别信息（done/error/phase/awaiting-*）在 payload.kind 里，提到顶层，
    // 让 SSE 订阅方能识别「跑完 / 出错 / 换阶段 / 等用户」等节点，而不只看到笼统的 type=runtime。
    if (record.type === 'runtime' && isPresent(record.payload) && isObject(record.payload)) {
      const payload = record.payload as Record<string, unknown>
      if (isPresent(payload.kind)) summary.runtimeKind = payload.kind
      if (isPresent(payload.phase)) summary.phase = payload.phase
      if (isString(payload.message)) summary.message = truncate(payload.message, 200)
    }
    if (isString(record.text)) {
      summary.textLength = record.text.length
    }
    if (isString(record.message)) {
      summary.message = truncate(record.message, 200)
    }
    return summary
  }

  private captureObservedToolEvidence(
    request: ChatSendRequest,
    event: AgentEvent,
    calls: Map<string, { toolName: string; args: Record<string, unknown>; categoryId: string }>
  ): void {
    if (!this.memoryEvidenceBridge) return
    if (event.type === 'tool-start') {
      if (
        event.categoryId &&
        [
          'computer-control',
          'workspace-inspect',
          'workspace-edit',
          'workspace-execute',
          'code-intelligence',
        ].includes(event.categoryId)
      ) {
        calls.set(event.toolCallId, {
          toolName: event.toolName,
          args: event.args,
          categoryId: event.categoryId,
        })
      }
      return
    }
    if (event.type !== 'tool-done') return

    const call = calls.get(event.toolCallId)
    calls.delete(event.toolCallId)
    if (!call || event.error) return
    const base = {
      sessionId: request.sessionId,
      toolCallId: event.toolCallId,
      toolName: call.toolName,
      args: call.args,
      workspaceRoot: request.workspaceRoot,
      occurredAt: Date.now(),
      taskTitle: this.currentTaskTitle(request),
      contextId: request.space,
    }
    if (call.categoryId === 'computer-control') {
      this.memoryEvidenceBridge.captureComputerUseObservation(base)
      return
    }
    this.memoryEvidenceBridge.captureWorkspaceToolObservation({
      ...base,
      categoryId: call.categoryId as
        'workspace-inspect' | 'workspace-edit' | 'workspace-execute' | 'code-intelligence',
      taskTitle: base.taskTitle,
    })
  }

  private captureExecutionStateEvidence(
    request: ChatSendRequest,
    payload: StreamStatePayload
  ): void {
    if (!this.memoryEvidenceBridge) return
    if (
      ![
        'phase',
        'turn-start',
        'turn-end',
        'done',
        'aborted',
        'error',
        'awaiting-confirmation',
        'awaiting-input',
      ].includes(payload.kind)
    )
      return
    const record = asRecord(payload)!
    const detail =
      trimmedStringOrEmpty(record.teamPhase) ||
      (isFiniteNumber(record.turn) ? String(record.turn) : '')
    const kind = detail ? `${payload.kind}:${detail}` : payload.kind
    const message = [...request.messages].reverse().find((item) => item.role === 'user')
    const executionId = trimmedStringOrEmpty(record.executionId)
    this.memoryEvidenceBridge.captureExecutionObservation({
      sessionId: request.sessionId,
      sourceEventId: `${message?.messageId || `${request.sessionId}:run`}:${executionId || 'execution'}`,
      kind,
      taskTitle: this.currentTaskTitle(request),
      workspaceRoot: request.workspaceRoot,
      executionId,
      occurredAt: Date.now(),
      contextId: request.space,
    })
  }

  private currentTaskTitle(request: ChatSendRequest): string {
    const message = [...request.messages].reverse().find((item) => item.role === 'user')
    const text =
      message?.textBlocks.filter(isNonBlankString).join(' ').replace(/\s+/g, ' ').trim() ?? ''
    return text.length <= 80 ? text : `${text.slice(0, 79).trimEnd()}…`
  }

  private summarizeStatePayload(payload: StreamStatePayload): Record<string, unknown> {
    const record = asRecord(payload)!
    return this.pickHookPayload(record, ['kind', 'phase', 'status', 'executionId', 'message'])
  }

  private summarizeDebugPayload(payload: StreamExecutionGraphPayload): Record<string, unknown> {
    const record = asRecord(payload)!
    return this.pickHookPayload(record, [
      'kind',
      'executionId',
      'currentTaskId',
      'activeTaskId',
      'taskCount',
      'nodeCount',
    ])
  }

  private pickHookPayload(
    record: Record<string, unknown>,
    keys: readonly string[]
  ): Record<string, unknown> {
    const summary: Record<string, unknown> = {}
    for (const key of keys) {
      if (isPresent(record[key])) {
        summary[key] = isString(record[key]) ? truncate(record[key], 200) : record[key]
      }
    }
    return summary
  }

  public getWorkspaceCrewDebugSnapshot(
    sessionId: string,
    selectedScope: ChatWorkspaceCrewDebugScope
  ): Nullable<Record<string, unknown>> {
    void sessionId
    void selectedScope
    return null
  }

  public captureWorkspaceCrewBrowserPreview(
    request: ChatWorkspaceCrewBrowserPreviewRequest
  ): Promise<BrowserPagePreviewFrame> {
    void request
    throw new AppError('UNAVAILABLE', 'Desktop 不再提供 Workspace Crew 浏览器预览。')
  }

  public startWorkspaceCrewBrowserPreviewStream(
    request: ChatWorkspaceCrewBrowserPreviewRequest,
    onEvent: (event: BrowserPagePreviewStreamEvent) => void
  ): Promise<() => Promise<void>> {
    void request
    void onEvent
    throw new AppError('UNAVAILABLE', 'Desktop 不再提供 Workspace Crew 浏览器预览流。')
  }

  public cancelWorkspaceCrewInstance(
    sessionId: string,
    instanceId: string,
    reason?: string
  ): Array<Record<string, unknown>> {
    void sessionId
    void instanceId
    void reason
    return []
  }

  public retryWorkspaceCrewEnvelope(
    sessionId: string,
    envelopeId: string,
    reason?: string
  ): Promise<Record<string, unknown>> {
    void sessionId
    void envelopeId
    void reason
    throw new AppError('UNAVAILABLE', 'Desktop 不再提供 Workspace Crew 重试。')
  }

  public reconcileWorkspaceCrewSession(
    sessionId: string,
    reason?: string
  ): Array<Record<string, unknown>> {
    void sessionId
    void reason
    return []
  }

  public clearWorkspaceCrewSession(
    sessionId: string,
    reason?: string
  ): Array<Record<string, unknown>> {
    void sessionId
    void reason
    return []
  }

  public compactContextView(
    request: ChatCompactContextRequest
  ): Promise<ChatCompactContextResponse> {
    return this.contextViewCompaction.compact(request)
  }

  public toModelMessages(messages: SerializedMessage[]): ModelMessage[] {
    return this.messageHelper.toModelMessages(messages)
  }

  /**
   * 环境回合上下文 mid-run 投递闭包：每个模型 turn 开头由 SoloLoop 调用。
   * peek → 渲染 note → 提交 cursor；与 pre-send chips 共享 cursor，事件恰好一次。
   */
  private buildConsumeTurnContextNote(
    sessionId: string,
    space: WorkspaceSpaceKind
  ): (() => Nullable<string>) | undefined {
    const fanIn = this.turnContextFanIn
    if (!fanIn) return undefined

    return () => {
      const snapshot = fanIn.peek(sessionId, space, { includeModelOnly: true })
      if (isEmpty(snapshot.deltas) && isEmpty(snapshot.overflowNotes)) return null

      // mid-run 只投 delta，不重发 anchors（anchors 重发是 pre-send 冻结的职责）。
      const block = renderTurnContextBlock({
        anchors: [],
        overflowNotes: snapshot.overflowNotes,
        deltas: snapshot.deltas,
      })
      if (!block) return null

      fanIn.commit(sessionId, snapshot.observedThrough)
      return `${TurnContextMidRunNoteLead}\n${block}`
    }
  }

  private buildRequestModelMessages(
    request: ChatSendRequest,
    internalFollowUps: readonly ModelMessage[] = []
  ): ModelMessage[] {
    // pre-send 冻结已在 renderer 完成（环境块随消息进 textBlocks），这里不再做任何附加。
    const requestMessages = request.messages
    const contextView = request.modelContextView
    if (!this.isUsableContextView(contextView, requestMessages))
      return appendInternalFollowUps(
        this.messageHelper.toModelMessages(requestMessages),
        internalFollowUps
      )

    const contextViewMessages = this.normalizeContextViewMessages(contextView.messages)
    if (!contextViewMessages) {
      this.log.warn('忽略无效 context view：model messages 结构不合法', {
        sessionId: request.sessionId,
        viewId: contextView.viewId,
      })
      return appendInternalFollowUps(
        this.messageHelper.toModelMessages(requestMessages),
        internalFollowUps
      )
    }

    const appendedMessages = this.messageHelper.toModelMessages(
      requestMessages.slice(contextView.coveredMessageCount)
    )
    return appendInternalFollowUps([...contextViewMessages, ...appendedMessages], internalFollowUps)
  }

  private isUsableContextView(
    contextView: LooseOptional<ChatSendContextView>,
    messages: SerializedMessage[]
  ): contextView is ChatSendContextView {
    const hasValidShape =
      !!contextView &&
      isArray(contextView.messages) &&
      !isEmpty(contextView.messages) &&
      Number.isInteger(contextView.coveredMessageCount) &&
      contextView.coveredMessageCount >= 0 &&
      contextView.coveredMessageCount <= messages.length
    if (!hasValidShape) return false

    if (contextView.coveredMessageCount === 0)
      return (
        !isPresent(contextView.sourceLastMessageId) &&
        !isPresent(contextView.sourceLastMessageTimestamp)
      )

    const boundaryMessage = messages[contextView.coveredMessageCount - 1]
    return (
      isString(contextView.sourceLastMessageId) &&
      isNumber(contextView.sourceLastMessageTimestamp) &&
      boundaryMessage?.messageId === contextView.sourceLastMessageId &&
      boundaryMessage?.timestamp === contextView.sourceLastMessageTimestamp
    )
  }

  private normalizeContextViewMessages(messages: unknown[]): Nullable<ModelMessage[]> {
    const normalized = messages.filter((message): message is ModelMessage =>
      this.isContextViewModelMessage(message)
    )
    return normalized.length === messages.length ? normalized : null
  }

  private isContextViewModelMessage(message: unknown): message is ModelMessage {
    if (!isObject(message)) return false
    const record = message as Record<string, unknown>
    const role = record.role
    if (role !== 'system' && role !== 'user' && role !== 'assistant' && role !== 'tool')
      return false

    return this.isModelMessageContent(record.content)
  }

  private isModelMessageContent(content: unknown): boolean {
    if (isString(content)) return true
    if (!isArray(content) || isEmpty(content)) return false

    return content.every(
      (part) => isObject(part) && isString((part as Record<string, unknown>).type)
    )
  }
}

function appendInternalFollowUps(
  messages: ModelMessage[],
  internalFollowUps: readonly ModelMessage[]
): ModelMessage[] {
  if (isEmpty(internalFollowUps)) return messages

  return [...messages, ...internalFollowUps]
}

export { ChatExecutionCoordinator }
export type { ChatExecutionCoordinatorRunOptions }
export type { ContextViewSemanticSummarizeFn } from './ContextViewCompactionService'
