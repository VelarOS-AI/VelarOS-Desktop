/**
 * 会话转交（handoff）建议控制器（从 useChat 拆出）。
 *
 * 职责：
 * 常规治理完全静默：main 进程可以继续记录 `governance.handoffArmed` 供诊断，但不再自动向用户
 * 插入转交卡。只有模型显式调用 `context:handoff`（或开发调试入口）才会布防：
 *  1. 卡片经 `handoffSuggestionResolvePort`（typed kind + onResolve 正路）回传批准/拒绝——
 *     - 批准：辅助模型生成续跑简报 → 最佳努力写记忆 → 在同空间新建 folder+成员会话 →
 *       写转交种子（autorun）→ 旧会话标记 handed-off；
 *     - 拒绝：置 snoozed，本会话不再重弹。
 *
 * 这样上下文压力由后台驻留、召回和升温闭环消化，不把治理责任推给用户。
 */
import { useEffect } from 'react'
import type {
  AppLocale,
  UserActionCard,
} from '@velaros-ai/agent/protocol'
import { isConversationTurnInputMessage } from '@velaros-ai/agent/protocol'
import { isBlank, isNonBlankString, Log, toNullable, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'

import { resolveMemberExecutionBinding } from '@shared/chat/folderExecutionBinding'
import { isRootBoundSpace } from '@components/business/workspace/workspaceSpaceDescriptors'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import type { UseChatSessionActionsReturn } from '@hooks/chat/runtime/hooks/useChatSessionActions'
import {
  getChatState,
  updateChatSession,
} from '@hooks/chat/runtime/models/chatStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { getActiveSession } from '@hooks/chat/state/session/chatSessionState'
import { useLatest, useMemoizedFn } from '@hooks/generic'
import { translateMessage } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  buildHandoffTranscript,
  decideExplicitHandoffArm,
  HandoffSuggestionCardIdPrefix,
} from './handoffSuggestion.pure'
import {
  handoffSuggestionResolvePort,
  type HandoffSuggestionResolveRequest,
} from './handoffSuggestionResolvePort'
import { writeSessionHandoffSeed } from './sessionHandoffStore'

const log = Log.tag('use-chat-handoff-suggestion')

function isEngineSession(session: ChatSession): boolean {
  const folder = getChatState().folders.find((entry) => entry.id === session.folderId)
  // 成员级判断：同一个 folder 里可以有的工作区归外部 agent、有的归 Velar。
  return !!folder && !!resolveMemberExecutionBinding(folder, session.id)
}

interface UseChatHandoffSuggestionOptions {
  locale: AppLocale
  sessionActions: UseChatSessionActionsReturn
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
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
 * 调试入口：直接在当前活跃会话布防一张转交建议卡（走正常批准/拒绝链路）。
 * 供调试面板按钮调用，方便在不真实压缩多代的情况下验证整条转交流程。返回是否成功布防。
 */
export function forceArmHandoffSuggestionForActiveSession(locale: AppLocale): boolean {
  const session = toNullable(getActiveSession(getChatState()))
  if (!session) return false
  return forceArmHandoffSuggestionForSession(session.id, locale)
}

/**
 * 按 sessionId 显式布防：`context:handoff` 和开发 hook 共用此入口。
 * 已布防时幂等返回；用户拒绝或已交接后不再打扰该会话。
 */
export function forceArmHandoffSuggestionForSession(sessionId: string, locale: AppLocale): boolean {
  const session = toNullable(getChatState().sessions.find((entry) => entry.id === sessionId))
  if (!session || isEngineSession(session)) return false

  const handoff = session.runtime.handoffSuggestion
  const decision = decideExplicitHandoffArm(
    handoff,
    session.runtime.conversationCards.some(
      (item) => item.kind === 'handoff-suggestion' && item.id === handoff.armedCardId
    )
  )
  if (decision === 'reject') return false
  if (decision === 'reuse') return true

  const cardId = `${HandoffSuggestionCardIdPrefix}${session.id}:explicit-${Date.now()}`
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
      // 去掉可能残留的旧转交卡，避免堆叠。身份读 kind，不嗅 id 前缀。
      conversationCards: [
        ...current.runtime.conversationCards.filter((item) => item.kind !== 'handoff-suggestion'),
        { kind: 'handoff-suggestion', id: cardId, createdAt: card.createdAt, card },
      ],
    },
  }))
  return true
}

function buildDeterministicHandoffBrief(session: ChatSession, locale: AppLocale): string {
  const lastUser = [...session.messages]
    .reverse()
    .find(isConversationTurnInputMessage)
  const lastUserText =
    lastUser?.blocks
      .map((block) => (block.type === 'text' ? block.text.trim() : ''))
      .filter((text) => !isBlank(text))
      .join('\n') ?? ''
  const workspaceHint =
    session.rootPath?.trim() || session.browserSiteUrl?.trim() || ''

  if (locale === 'zh-CN') return [
      '这是从一个上下文已明显变长的会话转交过来的续跑任务，请无缝接着做。',
      workspaceHint ? `工作区：${workspaceHint}` : '',
      lastUserText ? `最近一次用户诉求：\n${lastUserText}` : '',
      '请先回顾本工作区相关记忆，确认目标与未决事项后继续推进。',
    ]
      .filter((line) => !isBlank(line))
      .join('\n\n')

  return [
    'This task is handed off from a session whose context grew too long. Continue it seamlessly.',
    workspaceHint ? `Workspace: ${workspaceHint}` : '',
    lastUserText ? `Most recent user request:\n${lastUserText}` : '',
    'Recall workspace-scoped memory first, confirm the goal and open threads, then continue.',
  ]
    .filter((line) => !isBlank(line))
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

  const removeHandoffConversationCard = useMemoizedFn((sessionId: string, cardId: string): void => {
    updateChatSession(sessionId, (current) => ({
      ...current,
      runtime: {
        ...current.runtime,
        conversationCards: current.runtime.conversationCards.filter((item) => item.id !== cardId),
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
          snoozedAtEpoch: current.runtime.handoffSuggestion.governanceEpoch,
          snoozedAtMessageCount: current.messages.length,
          updatedAt: Date.now(),
        },
        conversationCards: current.runtime.conversationCards.filter((item) => item.id !== cardId),
      },
    }))
  })

  const generateHandoffBrief = useMemoizedFn(async (session: ChatSession): Promise<string> => {
    const workspaceHint =
      session.rootPath?.trim() || session.browserSiteUrl?.trim() || undefined
    try {
      const transcript = buildHandoffTranscript(session.messages)
      if (isBlank(transcript)) return buildDeterministicHandoffBrief(session, localeRef.current)

      const response = await rendererIpc.chat.summarizeSessionForHandoff({
        sessionId: session.id,
        transcript,
        workspaceHint,
        locale: localeRef.current,
        provider: toOptional(session.selectedProvider),
        model: session.selectedModel || chatConfigRef.current.model,
      })
      const brief = Result.unwrap(response).brief.trim()
      return isBlank(brief) ? buildDeterministicHandoffBrief(session, localeRef.current) : brief
    } catch (error) {
      log.debug('续跑简报生成失败，回退到确定性模板', {
        sessionId: session.id,
        error: AppError.getMessage(error),
      })
      return buildDeterministicHandoffBrief(session, localeRef.current)
    }
  })

  const approveHandoff = useMemoizedFn(async (sourceSessionId: string): Promise<void> => {
    await ensureSessionWorkspacePayloadsHydrated(sourceSessionId).catch(() => undefined /* arch-guard:silent-catch-ok 水合是尽力而为的前置：失败时按内存态继续转交流程 */)
    const source = toNullable(
      getChatState().sessions.find((entry) => entry.id === sourceSessionId)
    )
    if (!source || isEngineSession(source)) return

    const brief = await generateHandoffBrief(source)
    const actions = sessionActionsRef.current
    const folderId = actions.startNewFolder()
    const projectRef =
      isRootBoundSpace(source.space) ? toNullable(source.rootPath?.trim()) : null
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
        conversationCards: current.runtime.conversationCards.filter(
          (item) => item.kind !== 'handoff-suggestion'
        ),
      },
    }))
  })

  const handleResolve = useMemoizedFn((request: HandoffSuggestionResolveRequest): void => {
    if (!isNonBlankString(request.sessionId) || !isNonBlankString(request.cardId)) return

    if (!request.approved) {
      snoozeHandoffSuggestion(request.sessionId, request.cardId)
      return
    }

    removeHandoffConversationCard(request.sessionId, request.cardId)
    void approveHandoff(request.sessionId)
  })

  useEffect(() => handoffSuggestionResolvePort.register(handleResolve), [handleResolve])
}
