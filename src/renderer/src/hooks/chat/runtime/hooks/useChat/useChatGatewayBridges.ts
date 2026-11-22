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

import { AppError, isBlank, Log, toOptional } from '@velaros-ai/velaros/core'

import { createCommunicationMessage } from '@shared/conversation/ConversationCommunication'
import { preloadChatComposerReasoning } from '@/hooks/chat/composer/useChatComposerDraftState'
import {
  bumpChatConversationVersion,
  getChatState,
  setChatState,
  updateChatSession,
  useChatStore,
} from '@/hooks/chat/runtime/models/chatStore'
import type { ChatMessage, ChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import { rendererIpc } from '@/ipc'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import {
  applyExecutionFailureToSession,
  applyOptimisticUserMessageToSession,
} from '../../../state/session/chatExecutionActions'
import { selectFolderMemberSession } from '../../../state/session/chatFolderState'
import { flushSessionToDisk, saveSessionToDisk } from '../../../state/session/chatSessionDiskIO'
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
  flushHistory: typeof flushSessionToDisk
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
    flushHistory: flushSessionToDisk,
    sendChat: (request) => rendererIpc.chat.sendChat(request),
    ...overrides,
  }
  return async (event: ChatHookSendTaskEvent): Promise<void> => {
    const messageText = event.message.trim()
    if (isBlank(messageText)) throw new AppError('VALIDATION', 'Hook task message is empty.')
    const targetSession = getChatState().sessions.find((session) => session.id === event.sessionId)
    if (!targetSession) throw new AppError('NOT_FOUND', 'Hook task target session does not exist.')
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
    const sessionForSend = targetSession
    const provider = config.provider ?? sessionForSend.selectedProvider
    const sessionModel =
      provider === sessionForSend.selectedProvider ? sessionForSend.selectedModel : ''
    const model = config.model?.trim() || sessionModel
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
          messages: session.messages.map((message) =>
            message.id === userMessage.id ? userMessage : message
          ),
          goalMode: effectiveExecutionModes.includes('goal'),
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
      await ports.flushHistory(memberId)
      assertPreparing()
      await ports.sendChat({
        hookSubmission: event.hookSubmission,
        sessionId: memberId,
        personId: sessionForSend.personId,
        message: serializeUserMessage(userMessage),
        locale,
        executionModes: effectiveExecutionModes,
        provider: toOptional(provider),
        model: model || undefined,
        requireExactModel: config.requireExactModel ?? (!!provider && !!model),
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

  // 聚焦使用真实会话选择，并回放目标后台流。
  const handleHookFocusSession = useMemoizedFn((event: ChatHookFocusSessionEvent): void => {
    const target = getChatState().sessions.find((session) => session.id === event.sessionId)
    if (!target) return
    if (!window.location.hash.startsWith('#/chat')) window.location.hash = '#/chat'
    if (getChatState().activeSessionId === target.id) return
    setChatState((prev) => selectFolderMemberSession(prev, target.id))
    bumpChatConversationVersion()
    flushSessionCache(target.id)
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
    if (!targetSession) {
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
