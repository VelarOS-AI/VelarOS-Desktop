// 域：聊天执行协调器（renderer 的一次「发送」→ agent 执行 → 流事件回到 renderer 的**唯一通路**）。
//
// **为什么是唯一通路**：这里曾经有两条——本进程 Solo 执行与经共享 Kernel 的远端 session 调用，
// 靠 `hasCapability` 分叉。P3b 进程合一后远端路整条退役（回旋镖拓扑：本进程发出去、绕 daemon
// 与 socket 再回到本进程执行）。**不要再加第二条执行路**：双路意味着每个功能都要在两条路上
// 都正确，而漂移只在真机长跑暴露（历史事故清单见 kernel-contract §15.3）。
//
// ## 关键不变量（改这些会破什么）
//  - **流事件按协议投递、不许旁路**（`chatStreamProtocol`）：渲染层的落盘与回放都以协议帧为
//    准；旁路发事件 = 后台会话跑完的答案永不落盘（历史事故：并发会话丢答案）。
//  - **一次发送一次 run**：互斥由 ExecutionService 持有，本层不自行排队（两处排队 = 顺序打架）。
//  - **中止/失败也要走完终态帧**：否则 renderer 停在「执行中」，且历史留下未收敛片段。
import type { WorkspaceRootService } from '@main/host/workspaces/WorkspaceBindingService'
import { embeddingChatProviderContext } from '@mods/memory/main/EmbeddingChatProviderContext'
import type { ChatMessageHelper } from '@velaros-ai/agent'
import { chatStreamProtocol, ExecutionEventBus } from '@velaros-ai/agent'
import { type SoloExecutionService } from '@velaros-ai/agent'
import { renderTurnContextBlock, TurnContextMidRunNoteLead } from '@velaros-ai/agent'
import type {
  AgentEvent,
  ChatSendContextView,
  SerializedMessage,
  StreamStatePayload,
} from '@velaros-ai/agent/protocol'
import { reasoningLevelToThinkingDepth } from '@velaros-ai/agent/protocol'
import { ChatRuntimeEvents } from '@velaros-ai/agent/protocol'
import type { BrowserPagePreviewStreamEvent } from '@velaros-ai/browser/core'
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
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'
import type { MemoryEvidenceBridge } from '@velaros-ai/memory/adapter-kernel'
import type { ModelMessage } from 'ai'
import type { BrowserWindow } from 'electron'

import type { ChatSendRequest } from '@velaros/ipc'
import { type ChatBrowserPreviewStreamRequest, resolveBrowserRuntimeSessionId } from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import type { ConfigService } from '../config/Service'
import type { VelarHookRuntime } from '../hooks/VelarHookRuntime'
import type { ExecutionChatConfigResolver } from '../model/ExecutionChatConfig'
import type { ToolBrowserRuntimeApi } from '../tools/ToolBrowserTypes'
import type { ToolContext } from '../tools/ToolTypes'

import type { ChatTurnContextFanIn } from './turncontext/FanIn'
import {
  summarizeHookAgentEvent,
  summarizeHookDebugPayload,
  summarizeHookStatePayload,
} from './hookExecutionEventSummaries'
import { type PureChatExecutionService } from './PureChatExecutionService'
import { resolveChatRunPlan } from './RunPlan'
import { ChatStreamBridge } from './StreamBridge'

/**
 * 画中画取帧端口：只取浏览器运行时上与观察窗相关的两个方法。
 *
 * 收窄到两个方法而不是收整个 `ToolBrowserRuntimeApi`，是为了让协调器与浏览器领域的耦合面
 * 停在「取帧」这一件事上——协调器不是浏览器的第二个控制台。
 */
type BrowserPreviewFrameSource = Pick<
  ToolBrowserRuntimeApi,
  'startPreviewFrameStream' | 'stopPreviewFrameStream'
>

interface ChatExecutionCoordinatorRunOptions {
  internalFollowUps?: readonly ModelMessage[]
  /**
   * 隐式停泊：新 Agent runtime 会传入中止信号与“确实进入等待”的观察回调；
   * 两个字段和整个参数都保持可选，因此仍兼容 0.6.7 的零参调用。
   */
  awaitPendingBackgroundJobs?: (input?: {
    signal?: AbortSignal
    onWaiting?: () => void
  }) => Promise<boolean>
  readBackgroundJobOutput?: ToolContext['readBackgroundJobOutput']
  waitBackgroundJobs?: ToolContext['waitBackgroundJobs']
  cancelBackgroundJob?: ToolContext['cancelBackgroundJob']
}

/**
 * 聊天执行协调：run 链路。
 *
 * ## run 链路
 * ```
 * ChatService.handleSend
 *   → ChatExecutionCoordinator.run(window, request)
 *       → resolveChatRunPlan
 *       → buildRequestModelMessages
 *       → ChatStreamBridge + ExecutionEventBus → SoloExecutionService.run
 * ```
 *
 * 执行路只有这一条（kernel-contract §15.3「双执行路径合一，Solo 即唯一」）：
 * 曾经的 `hasCapability('velaros.agent')` 分叉走 Kernel 进程再回旋到本进程，
 * P3b 起随 HostBridge 一并退役。
 *
 * 压缩链路已随上下文治理 v2 下线：治理跑在 main 进程的**轮边界**（`ContextGovernanceSessionRegistry`），
 * 不再有"壳请求压一次、服务重写整份历史视图"的往返。协调器只管跑，不管治理。
 */
class ChatExecutionCoordinator {
  private readonly log = Log.tag('ChatExecutionCoordinator')

  constructor(
    private readonly soloExecutionService: SoloExecutionService,
    private readonly pureChatExecutionService: PureChatExecutionService,
    private readonly messageHelper: ChatMessageHelper,
    private readonly configService: ConfigService,
    private readonly resolveExecutionChatConfig: ExecutionChatConfigResolver,
    private readonly workspaceRootService?: Pick<
      WorkspaceRootService,
      'runWithRootOverride' | 'getBrowserSiteContext'
    >,
    private readonly velarHookRuntime?: VelarHookRuntime,
    /** 环境回合上下文 fan-in；缺省时不做 mid-run 投递（如测试或纯聊天组合）。 */
    private readonly turnContextFanIn?: ChatTurnContextFanIn,
    private readonly memoryEvidenceBridge?: Pick<
      MemoryEvidenceBridge,
      | 'captureComputerUseObservation'
      | 'captureWorkspaceToolObservation'
      | 'captureExecutionObservation'
    >,
    /** 画中画观察窗的取帧端口；缺省时观察窗拿到 UNAVAILABLE 终态而不是崩。 */
    private readonly browserPreviewSource?: BrowserPreviewFrameSource
  ) {}

  public async run(
    window: BrowserWindow,
    request: ChatSendRequest,
    options: ChatExecutionCoordinatorRunOptions = {}
  ): Promise<void> {
    const recoveryAbort = new AbortController()
    const streamBridge = new ChatStreamBridge({
      window,
      sourceSessionId: request.sessionId,
      onRecoveryFailure: (error) => recoveryAbort.abort(error),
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
          summarizeHookAgentEvent(agentEvent)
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
          summarizeHookStatePayload(executionState)
        )
        streamBridge.handleExecutionState(executionState)
      },
      debug: (debugPayload) => {
        this.recordExecutionHookEvent(
          'execution.debug',
          request,
          summarizeHookDebugPayload(debugPayload)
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
                abortSignal: recoveryAbort.signal,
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
            rootInputId:
              [...request.messages].reverse().find((message) => message.role === 'user')
                ?.messageId ?? null,
            windowId: window.id,
            promptFeatures: resolved.promptFeatures,
            executionIsolationEnabled: resolved.workspaceSandboxEnabled,
            executionModes: resolved.executionModes,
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
          },
          events,
        }

        await embeddingChatProviderContext.runWithAnswerProvider(
          effectiveChatConfig.provider,
          async () => {
            await this.soloExecutionService.run({
              ...executionParams,
              abortSignal: recoveryAbort.signal,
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
          'project-files',
          'project-changes',
          'project-execution',
          'development-code',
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
        'project-files' | 'project-changes' | 'project-execution' | 'development-code',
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

  /**
   * 画中画观察窗取帧：转发到浏览器运行时的 CDP screencast，返回**停止闭包**。
   *
   * ## 为什么返回闭包而不是让调用方自己 stop
   * 停止必须落在与启动**同一个**浏览器运行时会话 id 上。调用方（ChatIpc）只按 webContents
   * 记账，手里没有这个 id；让它自己重算等于把寻址规则复制第二份，而两份寻址一旦漂移，stop
   * 就会打空——CDP screencast 继续推帧、`previewStreams` 条目永不释放，下次开窗还会被
   * 「已经在实时同步」拒掉。闭包把「停哪个」焊死在启动那一刻。
   *
   * ## 端口缺席不崩
   * `startPreviewFrameStream` / `stopPreviewFrameStream` 在端口上是**可选**成员（宿主可以不
   * 具备取帧能力）。缺席时给 UNAVAILABLE 终态而不是让 undefined 调用崩出 TypeError——观察窗
   * 按 code 判「重试无意义」，直接显示终态文案，不再无限转圈。
   *
   * ## 「永不就绪」由事实判定，不由计时器猜
   * 取帧只对**外部 CDP 页面**成立（引擎第一步就是 `getExternalPageSession`）。内嵌 webview
   * 模式下的页面根本不是外部会话，取帧端口对它永远返回 NOT_FOUND；观察窗如果只能靠「等够久」
   * 反推这件事，就会把「agent 还没导航」（一次模型回合远超任何合理预算）也一起判死，还给出
   * 与事实相反的结论。所以这里先读浏览器自动化模式：不是 external 就是**配置层面的不可能**，
   * 给终态码 + 唯一可行的解法；是 external 时 NOT_FOUND 就是纯粹的等待，可以一直等下去。
   */
  public async startBrowserPreviewStream(
    request: ChatBrowserPreviewStreamRequest,
    onEvent: (event: BrowserPagePreviewStreamEvent) => void
  ): Promise<() => Promise<void>> {
    // 先 bind 再判空：方法从可选成员上取下来会丢 this（运行时真身要用自己的 screenshot engine），
    // 且 bind 后的局部常量在下面的停止闭包里仍然是收窄过的，不必再补 `!`。
    const source = this.browserPreviewSource
    const startStream = source?.startPreviewFrameStream?.bind(source)
    const stopStream = source?.stopPreviewFrameStream?.bind(source)
    const frameSource = this.describeBrowserPreviewFrameSource()
    if (!frameSource.available || !startStream || !stopStream)
      throw new AppError('UNAVAILABLE', frameSource.message)

    const browserSessionId = resolveBrowserRuntimeSessionId(request)
    const browserContext = this.workspaceRootService?.getBrowserSiteContext(browserSessionId)
    // 站点未绑定 = 页面还没打开。这是**可重试**的等待态（观察窗常常先于 agent 进站点开出来），
    // 所以给 NOT_FOUND 而不是 UNAVAILABLE，让观察窗继续等而不是当场判死。
    if (!browserContext)
      throw new AppError('NOT_FOUND', '该浏览器会话尚未绑定站点，页面还没打开。', undefined, {
        browserSessionId,
      })

    await startStream(
      browserSessionId,
      browserContext,
      { maxWidth: request.maxWidth, quality: request.quality },
      onEvent
    )
    return () => stopStream(browserSessionId)
  }

  /**
   * 画中画取帧的**可行性判据单源**：既是开流的门，也是 headless 能提前拿到的结论。
   *
   * 为什么要单独交出来：`show_browser_preview` 只回「窗口开出来了」，而观察窗最常见的结局是
   * 「窗口在、永远不出帧」——那句终态文案只渲染在预览窗内部，而预览窗按设计不可被 hook 截图。
   * 不把这个判据交出来，headless 就只能靠人眼看那扇窗，画中画链路等于不可验证。
   *
   * 两条不可行原因是**配置层面的不可能**（不是"再等等"）：宿主没装取帧端口 / 浏览器自动化不是
   * external 模式。真正可重试的等待态（站点还没打开）不在这里判——那是 per-session 的事实。
   */
  public describeBrowserPreviewFrameSource(): {
    available: boolean
    reason: 'ok' | 'no-frame-port' | 'not-external-mode'
    message: string
  } {
    const source = this.browserPreviewSource
    if (!source?.startPreviewFrameStream || !source.stopPreviewFrameStream)
      return {
        available: false,
        reason: 'no-frame-port',
        message: '当前宿主未装配浏览器取帧端口，画中画观察窗不可用。',
      }
    if (this.configService.browserConfig.automationMode !== 'external')
      return {
        available: false,
        reason: 'not-external-mode',
        message:
          '观察窗只能同步「外部浏览器」模式驱动的页面；当前是内嵌浏览器模式（设置 → 系统 → 浏览器自动化）。',
      }
    return { available: true, reason: 'ok', message: '取帧可用（外部浏览器模式）。' }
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

      fanIn.commit(sessionId, snapshot.observedThrough, snapshot.deltas)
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
