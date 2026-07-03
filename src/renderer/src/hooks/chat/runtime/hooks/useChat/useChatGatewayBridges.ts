/**
 * 外部网关桥接（从 useChat Provider 拆出）：
 *  - hook send_task：velar-hooks 发来的任务事件 → 定位/新建成员会话并发起执行；
 *  - dev session upsert：dev gateway 会话的建立与流式状态投影。
 *
 * 状态读写全部走 chatStore；仅流式生命周期函数由 Provider 注入（与流式编排共生）。
 */
import { useEffect } from 'react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type {
  AppLocale,
  ChatDevSessionUpsertEvent,
  ChatHookProvideGuidanceEvent,
  ChatHookSendTaskEvent,
  ChatMessage,
  SerializedMessage,
} from '@velaros/core/types'

import {
  bumpChatConversationVersion,
  getChatState,
  setChatState,
  updateChatSession,
  useChatStore,
} from '@hooks/chat/runtime/models/chatStore'
import { getChatStreamScopeId } from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatFolder, ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { useMemoizedFn, useTimerScope } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

import {
  applyExecutionFailureToSession,
  applyOptimisticUserMessageToSession,
} from '../../../state/session/chatExecutionActions'
import {
  createFolder,
  createFreshFolder,
  createSession,
  genRunId,
  makeTextBlock,
  serializeMessages,
  sortSessions,
} from '../../../state/session/chatSessionState'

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

function createGatewayTaskMessage(event: ChatDevSessionUpsertEvent): ChatMessage {
  const timestamp = event.createdAt || Date.now()
  const runId = genRunId()
  return {
    id: `msg-gateway-task:${event.sessionId}`,
    role: 'user',
    runId,
    turnId: runId,
    blocks: [makeTextBlock(event.objective.trim() || event.title)],
    timestamp,
  }
}

function ensureGatewayTaskMessage(
  messages: ChatMessage[],
  event: ChatDevSessionUpsertEvent
): ChatMessage[] {
  const messageId = `msg-gateway-task:${event.sessionId}`
  if (messages.some((message) => message.id === messageId)) return messages

  return [createGatewayTaskMessage(event), ...messages]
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
  flushSessionCache: (sessionId: string) => void
}

export function useChatGatewayBridges({
  locale,
  prepareSessionStreamStart,
  markSessionStreaming,
  setPendingClientRequest,
  discardSessionStreamState,
  flushSessionCache,
}: UseChatGatewayBridgesOptions): void {
  const isDiskSessionHydrated = useChatStore((state) => state.diskSessionHydrated)
  const timers = useTimerScope('useChatGatewayBridges')

  const handleHookSendTask = useMemoizedFn((event: ChatHookSendTaskEvent): void => {
    const messageText = event.message.trim()
    if (messageText.isBlank) return
    let targetSession = resolveHookTargetMemberSession(getChatState(), event)
    if (!targetSession) {
      // hook 发往不存在的目标：把调用方给的 id 作为成员(工作区/chat 单元)会话 id。执行层按成员 id
      // keyed，因此 send/follow/runtime 都能用同一个 id 寻址。工作区按参数决定：
      // - workspaceRoot → 项目工作区成员（space=project + rootPath），项目工具可用；
      // - browserSiteUrl → 浏览器工作区成员；
      // - 都没有 → 系统工作区成员。
      const hookProjectRoot = event.workspaceRoot?.trim()
      const hookBrowserSite = event.browserSiteUrl?.trim()
      const memberSpaceOptions = hookProjectRoot
        ? { space: WorkspaceSpaceKind.Project, projectRef: hookProjectRoot }
        : hookBrowserSite
          ? { space: WorkspaceSpaceKind.Browser, browserSiteUrl: hookBrowserSite }
          : {}
      // 给了 folderId 且该 folder 存在 → 作为**新成员**追加进该 folder（一 folder 多工作区成员）；
      // 否则新建独立 folder + 单成员（现状）。
      const requestedFolderId = event.folderId?.trim()
      const existingFolder = requestedFolderId
        ? getChatState().folders.find((folder) => folder.id === requestedFolderId)
        : undefined

      if (existingFolder) {
        const session = createSession({
          id: event.sessionId,
          folderId: existingFolder.id,
          kind: 'chat',
          ...memberSpaceOptions,
        })
        setChatState((prev) => ({
          ...prev,
          folders: prev.folders.map((folder) =>
            folder.id === existingFolder.id
              ? {
                  ...folder,
                  memberSessionIds: [...folder.memberSessionIds, session.id],
                  activeMemberSessionId: session.id,
                }
              : folder
          ),
          sessions: sortSessions([session, ...prev.sessions]),
          activeFolderId: existingFolder.id,
        }))
        targetSession = session
      } else {
        const folder = createFolder({ kind: 'chat' })
        const session = createSession({
          id: event.sessionId,
          folderId: folder.id,
          kind: 'chat',
          ...memberSpaceOptions,
        })
        const seededFolder: ChatFolder = {
          ...folder,
          memberSessionIds: [session.id],
          activeMemberSessionId: session.id,
        }
        setChatState((prev) => ({
          ...prev,
          folders: [seededFolder, ...prev.folders],
          sessions: sortSessions([session, ...prev.sessions]),
          activeFolderId: seededFolder.id,
        }))
        targetSession = session
      }
    }
    // 新模型：一个成员会话即一个 chat 单元，sessionId === workspaceContextId === 成员 id。
    const memberId = targetSession.id
    const runId = genRunId()
    const timestamp = event.timestamp || Date.now()
    const userMessage: ChatMessage = {
      id: event.messageId,
      role: 'user',
      runId,
      turnId: runId,
      blocks: [makeTextBlock(messageText)],
      timestamp,
    }
    const nextMessages = targetSession.messages.some((message) => message.id === userMessage.id)
      ? targetSession.messages
      : [...targetSession.messages, userMessage]
    const requestPayload = serializeMessages(nextMessages)
    const streamScopeId = getChatStreamScopeId(memberId)

    prepareSessionStreamStart(memberId, {
      htmlArtifactProtocolEnabled: false,
    })
    markSessionStreaming(streamScopeId, true)
    setPendingClientRequest(streamScopeId, requestPayload)
    updateChatSession(memberId, (session) =>
      applyOptimisticUserMessageToSession(session, userMessage)
    )

    // 外部 hook 可像 UI composer 一样覆盖本次发送的运行参数；省略字段回落上下文默认。
    const config = event.config ?? {}
    const isSystemSpace = targetSession.space === 'system'
    void rendererIpc.chat
      .sendChat({
        sessionId: memberId,
        workspaceRoot: event.workspaceRoot?.trim() || targetSession.rootPath || undefined,
        messages: requestPayload,
        locale,
        space: targetSession.space,
        pureChatMode: config.pureChatMode,
        goalMode: isSystemSpace ? false : config.goalMode ?? targetSession.goalMode,
        provider: config.provider || targetSession.selectedProvider || undefined,
        model: config.model?.trim() || targetSession.selectedModel || undefined,
        runProfile: config.runProfile,
        reasoningLevel: config.reasoningLevel,
        promptFeatures: config.promptFeatures,
      })
      .catch((error) => {
        const message = AppError.getMessage(error)
        log.error('hook send task failed', { error, sessionId: memberId })
        setPendingClientRequest(streamScopeId, null)
        markSessionStreaming(streamScopeId, false)
        discardSessionStreamState(streamScopeId)
        updateChatSession(memberId, (session) =>
          applyExecutionFailureToSession(session, message)
        )
      })
  })

  /** hook provide_guidance:把引导消息落进目标会话页(内核 steer 由主进程完成,这里只管可见+持久化)。 */
  const handleHookProvideGuidance = useMemoizedFn((event: ChatHookProvideGuidanceEvent): void => {
    const messageText = event.message.trim()
    if (messageText.isBlank) return
    const targetSession = resolveHookTargetMemberSession(getChatState(), event)
    if (!targetSession) {
      log.warn('hook guidance dropped: target session not found', { sessionId: event.sessionId })
      return
    }
    if (targetSession.messages.some((message) => message.id === event.messageId)) return

    const guidanceMessage: ChatMessage = {
      id: event.messageId,
      role: 'user',
      runId: genRunId(),
      turnId: undefined,
      blocks: [makeTextBlock(messageText)],
      timestamp: event.timestamp || Date.now(),
    }
    updateChatSession(targetSession.id, (session) => ({
      ...session,
      messages: [...session.messages, guidanceMessage],
      updatedAt: Date.now(),
    }))
    bumpChatConversationVersion()
  })

  const upsertGatewayDevSession = useMemoizedFn((event: ChatDevSessionUpsertEvent): void => {
    const timestamp = Date.now()
    const sessionExists = getChatState().sessions.some(
      (session) => session.id === event.sessionId
    )
    if (!sessionExists || event.isStreaming) {
      prepareSessionStreamStart(event.sessionId)
    }
    if (event.isStreaming) {
      markSessionStreaming(event.sessionId, true)
    }

    setChatState((prev) => {
      // event.sessionId 映射为 folder（dev 对话）；成员是其默认会话。
      const existingFolder = prev.folders.find((folder) => folder.id === event.sessionId)
      const existingSession = prev.sessions.find((session) => session.folderId === event.sessionId)
      const fresh = existingFolder
        ? null
        : createFreshFolder({ id: event.sessionId, createdAt: event.createdAt || timestamp, kind: 'dev' })
      const baseSession = existingSession ?? fresh!.session
      const isStreaming = event.isStreaming ?? baseSession.isStreaming
      const nextSession: ChatSession = {
        ...baseSession,
        title: event.title,
        updatedAt: timestamp,
        messages: ensureGatewayTaskMessage(baseSession.messages, event),
        isStreaming,
        runtime: isStreaming
          ? {
              ...baseSession.runtime,
              status: 'running',
              teamPhase: baseSession.runtime.teamPhase ?? 'creating-task',
              lastRunStartedAt: baseSession.runtime.lastRunStartedAt ?? timestamp,
              lastRunFinishedAt: null,
              lastError: null,
            }
          : baseSession.runtime,
      }
      const sessions = [
        nextSession,
        ...prev.sessions.filter((session) => session.id !== baseSession.id),
      ]
      const folders = existingFolder
        ? prev.folders.map((folder) =>
            folder.id === event.sessionId
              ? { ...folder, title: event.title, updatedAt: timestamp }
              : folder
          )
        : [fresh!.folder, ...prev.folders]

      return {
        ...prev,
        folders,
        sessions: sortSessions(sessions),
        activeFolderId: isFalse(event.activate) ? prev.activeFolderId : event.sessionId,
      }
    })
    bumpChatConversationVersion()
    timers.after(0, () => flushSessionCache(event.sessionId), {
      label: 'flush-session-cache',
    })
  })

  useEffect(() => {
    if (!isDiskSessionHydrated) return

    return rendererIpc.chat.onDevSessionUpsert(upsertGatewayDevSession)
  }, [isDiskSessionHydrated, upsertGatewayDevSession])

  useEffect(() => {
    if (!isDiskSessionHydrated) return

    return rendererIpc.chat.onHookSendTask(handleHookSendTask)
  }, [handleHookSendTask, isDiskSessionHydrated])

  useEffect(() => {
    if (!isDiskSessionHydrated) return
    return rendererIpc.chat.onHookProvideGuidance(handleHookProvideGuidance)
  }, [handleHookProvideGuidance, isDiskSessionHydrated])
}
