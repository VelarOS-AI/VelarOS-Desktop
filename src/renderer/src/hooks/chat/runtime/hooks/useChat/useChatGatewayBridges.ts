/**
 * 外部网关桥接（从 useChat Provider 拆出）：
 *  - hook send_task：velar-hooks 发来的任务事件 → 定位/新建成员会话并发起执行；
 *  - hook provide_guidance：把引导消息落进目标会话页。
 *
 * 状态读写全部走 chatStore；仅流式生命周期函数由 Provider 注入（与流式编排共生）。
 */
import { useEffect } from 'react'
import type {
  AppLocale,
  ChatHookArmHandoffEvent,
  ChatHookFocusSessionEvent,
  ChatHookProvideGuidanceEvent,
  ChatHookResolveConfirmationEvent,
  ChatHookResolveHandoffEvent,
  ContextDeltaReceipt,
  SerializedMessage,
} from '@velaros-ai/agent/protocol'
import {
  AppError,
  isBlank,
  isPresent,
  Log,
  optionalWhen,
  toNullable,
  toOptional,
} from '@velaros-ai/core'

import type { ChatHookSendTaskEvent } from '@velaros/ipc'

import { inferWorkspaceSpaceFromBindings } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import {
  getWorkspaceSpaceBinding,
  resolveWorkspaceSpaceKind,
} from '@components/business/workspace/workspaceSpaceDescriptors'
import {
  bumpChatConversationVersion,
  getChatState,
  setChatState,
  updateChatSession,
  useChatStore,
} from '@hooks/chat/runtime/models/chatStore'
import type {
  ChatFolder,
  ChatFolderExecutionBinding,
  ChatMessage,
  ChatSession,
  ChatState,
} from '@hooks/chat/runtime/models/chatTypes'
import { useMemoizedFn } from '@hooks/generic'
import { isChatSessionBusy } from '../../models/chatRuntimeLifecycle'
import { isCurrentPreparedSubmission } from '../../../state/session/chatSubmissionLifecycle.pure'
import {
  prepareWorkspaceForOutboundMessage,
  syncSelectedWorkspaceContextForSpace,
} from '@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'
import { rendererIpc } from '@/ipc'
import { hasDesktopHtmlArtifactPromptFeature } from '@/runtime/conversation/desktopPromptFeaturePolicy'
import {
  applyTurnContextFreezeToMessage,
  freezeTurnContextForSend,
} from '@/utils/chat/turnContextFreeze'

import {
  applyConfirmationResolveToSession,
  applyExecutionFailureToSession,
  applyOptimisticUserMessageToSession,
} from '../../../state/session/chatExecutionActions'
import {
  saveFolderRegistryToDisk,
  saveFolderRegistryToDiskSync,
  saveSessionToDisk,
} from '../../../state/session/chatSessionDiskIO'
import {
  createFolder,
  createSession,
  genRunId,
  makeTextBlock,
  resolveLatestMessageRunScope,
  selectFolderMemberSession,
  serializeMessages,
  sortSessions,
} from '../../../state/session/chatSessionState'

import { handoffSuggestionResolvePort } from './handoffSuggestionResolvePort'
import { activateHookTargetFolder, resolveHookCreationFolder } from './hookChatTargeting.pure'
import { resolveHookExecutionModes } from './hookExecutionModeAxis.pure'
import { forceArmHandoffSuggestionForSession } from './useChatHandoffSuggestion'

const log = Log.tag('use-chat-gateway-bridges')

/**
 * hook send_task 的目标成员会话解析：event.sessionId 既可能是 folder（对话）id，也可能是
 * 成员（工作区）会话 id。优先级：sessionId 直接命中成员 → sessionId 当 folder 取其活跃成员 →
 * 任意属于该 folderId 的成员。都不命中返回 null（调用方据此新建）。
 */
function resolveHookTargetMemberSession(
  state: ChatState,
  event: Pick<ChatHookSendTaskEvent, 'sessionId'>
): Nullable<ChatSession> {
  const directMember = state.sessions.find((session) => session.id === event.sessionId)
  if (directMember) return directMember
  const folder = state.folders.find((candidate) => candidate.id === event.sessionId)
  if (folder) {
    const activeMemberId = folder.activeMemberSessionId || toNullable(folder.memberSessionIds[0])
    const activeMember = state.sessions.find((session) => session.id === activeMemberId)
    if (activeMember) return activeMember
  }
  return toNullable(state.sessions.find((session) => session.folderId === event.sessionId))
}

/**
 * hook 新建 folder 的执行体绑定：带 engineId 才有绑定，否则 Velar Solo（缺省）。
 *
 * 合法性（引擎 id 是否已实装、workspaceRoot 是否给了）已在 hook 网关判过，这里只做装配；
 * 打进**已存在**会话时这里根本不会被调用——绑定不可变，切执行体必须新建 folder。
 */
function buildHookExecutionBinding(
  event: Pick<ChatHookSendTaskEvent, 'engineId'>,
  workspaceRoot: LooseOptional<string>
): Nullable<ChatFolderExecutionBinding> {
  const engineId = event.engineId
  const root = workspaceRoot?.trim()
  if (!engineId || !root) return null
  return { kind: 'engine', engineId, workspaceRoot: root }
}

interface UseChatGatewayBridgesOptions {
  locale: AppLocale
  prepareSessionStreamStart: (
    sessionId: string,
    options?: { htmlArtifactProtocolEnabled?: boolean }
  ) => void
  markSessionStreaming: (streamScopeId: string, streaming: boolean) => void
  setPendingClientRequest: (streamScopeId: string, request: Nullable<SerializedMessage[]>) => void
  discardSessionStreamState: (streamScopeId: string) => void
  /** 切换选中成员时回放其后台流积压日志（与 UI 侧边栏点击同款,防看到陈旧消息）。 */
  flushSessionCache: (sessionId: string) => void
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
}

interface HookSendPorts {
  prepareWorkspace: typeof prepareWorkspaceForOutboundMessage
  peekTurnContext: typeof rendererIpc.chat.turnContextPeek
  sendChat: typeof rendererIpc.chat.sendChat
}

/** Hook 与组合器共享准备态所有权：只有当前输入能启动执行并结算自己的失败。 */
export function createHookSendTask(
  {
    locale,
    prepareSessionStreamStart,
    markSessionStreaming,
    setPendingClientRequest,
    discardSessionStreamState,
    ensureSessionWorkspacePayloadsHydrated,
  }: Omit<UseChatGatewayBridgesOptions, 'flushSessionCache'>,
  overrides: Partial<HookSendPorts> = {}
): (event: ChatHookSendTaskEvent) => Promise<void> {
  const ports: HookSendPorts = {
    prepareWorkspace: prepareWorkspaceForOutboundMessage,
    peekTurnContext: (request) => rendererIpc.chat.turnContextPeek(request),
    sendChat: (request) => rendererIpc.chat.sendChat(request),
    ...overrides,
  }
  return async (event: ChatHookSendTaskEvent): Promise<void> => {
    const messageText = event.message.trim()
    if (isBlank(messageText)) throw new AppError('VALIDATION', 'Hook task message is empty.')
    let targetSession = resolveHookTargetMemberSession(getChatState(), event)
    if (!targetSession) {
      // hook 发往不存在的目标：把调用方给的 id 作为成员(工作区/chat 单元)会话 id。执行层按成员 id
      // keyed，因此 send/follow/runtime 都能用同一个 id 寻址。工作区按参数决定：
      // - 显式 space（+ 对应绑定参数）→ 该空间的成员；
      // - 没给 space → 按绑定参数反推（规则与优先级见 inferWorkspaceSpaceFromBindings）。
      const hookProjectRoot = event.workspaceRoot?.trim()
      const hookBrowserSite = event.browserSiteUrl?.trim()
      // 反推规则（"有根即项目 / 有站点即浏览器 / 都没有即系统"）走注册表单源：主进程的空间门
      // 与 send 回执按同一个函数判**同一条消息**落在哪个空间，两边各写一份就会出现"界面建的是
      // project、回执报的是 system"这种自相矛盾的结论。
      const selectedSpace =
        resolveWorkspaceSpaceKind(event.space) ??
        inferWorkspaceSpaceFromBindings({
          workspaceRoot: hookProjectRoot,
          browserSiteUrl: hookBrowserSite,
        })
      const selectedBinding = getWorkspaceSpaceBinding(selectedSpace)
      const memberSpaceOptions = {
        space: selectedSpace,
        projectRef: optionalWhen(selectedBinding === 'root' && hookProjectRoot, hookProjectRoot),
        browserSiteUrl: optionalWhen(
          selectedBinding === 'site' && hookBrowserSite,
          hookBrowserSite
        ),
      }
      // 给了 folderId 且该 folder 存在 → 作为**新成员**追加进该 folder（一 folder 多工作区成员）；
      // 否则新建独立 folder + 单成员（现状）。
      const existingFolder = resolveHookCreationFolder(getChatState(), {
        folderId: event.folderId,
      })

      if (existingFolder) {
        const session = createSession({
          id: event.sessionId,
          folderId: existingFolder.id,
          ...memberSpaceOptions,
        })
        setChatState((prev) =>
          activateHookTargetFolder(
            {
              ...prev,
              folders: prev.folders.map((folder) =>
                folder.id === existingFolder.id
                  ? {
                      ...folder,
                      memberSessionIds: [...folder.memberSessionIds, session.id],
                      activeMemberSessionId: session.id,
                      updatedAt: Date.now(),
                    }
                  : folder
              ),
              sessions: sortSessions([session, ...prev.sessions]),
            },
            existingFolder
          )
        )
        // hook 寻址读磁盘：新成员与注册表指针立即落盘，避免紧随其后的
        // follow/send --project-root 解析到陈旧成员。
        saveSessionToDisk(session)
        await saveFolderRegistryToDisk(getChatState())
        targetSession = session
      } else {
        // 外部引擎会话的执行体权威是成员绑定（主进程从 folders.json 读）。
        const executionBinding = buildHookExecutionBinding(event, hookProjectRoot)
        const folder = createFolder({ id: event.folderId?.trim() || undefined })
        const session = createSession({
          id: event.sessionId,
          folderId: folder.id,
          ...memberSpaceOptions,
        })
        const seededFolder: ChatFolder = {
          ...folder,
          memberSessionIds: [session.id],
          activeMemberSessionId: session.id,
          memberExecutionBindings: executionBinding
            ? [{ memberSessionId: session.id, ...executionBinding }]
            : [],
          updatedAt: Date.now(),
        }
        setChatState((prev) =>
          activateHookTargetFolder(
            {
              ...prev,
              folders: [seededFolder, ...prev.folders],
              sessions: sortSessions([session, ...prev.sessions]),
            },
            seededFolder
          )
        )
        saveSessionToDisk(session)
        // 绑定必须在下一次 await 之前落盘：主进程按 folders.json 路由，晚一步就会出现
        // 「界面是 engine、主进程按 Solo 跑」的裂开态（与 startNewEngineFolder 同款纪律）。
        if (executionBinding) saveFolderRegistryToDiskSync(getChatState())
        else await saveFolderRegistryToDisk(getChatState())
        targetSession = session
      }
    }
    // 新建落盘可能让出执行权：重新读取目标，防删除或另一轮准备期间使用旧快照。
    const targetId = targetSession.id
    const latestTarget = getChatState().sessions.find((session) => session.id === targetId)
    if (!latestTarget)
      throw new AppError('EXECUTION_ABORTED', 'Hook task target was deleted during preparation.')
    if (isChatSessionBusy(latestTarget))
      throw new AppError(
        'VALIDATION',
        'Hook task target is busy; use guidance or wait for the current run.'
      )
    targetSession = latestTarget
    // 浏览器工作区的站点上下文随 hook 本轮显式目标前进。成员会话本身保持不变，避免每次
    // 本地夹具换端口都新建一个“Workspace”；后续用户从 UI 继续发送时也沿用最近站点。
    const nextBrowserSiteUrl = event.browserSiteUrl?.trim()
    if (
      nextBrowserSiteUrl &&
      getWorkspaceSpaceBinding(targetSession.space) === 'site' &&
      targetSession.browserSiteUrl !== nextBrowserSiteUrl
    ) {
      const reboundSession: ChatSession = {
        ...targetSession,
        browserSiteUrl: nextBrowserSiteUrl,
        updatedAt: Date.now(),
      }
      updateChatSession(targetSession.id, () => reboundSession)
      saveSessionToDisk(reboundSession)
      targetSession = reboundSession
    }
    // 新模型：一个成员会话即一个 chat 单元，sessionId === workspaceContextId === 成员 id。
    const memberId = targetSession.id
    const runId = genRunId()
    const timestamp = event.timestamp || Date.now()
    // hook 携带的图片输入:装配等价 composer 贴图——attachments 供 UI 气泡展示,
    // 预构建 serialized 带 imageAttachments 让 serializeMessages 原样透传给模型(image part)。
    const hookImages = event.imageAttachments ?? []
    const userMessage: ChatMessage = {
      id: event.messageId,
      role: 'user',
      conversationKind: 'turn-input',
      runId,
      turnId: runId,
      blocks: [makeTextBlock(messageText)],
      // 同伴消息：role 只能是 user（协议就两种），但它不是用户说的。这个标记原样落盘，
      // 下游按它判信任级别——记忆证据桥少了它就会把机器写的协调消息当用户原话入库。
      // `conversationKind` 保持 turn-input：同伴消息**确实**起一轮真实执行，不能被排除出
      // 分页 / 回卷 / 「最近一次用户请求」这些按 turn-input 判定的语义。
      peerOrigin: toOptional(event.peerOrigin),
      ...(hookImages.length
        ? {
            attachments: hookImages.map((image) => ({
              id: image.id,
              kind: 'image' as const,
              name: image.filename,
              mediaType: image.mediaType,
              size: image.size,
            })),
            serialized: {
              role: 'user' as const,
              textBlocks: [messageText],
              toolCalls: [],
              imageAttachments: hookImages,
            },
          }
        : {}),
      timestamp,
    }
    const nextMessages = targetSession.messages.some((message) => message.id === userMessage.id)
      ? targetSession.messages.map((message) =>
          message.id === userMessage.id ? userMessage : message
        )
      : [...targetSession.messages, userMessage]
    const requestPayload = serializeMessages(nextMessages)
    const streamScopeId = memberId

    // 外部 hook 可像 UI composer 一样覆盖本次发送的运行参数；省略字段回落上下文默认。
    const config = event.config ?? {}
    const isSystemSpace = targetSession.space === 'system'
    const sessionForSend = targetSession
    // 会话执行模式粘性：pureChatMode/promptFeatures 与 UI 路径同款回落——省略时用
    // 会话上次生效值，本次生效值写回会话（兑现「省略字段回落 session 默认」契约；
    // 方案批准的宿主关停会剥除会话值，回落不会复活已退出的模式）。
    const effectivePureChatMode = config.pureChatMode ?? sessionForSend.pureChatMode
    const effectivePromptFeatures = effectivePureChatMode
      ? []
      : (config.promptFeatures ?? sessionForSend.promptFeatures)
    // 执行模式轴单独回落：显式声明覆盖会话粘性，省略则沿用会话当前值。
    const effectiveExecutionModes = effectivePureChatMode
      ? []
      : resolveHookExecutionModes({
          executionModes: config.executionModes,
          session: sessionForSend,
        })

    prepareSessionStreamStart(memberId, {
      // 流式 <artifact> 协议解析随本次生效 feature 开关(曾写死 false 致协议全局失效)。
      htmlArtifactProtocolEnabled: hasDesktopHtmlArtifactPromptFeature(effectivePromptFeatures),
    })
    markSessionStreaming(streamScopeId, true)
    setPendingClientRequest(streamScopeId, requestPayload)
    updateChatSession(memberId, (session) =>
      applyOptimisticUserMessageToSession(
        {
          ...session,
          messages: session.messages.map((message) =>
            message.id === userMessage.id ? userMessage : message
          ),
          promptFeatures: effectivePromptFeatures,
          goalMode: isSystemSpace ? false : effectiveExecutionModes.includes('goal'),
          planMode: effectiveExecutionModes.includes('plan'),
        },
        userMessage
      )
    )
    // messageId 随同 commandId 重试复用；本次 runId 才能区分超时前后的投递世代。
    const ownsSubmission = (session: ChatSession | undefined): boolean =>
      session?.runtime.pendingSubmissionId === userMessage.id &&
      session.messages.some((message) => message.id === userMessage.id && message.runId === runId)
    const stillPreparing = (): boolean => {
      const session = getChatState().sessions.find((entry) => entry.id === memberId)
      return ownsSubmission(session) && isCurrentPreparedSubmission(session, userMessage.id)
    }
    const assertPreparing = (): void => {
      if (!stillPreparing())
        throw new AppError('EXECUTION_ABORTED', 'Hook task preparation was stopped or superseded.')
    }
    try {
      // 与 UI 发送路径一致：先把工作区上下文同步到 main（project root 注册 /
      // browser 站点绑定 / system 同步）。hook 会话缺这一步时 main 侧无工作区——
      // 浏览器常驻工具集、browser mode、fs watcher 的 root 门控全部失效。
      await ports.prepareWorkspace(memberId, {
        ensureWorkspacePayloadsHydrated: ensureSessionWorkspacePayloadsHydrated,
        activeWorkspaceContextRootPath: event.workspaceRoot?.trim() || sessionForSend.rootPath,
        activeWorkspaceContextBrowserSiteUrl: sessionForSend.browserSiteUrl,
        activeWorkspaceContextSpace: sessionForSend.space,
        spaceSelectionApi: rendererIpc,
      })
      assertPreparing()
      // 环境回合上下文冻结:hook 发送与 composer 同协议(此前 hook 路径从不冻结,
      // anchors 永远到不了 hook 会话——包括片8的项目根 anchors)。peek 必须在
      // prepareWorkspaceForOutboundMessage 之后:新会话的 root 此刻才注册进 main。
      let effectiveMessages = requestPayload
      let turnContextReceipt: LooseOptional<ContextDeltaReceipt>
      try {
        const snapshot = await ports.peekTurnContext({
          sessionId: memberId,
          space: sessionForSend.space,
        })
        assertPreparing()
        const freeze = freezeTurnContextForSend({
          snapshot: toNullable(snapshot),
          dismissedDeltaIds: [],
          space: sessionForSend.space,
          contextViewId: toNullable(sessionForSend.contextView?.id),
          history: targetSession.messages,
          messageId: userMessage.id,
        })
        if (freeze) {
          // 纯文本 hook 消息没有预构建 serialized——冻结块要进 textBlocks 必须先补一份,
          // 否则 applyTurnContextFreezeToMessage 只挂 receipt 丢正文块。
          const baseMessage = userMessage.serialized
            ? userMessage
            : {
                ...userMessage,
                serialized: {
                  role: 'user' as const,
                  textBlocks: [messageText],
                  toolCalls: [],
                },
              }
          const frozenMessage = applyTurnContextFreezeToMessage(baseMessage, freeze)
          updateChatSession(memberId, (session) => ({
            ...session,
            messages: session.messages.map((message) =>
              message.id === frozenMessage.id ? frozenMessage : message
            ),
          }))
          effectiveMessages = serializeMessages(
            nextMessages.map((message) =>
              message.id === frozenMessage.id ? frozenMessage : message
            )
          )
          turnContextReceipt = freeze.turnContext.receipt
        }
      } catch {
        // arch-guard:silent-catch-ok 冻结失败不阻塞发送(退回无环境块,与旧行为一致)。
      }
      assertPreparing()
      await ports.sendChat({
        hookSubmission: event.hookSubmission,
        sessionId: memberId,
        workspaceRoot: event.workspaceRoot?.trim() || sessionForSend.rootPath || undefined,
        messages: effectiveMessages,
        locale,
        space: sessionForSend.space,
        pureChatMode: effectivePureChatMode,
        executionModes: isSystemSpace
          ? effectiveExecutionModes.filter((mode) => mode !== 'goal')
          : effectiveExecutionModes,
        provider: config.provider || sessionForSend.selectedProvider || undefined,
        model: config.model?.trim() || sessionForSend.selectedModel || undefined,
        requireExactModel: config.requireExactModel === true,
        runProfile: config.runProfile,
        reasoningLevel: config.reasoningLevel,
        promptFeatures: effectivePromptFeatures,
        selectedSkillIds: config.selectedSkillIds,
        turnContextReceipt: toNullable(turnContextReceipt),
      })
      updateChatSession(memberId, (session) =>
        ownsSubmission(session)
          ? { ...session, runtime: { ...session.runtime, pendingSubmissionId: undefined } }
          : session
      )
    } catch (error) {
      const message = AppError.getMessage(error)
      log.error('hook send task failed', { error, sessionId: memberId })
      // 外部回执仍报告原提交失败；旧轮的迟到异常不覆盖停止或下一轮的状态。
      if (stillPreparing()) {
        setPendingClientRequest(streamScopeId, null)
        markSessionStreaming(streamScopeId, false)
        discardSessionStreamState(streamScopeId)
        updateChatSession(memberId, (session) => applyExecutionFailureToSession(session, message))
      }
      throw error
    }
  }
}

/** headless 确认结果与界面点击共用状态转换，过期卡不能复活或覆盖当前轮。 */
export function resumeHookConfirmation(
  event: ChatHookResolveConfirmationEvent,
  {
    prepareSessionStreamStart,
    markSessionStreaming,
  }: Pick<UseChatGatewayBridgesOptions, 'prepareSessionStreamStart' | 'markSessionStreaming'>
): void {
  const sessionId = event.sessionId.trim()
  if (!sessionId) return
  const targetSession = getChatState().sessions.find((session) => session.id === sessionId)
  if (
    !event.confirmationId ||
    targetSession?.runtime.awaitingConfirmationId !== event.confirmationId ||
    targetSession.runtime.status !== 'awaiting-confirmation'
  )
    return
  updateChatSession(sessionId, applyConfirmationResolveToSession)
  prepareSessionStreamStart(sessionId, {
    htmlArtifactProtocolEnabled: hasDesktopHtmlArtifactPromptFeature(targetSession.promptFeatures),
  })
  markSessionStreaming(sessionId, true)
}

export function useChatGatewayBridges({
  locale,
  prepareSessionStreamStart,
  markSessionStreaming,
  setPendingClientRequest,
  discardSessionStreamState,
  flushSessionCache,
  ensureSessionWorkspacePayloadsHydrated,
}: UseChatGatewayBridgesOptions): void {
  const isDiskSessionHydrated = useChatStore((state) => state.diskSessionHydrated)

  /**
   * hook 可见性操作(focus/send/screenshot/approve…)的会话选中:主进程窗口前置后发来
   * Chat_HookFocusSession,这里把目标会话切成 UI 当前选中——等价侧边栏点击(选中+版本 bump+
   * 积压回放+工作区同步四件套同款)。缺这一步时 focus/send 对已存在会话只有 OS 级窗口聚焦,
   * 界面永远停在原成员(真机踩坑;send 只在新建分支里激活过 folder)。
   */
  const handleHookFocusSession = useMemoizedFn((event: ChatHookFocusSessionEvent): void => {
    // 选中只有在聊天页才可见:主窗口停在设置/归档等页面时,先拉回聊天页(hash 路由)。
    if (!window.location.hash.startsWith('#/chat')) {
      window.location.hash = '#/chat'
    }
    const target = resolveHookTargetMemberSession(getChatState(), event)
    // 目标不存在:send 新建路径会自己激活;纯 focus 的 sessionFound 已在命令层回给调用方。
    if (!target) return
    const state = getChatState()
    const folder = state.folders.find((entry) => entry.id === target.folderId)
    if (!folder || isPresent(folder.archivedAt)) return
    if (state.activeFolderId === target.folderId && folder.activeMemberSessionId === target.id)
      return

    setChatState((prev) => selectFolderMemberSession(prev, target.id))
    bumpChatConversationVersion()
    flushSessionCache(target.id)
    // 与 UI 选中路径同款:工作区上下文跟随选中同步到 main,防「声明 vs 运行态」双脑分裂
    //（按空间绑定语义分派,宪章 §2 查表化）。
    void syncSelectedWorkspaceContextForSpace(target, rendererIpc)
  })

  const handleHookSendTask = useMemoizedFn(
    createHookSendTask({
      locale,
      prepareSessionStreamStart,
      markSessionStreaming,
      setPendingClientRequest,
      discardSessionStreamState,
      ensureSessionWorkspacePayloadsHydrated,
    })
  )

  /** hook provide_guidance:把引导消息落进目标会话页(内核 steer 由主进程完成,这里只管可见+持久化)。 */
  const handleHookProvideGuidance = useMemoizedFn((event: ChatHookProvideGuidanceEvent): void => {
    const messageText = event.message.trim()
    if (isBlank(messageText)) return
    const targetSession = resolveHookTargetMemberSession(getChatState(), event)
    if (!targetSession) {
      log.warn('hook guidance dropped: target session not found', { sessionId: event.sessionId })
      return
    }
    if (targetSession.messages.some((message) => message.id === event.messageId)) return

    const guidanceMessage: ChatMessage = {
      id: event.messageId,
      role: 'user',
      conversationKind: 'run-guidance',
      ...resolveLatestMessageRunScope(targetSession.messages),
      blocks: [makeTextBlock(messageText)],
      guidanceStatus: 'sent',
      timestamp: event.timestamp || Date.now(),
    }
    updateChatSession(targetSession.id, (session) => ({
      ...session,
      messages: [...session.messages, guidanceMessage],
      updatedAt: Date.now(),
    }))
    bumpChatConversationVersion()
  })

  const handleHookResolveConfirmation = useMemoizedFn(
    (event: ChatHookResolveConfirmationEvent): void => {
      resumeHookConfirmation(event, { prepareSessionStreamStart, markSessionStreaming })
    }
  )

  /** 显式转交入口：`context:handoff` 与开发 hook 共用，批准/拒绝走同一链路。 */
  const handleHookArmHandoff = useMemoizedFn((event: ChatHookArmHandoffEvent): void => {
    const sessionId = event.sessionId.trim()
    if (!sessionId) return
    const armed = forceArmHandoffSuggestionForSession(sessionId, locale)
    if (!armed)
      log.debug('explicit handoff request ignored: target is unavailable or settled', { sessionId })
  })

  /** hook resolve_handoff：等价点击当前布防卡的「开新会话续跑/暂不」——复用卡片同一解析端口。 */
  const handleHookResolveHandoff = useMemoizedFn((event: ChatHookResolveHandoffEvent): void => {
    const sessionId = event.sessionId.trim()
    if (!sessionId) return
    const session = getChatState().sessions.find((entry) => entry.id === sessionId)
    const cardId = session?.runtime.handoffSuggestion.armedCardId
    if (!cardId) {
      log.warn('hook resolve handoff: no armed handoff card', { sessionId })
      return
    }
    handoffSuggestionResolvePort.resolve({ sessionId, cardId, approved: event.approved })
  })

  useEffect(() => {
    if (!isDiskSessionHydrated) return

    const unsubscribe = rendererIpc.chat.onHookSendTask((event) => {
      void handleHookSendTask(event).catch(async (error) => {
        log.error('hook task submission failed', { error, sessionId: event.sessionId })
        if (!event.hookSubmission) return
        try {
          await rendererIpc.chat.hookTaskFailed({
            ...event.hookSubmission,
            error: AppError.getMessage(error),
          })
        } catch (reportError) {
          log.warn('hook task failure receipt failed', {
            error: reportError,
            sessionId: event.sessionId,
          })
        }
      })
    })
    // 会话选中通知与 send_task 同 effect:主进程在窗口前置后先发选中、再发任务,顺序投递。
    const unsubscribeFocus = rendererIpc.chat.onHookFocusSession(handleHookFocusSession)
    // 桥活性 ping/pong 与 send_task 订阅同一 effect 同生共死:pong 能回=本代订阅真挂着,
    // 供 hook bridge_ping 做无副作用探活(不建会话/不发消息,取代旧的「回一个字:好」探针)。
    const unsubscribePing = rendererIpc.chat.onHookBridgePing((event) => {
      void rendererIpc.chat
        .hookBridgePong({ nonce: event.nonce })
        .catch(
          () =>
            undefined /* arch-guard:silent-catch-ok 探活 pong 尽力回发，失败即视作桥不活，由主进程超时判定 */
        )
    })
    // 订阅挂上后上报就绪：主进程冷启动窗口投递 hook 任务前会等待该信号，
    // 避免事件早于水合到达被静默丢弃。
    void rendererIpc.chat
      .hookBridgeReady()
      .catch(
        () =>
          undefined /* arch-guard:silent-catch-ok 就绪信号尽力上报，失败时主进程按未就绪超时兜底 */
      )
    return () => {
      unsubscribe()
      unsubscribeFocus()
      unsubscribePing()
    }
  }, [handleHookFocusSession, handleHookSendTask, isDiskSessionHydrated])

  useEffect(() => {
    if (!isDiskSessionHydrated) return
    return rendererIpc.chat.onHookProvideGuidance(handleHookProvideGuidance)
  }, [handleHookProvideGuidance, isDiskSessionHydrated])

  useEffect(() => {
    if (!isDiskSessionHydrated) return
    const unsubscribeArm = rendererIpc.chat.onHookArmHandoff(handleHookArmHandoff)
    const unsubscribeResolve = rendererIpc.chat.onHookResolveHandoff(handleHookResolveHandoff)
    const unsubscribeConfirm = rendererIpc.chat.onHookResolveConfirmation(
      handleHookResolveConfirmation
    )
    return () => {
      unsubscribeArm()
      unsubscribeResolve()
      unsubscribeConfirm()
    }
  }, [
    handleHookArmHandoff,
    handleHookResolveHandoff,
    handleHookResolveConfirmation,
    isDiskSessionHydrated,
  ])
}
