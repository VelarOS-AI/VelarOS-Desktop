import { streamText } from 'ai'
import { type BrowserWindow } from 'electron'

import { AgentModelResolver } from '@velaros/model-runtime'

import { AppError } from '@shared/error'
import type {
  ActiveContextArtifact,
  ActiveContextGovernanceApplyResult,
  ActiveContextGovernanceReport,
  ChatAbortRequest,
  ChatActiveContextRequest,
  ChatApplyActiveContextGovernanceRequest,
  ChatArchiveActiveContextRequest,
  ChatAssessActiveContextGovernanceRequest,
  ChatCompactContextRequest,
  ChatCompactContextResponse,
  ChatContextRetrievalIndexDiagnostics,
  ChatContextRetrievalIndexDiagnosticsRequest,
  ChatLoadOlderMessagesRequest,
  ChatLoadOlderMessagesResponse,
  ChatLoadSessionWorkspacePayloadRequest,
  ChatPersistSessionWorkspacePayloadsRequest,
  ChatSaveSessionStateRequest,
  ChatSendRequest,
  ChatSessionSearchRequest,
  ChatSessionSearchResponse,
  ChatSessionStateDiskEntry,
  ChatSessionWorkspacePayloadSnapshot,
  ChatTranslateThinkingRequest,
  ChatTranslateThinkingResponse,
  ExecutionHasPendingInteractionRequest,
  ExecutionHasPendingInteractionResult,
  ExecutionProvideGuidanceRequest,
  ExecutionProvideInputRequest,
  ExecutionResolveConfirmationRequest,
} from '@shared/types'
import type { ChatStreamSnapshotRequest } from '@shared/types'

import type { ConfigService } from '../config/Service'
import { type ExecutionService } from '../execution/domain/ExecutionService'
import { resolveExecutionChatConfig } from '../model/ExecutionChatConfig'
import type { ActiveContextStore } from '../storage/chat/ActiveContextStore'
import type { ChatPayloadStore } from '../storage/chat/PayloadStore'
import type { ChatStateStore } from '../storage/chat/StateStore'

import type { ChatContextRetrievalService } from './ContextRetrievalService'
import { type ChatExecutionCoordinator } from './ExecutionCoordinator'
import type { SessionSearchService } from './SessionSearchService'
import { chatStreamSnapshotStore } from './StreamSnapshots'

const AiSdkMaxRetries = 0
const ThinkingTranslationMaxChars = 120_000

/**
 * ChatService — 纯业务逻辑层（不依赖 Electron ipcMain）
 *
 * IPC 注册职责已迁移到 src/main/chat/Ipc.ts，
 * 本类只暴露可独立单测的 handle* 方法。
 */
class ChatService {
  private readonly log = Log.tag('ChatService')
  private readonly modelResolver = new AgentModelResolver()

  constructor(
    /** 执行记录和输入/确认/中断状态都由 ExecutionService 统一管理。 */
    private readonly executionService: ExecutionService,
    /** 真正决定 solo/team 并启动执行的协调器。 */
    private readonly executionCoordinator: ChatExecutionCoordinator,
    /** 会话绑定的 workspace payload 持久化存储，用于重启后恢复上下文。 */
    private readonly workspacePayloadStore: ChatPayloadStore,
    /** 会话完整状态磁盘存储，权威消息内容来源。 */
    private readonly sessionStateStore: ChatStateStore,
    /** 不随历史压缩丢失的活跃上下文存储。 */
    private readonly activeContextStore: ActiveContextStore,
    /** Context OS 动态检索服务，提供索引状态和按需 payload 读取。 */
    private readonly contextRetrievalService: ChatContextRetrievalService,
    /** 跨会话搜索（关键词 + 向量重排）。 */
    private readonly sessionSearchService: SessionSearchService,
    /** 读取当前模型与 provider 配置，供轻量独立模型请求复用。 */
    private readonly configService: ConfigService
  ) {}

  // ─── IPC 处理方法（由 ChatIpc 调用） ─────────────────────────────────────

  public async handleSend(win: BrowserWindow, payload: ChatSendRequest): Promise<void> {
    // TODO[主链路-10]: ChatService 不直接碰模型；它把窗口、会话、消息交给协调器，由协调器生成 Agent 执行参数。
    await this.executionCoordinator.run(win, payload)
  }

  public handleCompactContext(
    payload: ChatCompactContextRequest
  ): Promise<ChatCompactContextResponse> {
    return this.executionCoordinator.compactContextView(payload)
  }

  public handleProvideInput(payload: ExecutionProvideInputRequest): void {
    // 用户对“等待输入”卡片的回复按 sessionId 找到当前执行后写回。
    this.executionService.provideInputForSourceSession(payload)
  }

  public handleProvideGuidance(payload: ExecutionProvideGuidanceRequest): void {
    const [message] = this.executionCoordinator.toModelMessages([payload.message])
    if (!message || message.role !== 'user') {
      throw new AppError('VALIDATION', '引导消息为空或不是用户消息。')
    }

    this.executionService.provideGuidanceForSourceSession({
      sessionId: payload.sessionId,
      message,
    })
  }

  public handleResolveConfirmation(payload: ExecutionResolveConfirmationRequest): void {
    // 用户对确认卡片的 approve/reject 会唤醒对应的 awaitConfirmation。
    this.executionService.resolveConfirmationForSourceSession(payload)
  }

  public handleHasPendingInteraction(
    payload: ExecutionHasPendingInteractionRequest
  ): ExecutionHasPendingInteractionResult {
    return {
      available: this.executionService.hasPendingInteractionForSourceSession(
        payload.sessionId,
        payload.kind
      ),
    }
  }

  public handleAbort(winId: Nullable<number>, payload: ChatAbortRequest): void {
    if (!payload?.sessionId) return
    // Abort 是 session 级别的：同一会话只允许一个活跃执行。
    this.executionService.abortSourceSession(payload.sessionId)
    if (isPresent(winId)) {
      this.log.info('stream abort requested', { winId, sessionId: payload.sessionId })
    }
  }

  /** 将已完成的思考过程翻译成当前界面语言，供渲染端替换展示文本。 */
  public async handleTranslateThinking(
    payload: ChatTranslateThinkingRequest
  ): Promise<ChatTranslateThinkingResponse> {
    const sourceText = payload.text.trim()
    if (sourceText.isBlank) {
      throw new AppError('VALIDATION', '没有可翻译的思考过程。')
    }

    const targetLanguage = payload.locale === 'zh-CN' ? '简体中文' : 'English'
    const chatConfig = this.configService.chatConfig
    const systemConfig = this.configService.systemConfig
    const effectiveChatConfig = resolveExecutionChatConfig(chatConfig, systemConfig, {
      provider: payload.provider,
      model: payload.model,
    })
    const runtime = await this.modelResolver.resolve(
      {
        ...effectiveChatConfig,
        thinkingDepth: payload.thinkingDepth ?? systemConfig.thinkingDepth,
      },
      systemConfig
    )
    const translatedText = await this.generateThinkingTranslationText({
      model: runtime.provider(runtime.model, runtime.modelRequestOptions),
      sourceText: sourceText.truncate(ThinkingTranslationMaxChars),
      targetLanguage,
    })
    const normalizedText = translatedText.trim()
    if (normalizedText.isBlank) {
      throw new AppError('INTERNAL', '模型没有返回翻译结果。')
    }

    return {
      text: normalizedText,
    }
  }

  private async generateThinkingTranslationText(args: {
    model: Parameters<typeof streamText>[0]['model']
    sourceText: string
    targetLanguage: string
  }): Promise<string> {
    const stream = streamText({
      model: args.model,
      system: [
        'You translate model reasoning text for display in a desktop chat UI.',
        `Translate the input into ${args.targetLanguage}.`,
        'Return only the translated text. Do not summarize, explain, redact, add markdown fences, or change code/path/API literals.',
        'Preserve line breaks and list structure as much as possible.',
      ].join('\n'),
      messages: [
        {
          role: 'user',
          content: args.sourceText,
        },
      ],
      maxRetries: AiSdkMaxRetries,
      onError: () => undefined,
    })

    let text = ''
    for await (const chunk of stream.textStream) {
      text += chunk
    }

    return text
  }

  public handleGetStreamSnapshots(
    payload?: ChatStreamSnapshotRequest
  ): ReturnType<typeof chatStreamSnapshotStore.getSnapshots> {
    // renderer 重连或恢复时通过 cursor 拉取尚未消费的 stream 快照。
    return chatStreamSnapshotStore.getSnapshots(payload?.cursors)
  }

  public async handlePersistSessionWorkspacePayloads(
    payload: ChatPersistSessionWorkspacePayloadsRequest
  ): Promise<void> {
    const sessions = isArray(payload?.sessions) ? payload.sessions : []
    // 多个会话 payload 独立保存，某个会话失败会让整体请求失败，便于 UI 感知。
    await Promise.all(
      sessions.map((session) =>
        this.workspacePayloadStore.saveSessionPayloads(session, {
          preserveContentAddressedToolResults: true,
        })
      )
    )
  }

  /**
   * 同步持久化：在 beforeunload sendSync 通道中调用，确保关窗前数据真正落盘。
   * 使用 writeFileSync，阻塞直到所有会话文件写入完成。
   */
  public handlePersistSessionWorkspacePayloadsSync(
    payload: ChatPersistSessionWorkspacePayloadsRequest
  ): void {
    const sessions = isArray(payload?.sessions) ? payload.sessions : []
    for (const session of sessions) {
      try {
        this.workspacePayloadStore.saveSessionPayloadsSync(session, {
          preserveContentAddressedToolResults: true,
        })
      } catch (error) {
        this.log.error('workspace payload sync write failed', {
          error,
          sessionId: session.sessionId,
        })
      }
    }
  }

  /**
   * 等待所有飞行中的 workspace payload 写入完成。
   * shutdown 流程调用，防止关闭时文件写入丢失。
   *
   * 注意：正常关颗路径通过 beforeunload sendSync 已确保落盘，
   * 此方法仅为异常退出场景提供额外保障。
   */
  public async flushPendingWrites(): Promise<void> {
    // 等待两轮 event loop，让已中的异步 IPC 写入有机会完成。
    await new Promise<void>((resolve) => setImmediate(resolve))
    await new Promise<void>((resolve) => setImmediate(resolve))
  }

  // ─── Session State（完整磁盘存储） ─────────────────────────────────────────

  public async handleSaveSessionState(payload: ChatSaveSessionStateRequest): Promise<void> {
    const input = payload.snapshot ?? payload.data
    if (!input) {
      return
    }
    await this.sessionStateStore.saveSession(payload.sessionId, input)
  }

  public handleSaveSessionStateSync(payload: ChatSaveSessionStateRequest): void {
    try {
      const input = payload.snapshot ?? payload.data
      if (!input) {
        return
      }
      this.sessionStateStore.saveSessionSync(payload.sessionId, input)
    } catch (error) {
      this.log.error('session state sync write failed', { error, sessionId: payload.sessionId })
    }
  }

  public async handleLoadAllSessionStates(): Promise<ChatSessionStateDiskEntry[]> {
    return this.sessionStateStore.loadAllSessions()
  }

  public async handleLoadOlderMessages(
    payload: ChatLoadOlderMessagesRequest
  ): Promise<ChatLoadOlderMessagesResponse> {
    return this.sessionStateStore.loadOlderMessages(
      payload.sessionId,
      payload.beforeIndex,
      payload.count,
      payload.branchId
    )
  }

  public async handleLoadSessionWorkspacePayloads(
    payload: ChatLoadSessionWorkspacePayloadRequest
  ): Promise<ChatSessionWorkspacePayloadSnapshot> {
    // 空 sessionId 交给 Store 返回空结果，避免 Service 层复制兜底结构。
    return this.workspacePayloadStore.loadSessionPayloads(payload?.sessionId ?? '')
  }

  public async handleGetContextRetrievalIndexDiagnostics(
    payload: ChatContextRetrievalIndexDiagnosticsRequest
  ): Promise<Nullable<ChatContextRetrievalIndexDiagnostics>> {
    return this.contextRetrievalService.getRetrievalIndexDiagnostics(payload.sessionId)
  }

  public async handleListActiveContext(
    payload: ChatActiveContextRequest
  ): Promise<ActiveContextArtifact[]> {
    return this.activeContextStore.listActive(payload.sessionId, { status: 'active' })
  }

  public async handleAssessActiveContextGovernance(
    payload: ChatAssessActiveContextGovernanceRequest
  ): Promise<ActiveContextGovernanceReport> {
    return this.activeContextStore.assessGovernance(payload.sessionId, payload.options ?? {})
  }

  public async handleApplyActiveContextGovernance(
    payload: ChatApplyActiveContextGovernanceRequest
  ): Promise<ActiveContextGovernanceApplyResult> {
    return this.activeContextStore.applyGovernanceDecision(
      payload.sessionId,
      payload,
      payload.options ?? {}
    )
  }

  public async handleArchiveActiveContext(
    payload: ChatArchiveActiveContextRequest
  ): Promise<ActiveContextArtifact[]> {
    return this.activeContextStore.archive(payload.sessionId, payload.filter)
  }

  public async handleSearchSessions(
    payload: ChatSessionSearchRequest
  ): Promise<ChatSessionSearchResponse> {
    return this.sessionSearchService.searchSessions(payload)
  }
}
export { ChatService }
