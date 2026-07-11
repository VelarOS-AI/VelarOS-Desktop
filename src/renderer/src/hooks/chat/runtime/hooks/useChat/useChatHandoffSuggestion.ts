/**
 * 会话转交（handoff）建议控制器（从 useChat 拆出）。
 *
 * 职责：
 *  1. 降级看门 effect：只在会话空闲（run 结束）时评估「压缩收益衰减」信号，满足则布防一张
 *     渲染层自有的 UserActionCard 到 stickyDockItems（不进消息流、不触发模型）。
 *  2. 解析事件监听：卡片经 HandoffSuggestionResolveEventName 回传批准/拒绝——
 *     - 批准：辅助模型生成续跑简报 → 最佳努力写记忆 → 在同空间新建 folder+成员会话 →
 *       写转交种子（autorun）→ 旧会话标记 handed-off；
 *     - 拒绝：置 snoozed，冷却后（再累积若干代压缩且仍降级）才重弹。
 *
 * 触发时机严格遵循「不在执行中，只在收尾/空闲时」：看门跳过一切 busy / 压缩在途的会话。
 */
import { useEffect } from 'react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type { AppLocale, UserActionCard } from '@velaros/core/types'

import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import type { UseChatSessionActionsReturn } from '@hooks/chat/runtime/hooks/useChatSessionActions'
import { isChatSessionBusy } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import {
  getChatState,
  updateChatSession,
  useChatStore,
} from '@hooks/chat/runtime/models/chatStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { getActiveSession } from '@hooks/chat/state/session/chatSessionState'
import { useEventListener, useLatest, useMemoizedFn } from '@hooks/generic'
import { translateMessage } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  buildHandoffTranscript,
  HandoffSuggestionCardIdPrefix,
  type HandoffSuggestionResolveEventDetail,
  HandoffSuggestionResolveEventName,
  resolveHandoffDegradationSignal,
  shouldArmHandoffSuggestion,
} from './handoffSuggestion.pure'
import { buildSessionLineageContext } from './pure'
import { writeSessionHandoffSeed } from './sessionHandoffStore'

const log = Log.tag('use-chat-handoff-suggestion')

interface UseChatHandoffSuggestionOptions {
  locale: AppLocale
  sessionActions: UseChatSessionActionsReturn
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
}

function resolveLatestAfterPercent(session: ChatSession): number {
  // 结构性信号优先：最近一代压缩产物自身的 estimatedAfter（压缩亲手压完剩下的负担）。
  // 瞬时 lastContextUsageEstimate 被路由器/回收阶梯持续泄压（巨轮变陈旧即折叠、≥80% 即裁正文），
  // 单看它"压不下去"几乎永远不成立——真机四次实验证实（69→29/290K字→33%）。
  const structural = session.runtime.handoffSuggestion.lastCompactionAfterPercent
  if (isNumber(structural)) return structural
  const estimate = session.runtime.lastContextUsageEstimate
  if (!estimate) return 0
  return isNumber(estimate.tokenPercent) ? estimate.tokenPercent : estimate.percent
}

function isSessionCompactionSettled(session: ChatSession): boolean {
  const status = session.runtime.contextCompaction.status
  return (
    !session.runtime.isContextCompacting &&
    status !== 'compacting' &&
    status !== 'pending-after-run' &&
    status !== 'auto-armed'
  )
}

function buildHandoffSuggestionCard(locale: AppLocale, cardId: string): UserActionCard {
  return {
    id: cardId,
    title: translateMessage(locale, 'chat.handoffSuggestionTitle'),
    description: translateMessage(locale, 'chat.handoffSuggestionDescription'),
    tone: 'warning',
    icon: 'workspace',
    blocking: false,
    createdAt: Date.now(),
    actions: [
      {
        kind: 'acknowledge',
        label: translateMessage(locale, 'chat.handoffSuggestionApprove'),
        completedLabel: translateMessage(locale, 'chat.handoffSuggestionApproved'),
        icon: 'send',
        disableAfterClick: true,
      },
      {
        kind: 'reject',
        label: translateMessage(locale, 'chat.handoffSuggestionReject'),
        icon: 'reject',
        disableAfterClick: false,
      },
    ],
  }
}

/**
 * 调试入口：绕过降级判定，直接在当前活跃会话布防一张转交建议卡（走正常批准/拒绝链路）。
 * 供调试面板按钮调用，方便在不真实压缩多代的情况下验证整条转交流程。返回是否成功布防。
 */
export function forceArmHandoffSuggestionForActiveSession(locale: AppLocale): boolean {
  const session = toNullable(getActiveSession(getChatState()))
  if (!session) return false
  return forceArmHandoffSuggestionForSession(session.id, locale)
}

/** 按 sessionId 的 forceArm 变体：供 hook arm_handoff 驱动（目标会话不必是当前活跃会话）。 */
export function forceArmHandoffSuggestionForSession(sessionId: string, locale: AppLocale): boolean {
  const session = toNullable(getChatState().sessions.find((entry) => entry.id === sessionId))
  if (!session) return false

  const cardId = `${HandoffSuggestionCardIdPrefix}${session.id}:debug-${Date.now()}`
  const card = buildHandoffSuggestionCard(locale, cardId)
  updateChatSession(session.id, (current) => ({
    ...current,
    runtime: {
      ...current.runtime,
      handoffSuggestion: {
        ...current.runtime.handoffSuggestion,
        status: 'armed',
        armedCardId: cardId,
        updatedAt: Date.now(),
      },
      // 去掉可能残留的旧转交卡，避免堆叠。
      stickyDockItems: [
        ...current.runtime.stickyDockItems.filter(
          (item) => !item.id.startsWith(HandoffSuggestionCardIdPrefix)
        ),
        { kind: 'user-action-card', id: cardId, createdAt: card.createdAt, card },
      ],
    },
  }))
  return true
}

function buildDeterministicHandoffBrief(session: ChatSession, locale: AppLocale): string {
  const lastUser = [...session.messages]
    .reverse()
    .find((message) => message.role === 'user')
  const lastUserText =
    lastUser?.blocks
      .map((block) => (block.type === 'text' ? block.text.trim() : ''))
      .filter((text) => !text.isBlank)
      .join('\n') ?? ''
  const workspaceHint =
    session.rootPath?.trim() || session.browserSiteUrl?.trim() || ''

  if (locale === 'zh-CN') return [
      '这是从一个上下文已明显变长的会话转交过来的续跑任务，请无缝接着做。',
      workspaceHint ? `工作区：${workspaceHint}` : '',
      lastUserText ? `最近一次用户诉求：\n${lastUserText}` : '',
      '请先回顾本工作区相关记忆，确认目标与未决事项后继续推进。',
    ]
      .filter((line) => !line.isBlank)
      .join('\n\n')

  return [
    'This task is handed off from a session whose context grew too long. Continue it seamlessly.',
    workspaceHint ? `Workspace: ${workspaceHint}` : '',
    lastUserText ? `Most recent user request:\n${lastUserText}` : '',
    'Recall workspace-scoped memory first, confirm the goal and open threads, then continue.',
  ]
    .filter((line) => !line.isBlank)
    .join('\n\n')
}

export function useChatHandoffSuggestion({
  locale,
  sessionActions,
  ensureSessionWorkspacePayloadsHydrated,
}: UseChatHandoffSuggestionOptions): void {
  const { config: chatConfig } = useChatConfig()
  const chatConfigRef = useLatest(chatConfig)
  const localeRef = useLatest(locale)
  const sessionActionsRef = useLatest(sessionActions)
  const sessions = useChatStore((state) => state.chat.sessions)

  // 降级看门：仅评估空闲、压缩已结算的会话；满足条件则布防一张 sticky 卡片。
  useEffect(() => {
    for (const session of sessions) {
      if (session.kind === 'memory') continue
      if (isChatSessionBusy(session)) continue
      if (session.runtime.status === 'running') continue
      if (!isSessionCompactionSettled(session)) continue

      const handoff = session.runtime.handoffSuggestion
      const signal = resolveHandoffDegradationSignal(handoff, resolveLatestAfterPercent(session))
      if (!shouldArmHandoffSuggestion(handoff, signal)) continue

      const cardId = `${HandoffSuggestionCardIdPrefix}${session.id}:${signal.compactionGenerations}`
      if (handoff.armedCardId === cardId) continue

      const card = buildHandoffSuggestionCard(localeRef.current, cardId)
      updateChatSession(session.id, (current) => {
        if (current.runtime.stickyDockItems.some((item) => item.id === cardId)) return current
        return {
          ...current,
          runtime: {
            ...current.runtime,
            handoffSuggestion: {
              ...current.runtime.handoffSuggestion,
              status: 'armed',
              armedCardId: cardId,
              updatedAt: Date.now(),
            },
            stickyDockItems: [
              ...current.runtime.stickyDockItems,
              { kind: 'user-action-card', id: cardId, createdAt: card.createdAt, card },
            ],
          },
        }
      })
    }
  }, [localeRef, sessions])

  const removeHandoffStickyItem = useMemoizedFn((sessionId: string, cardId: string): void => {
    updateChatSession(sessionId, (current) => ({
      ...current,
      runtime: {
        ...current.runtime,
        stickyDockItems: current.runtime.stickyDockItems.filter((item) => item.id !== cardId),
      },
    }))
  })

  const snoozeHandoffSuggestion = useMemoizedFn((sessionId: string, cardId: string): void => {
    updateChatSession(sessionId, (current) => ({
      ...current,
      runtime: {
        ...current.runtime,
        handoffSuggestion: {
          ...current.runtime.handoffSuggestion,
          status: 'snoozed',
          armedCardId: null,
          snoozedAtGenerations: current.runtime.handoffSuggestion.compactionGenerations,
          snoozedAtMessageCount: current.messages.length,
          updatedAt: Date.now(),
        },
        stickyDockItems: current.runtime.stickyDockItems.filter((item) => item.id !== cardId),
      },
    }))
  })

  const generateHandoffBrief = useMemoizedFn(async (session: ChatSession): Promise<string> => {
    const workspaceHint =
      session.rootPath?.trim() || session.browserSiteUrl?.trim() || undefined
    try {
      const transcript = buildHandoffTranscript(session.messages)
      if (transcript.isBlank) return buildDeterministicHandoffBrief(session, localeRef.current)

      const response = await rendererIpc.chat.summarizeSessionForHandoff({
        sessionId: session.id,
        transcript,
        workspaceHint,
        locale: localeRef.current,
        provider: toNullable(session.selectedProvider) ?? undefined,
        model: session.selectedModel || chatConfigRef.current.model,
      })
      const brief = Result.unwrap(response).brief.trim()
      return brief.isBlank ? buildDeterministicHandoffBrief(session, localeRef.current) : brief
    } catch (error) {
      log.debug('续跑简报生成失败，回退到确定性模板', {
        sessionId: session.id,
        error: AppError.getMessage(error),
      })
      return buildDeterministicHandoffBrief(session, localeRef.current)
    }
  })

  // 最佳努力：把续跑简报作为一条 QA 记忆写入本工作区作用域，供新会话召回续跑。
  const writeHandoffMemory = useMemoizedFn((session: ChatSession, brief: string): void => {
    const workspaceRoot = session.workspaceSourceRoot?.trim() ?? ''
    if (workspaceRoot.isBlank) return
    const lastUser = [...session.messages].reverse().find((message) => message.role === 'user')
    const lastAssistant = [...session.messages]
      .reverse()
      .find((message) => message.role === 'assistant')
    if (!lastUser || !lastAssistant) return

    void rendererIpc.chat
      .createMemoryFromChatQaBackground({
        sessionId: session.id,
        userMessageId: lastUser.id,
        assistantMessageId: lastAssistant.id,
        question: translateMessage(localeRef.current, 'chat.handoffMemoryQuestion'),
        answer: brief,
        targetKind: 'fact',
        workspaceRoot,
        trigger: 'model',
        conversationMessageCount: session.messages.length,
        sessionLineage: buildSessionLineageContext(session),
      })
      .catch((error) => {
        log.debug('转交记忆写入失败（忽略）', {
          sessionId: session.id,
          error: AppError.getMessage(error),
        })
      })
  })

  const approveHandoff = useMemoizedFn(async (sourceSessionId: string): Promise<void> => {
    await ensureSessionWorkspacePayloadsHydrated(sourceSessionId).catch(() => undefined)
    const source = toNullable(
      getChatState().sessions.find((entry) => entry.id === sourceSessionId)
    )
    if (!source) return

    const brief = await generateHandoffBrief(source)
    writeHandoffMemory(source, brief)

    const actions = sessionActionsRef.current
    const folderId = actions.startNewFolder(source.kind)
    const projectRef =
      source.space === WorkspaceSpaceKind.Project ? toNullable(source.rootPath?.trim()) : null
    const created = await actions.addWorkspaceToFolder(folderId, source.space, {
      projectRef,
    })
    if (!created) {
      log.debug('转交新建工作区失败，撤回布防', { sourceSessionId, folderId })
      return
    }

    const newMember = toNullable(getActiveSession(getChatState()))
    if (!newMember) return

    writeSessionHandoffSeed({
      targetMemberSessionId: newMember.id,
      sourceSessionId,
      prompt: brief,
      autorun: true,
    })

    updateChatSession(sourceSessionId, (current) => ({
      ...current,
      runtime: {
        ...current.runtime,
        handoffSuggestion: {
          ...current.runtime.handoffSuggestion,
          status: 'handed-off',
          armedCardId: null,
          handedOffToFolderId: folderId,
          updatedAt: Date.now(),
        },
        stickyDockItems: current.runtime.stickyDockItems.filter(
          (item) => !item.id.startsWith(HandoffSuggestionCardIdPrefix)
        ),
      },
    }))
  })

  const handleResolveEvent = useMemoizedFn((event: Event): void => {
    const detail = (event as CustomEvent<HandoffSuggestionResolveEventDetail>).detail
    if (!detail || !isNonBlankString(detail.sessionId) || !isNonBlankString(detail.cardId)) return

    if (!detail.approved) {
      snoozeHandoffSuggestion(detail.sessionId, detail.cardId)
      return
    }

    removeHandoffStickyItem(detail.sessionId, detail.cardId)
    void approveHandoff(detail.sessionId)
  })

  useEventListener(HandoffSuggestionResolveEventName, handleResolveEvent)
}
