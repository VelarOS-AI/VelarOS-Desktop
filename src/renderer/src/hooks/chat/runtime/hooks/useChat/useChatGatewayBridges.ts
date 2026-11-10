/**
 * 外部网关桥接（从 useChat Provider 拆出）：
 *  - hook send_task：velar-hooks 发来的任务事件 → 定位已有人员会话并发起执行；
 *  - hook provide_guidance：把引导消息落进目标会话页。
 *
 * 状态读写全部走 chatStore；仅流式生命周期函数由 Provider 注入（与流式编排共生）。
 */
import { useEffect } from 'react'
import type { ChatHookSendTaskEvent } from '@velaros/ipc'
import type {
  AppLocale,
  ChatHookFocusSessionEvent,
  ChatHookProvideGuidanceEvent,
} from '@velaros/ipc/protocol'
import { useMemoizedFn } from 'ahooks'

import { AppError, isBlank, isPresent, isTrue, Log, toOptional } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { createCommunicationMessage } from '@shared/conversation/ConversationCommunication'
import { teamCatalogStore } from '@/features/teams/teamCatalogStore'
import { preloadChatComposerReasoning } from '@/hooks/chat/composer/useChatComposerDraftState'
import {
  bumpChatConversationVersion,
  getChatState,
  selectTeamExecution,
  setChatState,
  updateChatSession,
  useChatStore,
} from '@/hooks/chat/runtime/models/chatStore'
import type { ChatMessage, ChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import {
  prepareWorkspaceForOutboundMessage,
  syncSelectedWorkspaceContextForSpace,
} from '@/hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'
import { rendererIpc } from '@/ipc'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import {
  applyExecutionFailureToSession,
  applyOptimisticUserMessageToSession,
} from '../../../state/session/chatExecutionActions'
import { selectFolderMemberSession } from '../../../state/session/chatFolderState'
import { saveSessionToDisk } from '../../../state/session/chatSessionDiskIO'
import { genRunId, makeTextBlock } from '../../../state/session/chatSessionFactories'
import {
  resolveLatestMessageRunScope,
  serializeUserMessage,
} from '../../../state/session/chatSessionMessageState'
import { isCurrentPreparedSubmission } from '../../../state/session/chatSubmissionLifecycle.pure'
import { isChatSessionBusy } from '../../models/chatRuntimeLifecycle'

import { resolveHookExecutionModes } from './hookExecutionModeAxis.pure'

const log = Log.tag('use-chat-gateway-bridges')

interface UseChatGatewayBridgesOptions {
  locale: AppLocale
  prepareSessionStreamStart: (sessionId: string) => void
  markSessionStreaming: (streamScopeId: string, streaming: boolean) => void
  discardSessionStreamState: (streamScopeId: string) => void
  /** 切换选中成员时回放其后台流积压日志（与 UI 侧边栏点击同款,防看到陈旧消息）。 */
  flushSessionCache: (sessionId: string) => void
}

interface HookSendPorts {
  prepareWorkspace: typeof prepareWorkspaceForOutboundMessage
  sendChat: typeof rendererIpc.chat.sendChat
}

/** Hook 与组合器共享准备态所有权：只有当前输入能启动执行并结算自己的失败。 */
export function createHookSendTask(
  {
    locale,
    prepareSessionStreamStart,
    markSessionStreaming,
    discardSessionStreamState,
  }: Omit<UseChatGatewayBridgesOptions, 'flushSessionCache'>,
  overrides: Partial<HookSendPorts> = {}
): (event: ChatHookSendTaskEvent) => Promise<void> {
  const ports: HookSendPorts = {
    prepareWorkspace: prepareWorkspaceForOutboundMessage,
    sendChat: (request) => rendererIpc.chat.sendChat(request),
    ...overrides,
  }
  return async (event: ChatHookSendTaskEvent): Promise<void> => {
    const messageText = event.message.trim()
    if (isBlank(messageText)) throw new AppError('VALIDATION', 'Hook task message is empty.')
    const targetSession = getChatState().sessions.find((session) => session.id === event.sessionId)
    if (!targetSession) throw new AppError('NOT_FOUND', 'Hook task target session does not exist.')
    if (targetSession.personId === undefined)
      throw new AppError(
        'VALIDATION',
        'Hook task target must be a created workspace or Person session.'
      )
    const targetId = targetSession.id
    if (event.queued && event.peerOrigin) {
      if (targetSession.messages.some((message) => message.id === event.messageId)) return
      const queuedMessage: ChatMessage = {
        id: event.messageId,
        role: 'user',
        conversationKind: 'system-notice',
        peerOrigin: event.peerOrigin,
        blocks: [makeTextBlock(messageText)],
        timestamp: event.timestamp || Date.now(),
      }
      updateChatSession(targetId, (session) => ({
        ...session,
        messages: [...session.messages, queuedMessage],
        updatedAt: Date.now(),
      }))
      bumpChatConversationVersion()
      saveSessionToDisk(getChatState().sessions.find((session) => session.id === targetId)!)
      return
    }
    if (isChatSessionBusy(targetSession))
      throw new AppError(
        'VALIDATION',
        'Hook task target is busy; use guidance or wait for the current run.'
      )
    const requestedBrowserSiteUrl = event.browserSiteUrl?.trim()
    // 新模型：一个成员会话即一个 chat 单元，sessionId === workspaceContextId === 成员 id。
    const memberId = targetSession.id
    const runId = genRunId()
    const timestamp = event.timestamp || Date.now()
    // hook 携带的图片输入:装配等价 composer 贴图——attachments 供 UI 气泡展示,
    // 预构建 serialized 带 imageAttachments 让 serializeUserMessage 原样透传给模型(image part)。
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

    // 外部 hook 可像 UI composer 一样覆盖本次发送的运行参数；省略字段回落上下文默认。
    const config = { ...event.config }
    const isSystemSpace = targetSession.space === 'system'
    const sessionForSend = targetSession
    // 执行模式轴单独回落：显式声明覆盖会话粘性，省略则沿用会话当前值。
    const effectiveExecutionModes = resolveHookExecutionModes({
      executionModes: config.executionModes,
      session: sessionForSend,
    })
    if (config.reasoningLevel) preloadChatComposerReasoning(memberId, config.reasoningLevel)

    prepareSessionStreamStart(memberId)
    markSessionStreaming(memberId, true)
    updateChatSession(memberId, (session) =>
      applyOptimisticUserMessageToSession(
        {
          ...session,
          selectedProvider: config.provider || session.selectedProvider,
          selectedModel: config.model?.trim() || session.selectedModel,
          messages: session.messages.map((message) =>
            message.id === userMessage.id ? userMessage : message
          ),
          goalMode: isSystemSpace ? false : effectiveExecutionModes.includes('goal'),
          planMode: effectiveExecutionModes.includes('plan'),
        },
        userMessage
      )
    )
    // messageId 随同 commandId 重试复用；本次 runId 才能区分超时前后的投递世代。
    const ownsSubmission = (session: LooseOptional<ChatSession>): boolean =>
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
      let browserSiteUrl = sessionForSend.browserSiteUrl
      if (requestedBrowserSiteUrl) {
        const overview = Result.unwrap(
          await rendererIpc.browser.enterBrowserSite(memberId, requestedBrowserSiteUrl)
        )
        assertPreparing()
        const actualUrl = overview.browserSiteContext?.url
        if (!actualUrl) throw new AppError('NOT_FOUND', 'Hook browser resource is unavailable.')
        browserSiteUrl = actualUrl
        updateChatSession(memberId, (session) => ({
          ...session,
          browserSiteUrl: actualUrl,
          resourceView: 'browser',
          updatedAt: Date.now(),
        }))
        saveSessionToDisk(getChatState().sessions.find((session) => session.id === memberId)!)
      }
      // 与 UI 发送路径一致：先把工作区上下文同步到 main（project root 注册 /
      // browser 站点绑定 / system 同步）。hook 会话缺这一步时 main 侧无工作区——
      // 浏览器常驻工具集、browser mode、fs watcher 的 root 门控全部失效。
      await ports.prepareWorkspace(memberId, {
        activeWorkspaceContextRootPath: event.workspaceRoot?.trim() || sessionForSend.rootPath,
        activeWorkspaceContextBrowserSiteUrl: browserSiteUrl,
        activeWorkspaceContextSpace: sessionForSend.space,
        spaceSelectionApi: rendererIpc,
      })
      assertPreparing()
      await ports.sendChat({
        hookSubmission: event.hookSubmission,
        sessionId: memberId,
        personId: sessionForSend.personId,
        workspaceRoot: event.workspaceRoot?.trim() || sessionForSend.rootPath || undefined,
        message: serializeUserMessage(userMessage),
        locale,
        space: sessionForSend.space,
        executionModes: isSystemSpace
          ? effectiveExecutionModes.filter((mode) => mode !== 'goal')
          : effectiveExecutionModes,
        provider: config.provider || sessionForSend.selectedProvider || undefined,
        model: config.model?.trim() || sessionForSend.selectedModel || undefined,
        requireExactModel: isTrue(config.requireExactModel),
        reasoningLevel: config.reasoningLevel,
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
        markSessionStreaming(memberId, false)
        discardSessionStreamState(memberId)
        updateChatSession(memberId, (session) => applyExecutionFailureToSession(session, message))
      }
      throw error
    }
  }
}

export function useChatGatewayBridges({
  locale,
  prepareSessionStreamStart,
  markSessionStreaming,
  discardSessionStreamState,
  flushSessionCache,
}: UseChatGatewayBridgesOptions): void {
  const isDiskSessionHydrated = useChatStore((state) => state.diskSessionHydrated)
  const accountStatus = useCloudAccount().state.status

  /**
   * hook 可见性操作(focus/send/screenshot/approve…)的会话选中:主进程窗口前置后发来
   * Chat_HookFocusSession,这里把目标会话切成 UI 当前选中——等价侧边栏点击(选中+版本 bump+
   * 积压回放+工作区同步四件套同款)。缺这一步时 focus/send 对已存在会话只有 OS 级窗口聚焦,
   * 界面永远停在原成员(真机踩坑;send 只在新建分支里激活过 folder)。
   */
  const handleHookFocusSession = useMemoizedFn((event: ChatHookFocusSessionEvent): void => {
    const target = getChatState().sessions.find((session) => session.id === event.sessionId)
    // 未登记目标不参与自动化寻址。
    if (!target || target.personId === undefined) return
    if (target.folderId === null) {
      const team = teamCatalogStore
        .getState()
        .catalog?.teams.find((entry) => entry.sessions.some((session) => session.id === target.id))
      if (!team) return
      selectTeamExecution({ teamId: team.id, sessionId: target.id })
      window.location.hash = `#/teams?${new URLSearchParams({ team: team.id, view: 'work', session: target.id }).toString()}`
      flushSessionCache(target.id)
      return
    }
    selectTeamExecution(null)
    if (!window.location.hash.startsWith('#/chat')) window.location.hash = '#/chat'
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
      discardSessionStreamState,
    })
  )

  /** hook provide_guidance:把引导消息落进目标会话页(内核 steer 由主进程完成,这里只管可见+持久化)。 */
  const handleHookProvideGuidance = useMemoizedFn((event: ChatHookProvideGuidanceEvent): void => {
    const messageText = event.message.trim()
    if (isBlank(messageText)) return
    const targetSession = getChatState().sessions.find((session) => session.id === event.sessionId)
    if (!targetSession || targetSession.personId === undefined) {
      log.warn('hook guidance dropped: target Person session not found', {
        sessionId: event.sessionId,
      })
      return
    }
    if (targetSession.messages.some((message) => message.id === event.messageId)) return

    const guidanceMessage = createCommunicationMessage({
      id: event.messageId,
      text: messageText,
      ...resolveLatestMessageRunScope(targetSession.messages),
      peerOrigin: event.peerOrigin,
      timestamp: event.timestamp || Date.now(),
    })
    updateChatSession(targetSession.id, (session) => ({
      ...session,
      messages: [...session.messages, guidanceMessage],
      updatedAt: Date.now(),
    }))
    bumpChatConversationVersion()
    saveSessionToDisk(getChatState().sessions.find((session) => session.id === targetSession.id)!)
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
    return () => {
      unsubscribe()
      unsubscribeFocus()
      unsubscribePing()
    }
  }, [handleHookFocusSession, handleHookSendTask, isDiskSessionHydrated])

  // 订阅挂上后上报就绪：主进程冷启动窗口投递 hook 任务前会等待该信号，避免事件早于水合到达被静默丢弃。
  // 就绪登记跟着登录会话走（未登录时主进程拒绝登记、退出登录时清空），所以登录态每变一次都重报一次；
  // accountStatus 只作触发条件。
  useEffect(() => {
    if (!isDiskSessionHydrated) return
    void rendererIpc.chat
      .hookBridgeReady()
      .catch(
        () =>
          undefined /* arch-guard:silent-catch-ok 就绪信号尽力上报；未登录时主进程拒绝，登录后这里会重报 */
      )
  }, [isDiskSessionHydrated, accountStatus])

  useEffect(() => {
    if (!isDiskSessionHydrated) return
    return rendererIpc.chat.onHookProvideGuidance(handleHookProvideGuidance)
  }, [handleHookProvideGuidance, isDiskSessionHydrated])
}
