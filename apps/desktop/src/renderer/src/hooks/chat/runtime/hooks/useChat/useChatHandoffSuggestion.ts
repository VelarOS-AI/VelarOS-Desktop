/**
 * 会话转交（handoff）建议控制器（从 useChat 拆出）。
 *
 * 职责：
 *  1. 布防看门 effect：只在会话空闲（run 结束）时读 main 进程治理器推来的转交信号
 *     （流事件 `governance.handoffArmed`），满足则布防一张渲染层自有的 UserActionCard 到
 *     stickyDockItems（不进消息流、不触发模型）。判据不在这里算——渲染层只决定布防节奏。
 *  2. 解析端口：卡片经 `handoffSuggestionResolvePort`（typed kind + onResolve 正路）回传批准/拒绝——
 *     - 批准：辅助模型生成续跑简报 → 最佳努力写记忆 → 在同空间新建 folder+成员会话 →
 *       写转交种子（autorun）→ 旧会话标记 handed-off；
 *     - 拒绝：置 snoozed，冷却后（再累积若干代压缩且仍降级）才重弹。
 *
 * 触发时机严格遵循「不在执行中，只在收尾/空闲时」：看门跳过一切 busy 会话。
 */
import { useEffect } from 'react'
import type {
  AppLocale,
  StreamContextGovernanceState,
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
import { isChatSessionBusy } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import {
  getChatState,
  updateChatSession,
  useChatStore,
} from '@hooks/chat/runtime/models/chatStore'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { getActiveSession } from '@hooks/chat/state/session/chatSessionState'
import { useLatest, useMemoizedFn } from '@hooks/generic'
import { translateMessage } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  buildHandoffTranscript,
  HandoffSuggestionCardIdPrefix,
  shouldArmHandoffSuggestion,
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

/**
 * 本会话最近一次流事件带来的治理状态。
 *
 * 缺席（会话还没跑过、或编译器当时没持有治理会话）返回 undefined，而不是伪造一个
 * `handoffArmed:false`——布防看门必须能分清"没信号"和"信号说别布防"。
 */
function readGovernanceState(
  session: ChatSession
): LooseOptional<StreamContextGovernanceState> {
  return session.runtime.lastContextUsageEstimate?.governance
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
  if (!session || isEngineSession(session)) return false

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
      // 去掉可能残留的旧转交卡，避免堆叠。身份读 kind，不嗅 id 前缀。
      stickyDockItems: [
        ...current.runtime.stickyDockItems.filter((item) => item.kind !== 'handoff-suggestion'),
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
  const sessions = useChatStore((state) => state.chat.sessions)

  // 降级看门：仅评估空闲、压缩已结算的会话；满足条件则布防一张 sticky 卡片。
  useEffect(() => {
    for (const session of sessions) {
      // 外部引擎自管上下文与压缩；即使调试态残留了治理信号也禁止进入 Solo handoff。
      if (isEngineSession(session)) continue
      if (isChatSessionBusy(session)) continue
      if (session.runtime.status === 'running') continue

      const handoff = session.runtime.handoffSuggestion
      const governance = readGovernanceState(session)
      if (!shouldArmHandoffSuggestion(handoff, governance)) continue

      // 卡 id 带 epoch 号：同一代治理只弹一张，换代才是新卡（去重与"重弹"同一把尺子）。
      const cardId = `${HandoffSuggestionCardIdPrefix}${session.id}:${governance!.epoch}`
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
              governanceEpoch: governance!.epoch,
              armedCardId: cardId,
              updatedAt: Date.now(),
            },
            stickyDockItems: [
              ...current.runtime.stickyDockItems,
              { kind: 'handoff-suggestion', id: cardId, createdAt: card.createdAt, card },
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
          snoozedAtEpoch: current.runtime.handoffSuggestion.governanceEpoch,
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
        stickyDockItems: current.runtime.stickyDockItems.filter(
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

    removeHandoffStickyItem(request.sessionId, request.cardId)
    void approveHandoff(request.sessionId)
  })

  useEffect(() => handoffSuggestionResolvePort.register(handleResolve), [handleResolve])
}
