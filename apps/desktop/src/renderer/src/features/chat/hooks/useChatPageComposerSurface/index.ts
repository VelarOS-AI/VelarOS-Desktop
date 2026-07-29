/**
 * 聊天组合器表面依赖树：
 *
 *   useChatPageComposerSurface
 *   ├─ useChatPageComposerDraftQueueSubmission  → 草稿、队列、提交和桥接
 *   └─ buildChatPageComposerControl             → 将接线映射为组合器控制对象
 */

import { useMemo } from 'react'
import { readStringScalar } from '@utils'
import type { BrowserElementSelection } from '@velaros-ai/browser/core/contracts'
import { toOptional } from '@velaros-ai/core'
import type { ChatPromptFeatureId, UserActionCardResult } from '@velaros-ai/core/types'
import type { ChatComposerControl } from '@velaros-ai/ui/conversation/composer'

import { useAppResourcePluginAvailabilitySnapshot } from '@hooks/app/useAppResourcePluginAvailability'
import type { QueuedComposerDraft } from '@hooks/chat/composer/useQueuedComposerDrafts'
import type { ChatMessage } from '@hooks/chat/runtime/models/chatTypes'
import { useChatTurnContext } from '@hooks/chat/turncontext/useChatTurnContext'
import { useMemoizedFn } from '@hooks/generic'
import { rendererIpc } from '@/ipc'
import { getUnavailableDesktopPromptFeaturesForScope } from '@/runtime/conversation/desktopPromptFeaturePolicy'

import { type ChatSuggestionsState, useChatSuggestions } from '../useChatSuggestions'

import { buildChatPageComposerControl } from './buildChatPageComposerControl'
import type { UseChatPageComposerSurfaceParams } from './composerSurfaceParams'
import { useChatPageComposerDraftQueueSubmission } from './useChatPageComposerDraftQueueSubmission'

export {
  type ChatComposerCapabilities,
  FullChatComposerCapabilities,
} from './buildChatPageComposerControl'
export type { UseChatPageComposerSurfaceParams } from './composerSurfaceParams'

export interface UseChatPageComposerSurfaceReturn {
  addBrowserElementSelection: (selection: BrowserElementSelection) => void
  clearBrowserElementSelections: () => void
  control: ChatComposerControl
  planModePreflightCard: ReturnType<
    typeof useChatPageComposerDraftQueueSubmission
  >['planModePreflightCard']
  preflightDecisionMessages: ReturnType<
    typeof useChatPageComposerDraftQueueSubmission
  >['preflightDecisionMessages']
  continueGoal: (input: string) => Promise<boolean>
  queuedDrafts: QueuedComposerDraft[]
  restoreMessageToInput: (message: Nullable<ChatMessage>) => Promise<void>
  resolvePlanModePreflightCard: (result: UserActionCardResult) => void
  submitAwaitingInput: (answer: string) => Promise<void>
  suggestions: ChatSuggestionsState & {
    applyLandingSuggestion: (id: string) => void
  }
}

export function useChatPageComposerSurface(
  params: UseChatPageComposerSurfaceParams
): UseChatPageComposerSurfaceReturn {
  const wiring = useChatPageComposerDraftQueueSubmission(params)
  const composerWorkspaceSpace = params.composerWorkspaceSpace ?? params.currentSession.space
  // 提示特性可用性收敛到装配层单源（pass-5：ChatInput 不再自读插件快照/空间枚举）：空间不支持的特性
  // ∪ 未装 computeruse 的 computer-use；连同 whisper 可用性 / 解析态一并算好，经 features 能力位传入包件壳。
  const appResourcePlugins = useAppResourcePluginAvailabilitySnapshot()
  const unavailablePromptFeatures = useMemo(() => {
    const unavailable = new Set<ChatPromptFeatureId>(
      getUnavailableDesktopPromptFeaturesForScope(composerWorkspaceSpace)
    )
    if (!appResourcePlugins.availableIds.has('computeruse')) unavailable.add('computer-use')
    return [...unavailable]
  }, [appResourcePlugins.availableIds, composerWorkspaceSpace])
  const suggestions = useChatSuggestions({
    currentSession: params.currentSession,
    locale: params.locale,
    messages: params.messages,
    runtime: params.runtime,
    isStreaming: params.isStreaming,
  })
  const applyLandingSuggestion = useMemoizedFn((id: string): void => {
    const suggestion = suggestions.landing.find((item) => item.id === id)
    if (!suggestion) return
    wiring.composerDraft.replaceWithPrompt(suggestion.prompt)
  })
  // 环境回合上下文：事件驱动快照 → composer chips；用户删掉的 delta 从展示与冻结中排除。
  const turnContextSnapshot = useChatTurnContext(params.currentSession.id, composerWorkspaceSpace)
  const dismissedTurnContextDeltaIds = new Set(
    wiring.composerDraft.draft.dismissedTurnContextDeltaIds
  )
  const turnContextDeltas = (turnContextSnapshot?.deltas ?? []).filter(
    (delta) => !dismissedTurnContextDeltaIds.has(delta.id)
  )
  const openAttachedFile = (file: File): void => {
    const filePath = readStringScalar((file as File & { path?: unknown }).path)?.trim()
    if (!filePath) return

    void rendererIpc.workspace.openPath(params.currentSession.id, filePath)
  }

  const baseControl = buildChatPageComposerControl({
    capabilities: params.composerCapabilities,
    lockedPromptFeatures: params.lockedPromptFeatures,
    manualTestPrompts: params.manualTestPrompts,
    onOpenFile: openAttachedFile,
    onOpenSkillDetail: params.onOpenSkillDetail,
    placeholder: params.placeholder,
    followUpSuggestions: suggestions.followUp,
    selectedFollowUpSuggestionId: toOptional(suggestions.selectedFollowUpId),
    onSelectFollowUpSuggestion: suggestions.selectFollowUp,
    runtime: params.runtime,
    stopStreaming: params.stopStreaming,
    turnContextDeltas,
    promptFeatureAvailability: {
      unavailablePromptFeatures,
      resourceAvailabilityResolved: appResourcePlugins.resolved,
      localWhisperAvailable: appResourcePlugins.availableIds.has('whisper'),
    },
    wiring,
  })
  const control = baseControl

  return {
    addBrowserElementSelection: wiring.composerDraft.addBrowserElementSelection,
    clearBrowserElementSelections: wiring.composerDraft.clearBrowserElementSelections,
    control,
    planModePreflightCard: wiring.planModePreflightCard,
    preflightDecisionMessages: wiring.preflightDecisionMessages,
    continueGoal: wiring.continueGoal,
    queuedDrafts: wiring.queuedDrafts,
    restoreMessageToInput: wiring.restoreMessageToInput,
    resolvePlanModePreflightCard: wiring.resolvePlanModePreflightCard,
    submitAwaitingInput: wiring.submitAwaitingInput,
    suggestions: {
      ...suggestions,
      applyLandingSuggestion,
    },
  }
}
