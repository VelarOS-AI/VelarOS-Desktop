/**
 * 聊天组合器表面依赖树：
 *
 *   useChatPageComposerSurface
 *   ├─ useChatPageComposerDraftQueueSubmission  → 草稿、队列、提交和桥接
 *   └─ buildChatPageComposerControl             → 将接线映射为组合器控制对象
 */

import { useMemo } from 'react'
import { isDesktopModConnected } from '@mods/identityCatalog'
import type { ChatPromptFeatureId, UserActionCardResult } from '@velaros/ipc/protocol'
import type { BrowserElementSelection } from '@velaros-ai/velaros/browser/contracts'
import { toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { readStringScalar } from '@velaros-ai/core/utils/unknownJsonRecord'
import type { ChatComposerControl } from '@velaros-ai/ui/conversation/composer'

import { getDesktopPromptFeaturesUnavailableForOwners } from '@shared/capabilities/DesktopPromptFeatures'
import { useAppResourcePluginAvailabilitySnapshot } from '@hooks/app/useAppResourcePluginAvailability'
import type { QueuedComposerDraft } from '@hooks/chat/composer/useQueuedComposerDrafts'
import type { ChatMessage } from '@hooks/chat/runtime/models/chatTypes'
import { useMemoizedFn } from '@hooks/generic'
import { mergeChatComposerFiles } from '@utils/chat/chatComposer.utils'
import {
  formatChatComposerLimitViolation,
  getChatComposerDraftLimitViolation,
} from '@utils/chat/chatComposerLimits'
import { translateMessage } from '@/i18n'
import { rendererIpc } from '@/ipc'
import { getUnavailableDesktopPromptFeaturesForScope } from '@/runtime/conversation/desktopPromptFeaturePolicy'

import { type ChatSuggestionsState, useChatSuggestions } from '../useChatSuggestions'

import { buildChatPageComposerControl } from './buildChatPageComposerControl'
import type { UseChatPageComposerSurfaceParams } from './composerSurfaceParams'
import { useChatPageComposerDraftQueueSubmission } from './useChatPageComposerDraftQueueSubmission'

export type { UseChatPageComposerSurfaceParams } from './composerSurfaceParams'

interface UseChatPageComposerSurfaceReturn {
  addBrowserElementSelection: (selection: BrowserElementSelection) => void
  attachFiles: (files: Iterable<File>) => boolean
  clearBrowserElementSelections: () => void
  control: ChatComposerControl
  preflightUserActionCard: ReturnType<
    typeof useChatPageComposerDraftQueueSubmission
  >['preflightUserActionCard']
  preflightDecisionMessages: ReturnType<
    typeof useChatPageComposerDraftQueueSubmission
  >['preflightDecisionMessages']
  continueGoal: (input: string) => Promise<boolean>
  queuedDrafts: QueuedComposerDraft[]
  restoreMessageToInput: (message: Nullable<ChatMessage>) => Promise<void>
  resolvePreflightUserActionCard: (result: UserActionCardResult) => void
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
  // ∪ owner Mod 未接回 ∪ owner 插件不可用。Computer Use 只有插件 owner，安装并启用后才
  // 注册工具和 composer 入口；系统权限仍在实际执行时 fail-closed。
  const appResourcePlugins = useAppResourcePluginAvailabilitySnapshot()
  const unavailablePromptFeatures = useMemo(() => {
    const unavailable = new Set<ChatPromptFeatureId>(
      getUnavailableDesktopPromptFeaturesForScope(composerWorkspaceSpace)
    )
    for (const feature of getDesktopPromptFeaturesUnavailableForOwners({
      isModConnected: isDesktopModConnected,
      availablePluginIds: appResourcePlugins.availableIds,
    }))
      unavailable.add(feature)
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
  const openAttachedFile = (file: File): void => {
    const filePath = readStringScalar((file as File & { path?: unknown }).path)?.trim()
    if (!filePath) return

    void rendererIpc.system.openPath(params.currentSession.id, filePath)
  }

  const control = buildChatPageComposerControl({
    lockedPromptFeatures: params.lockedPromptFeatures,
    manualTestPrompts: params.manualTestPrompts,
    onOpenFile: openAttachedFile,
    placeholder: params.placeholder,
    followUpSuggestions: suggestions.followUp,
    selectedFollowUpSuggestionId: toOptional(suggestions.selectedFollowUpId),
    onSelectFollowUpSuggestion: suggestions.selectFollowUp,
    runtime: params.runtime,
    stopStreaming: params.stopStreaming,
    promptFeatureAvailability: { unavailablePromptFeatures },
    wiring,
  })
  const attachFiles = useMemoizedFn((files: Iterable<File>): boolean => {
    const attachments = control.input.attachments
    if (!attachments.onFilesChange) return false

    const mergedFiles = mergeChatComposerFiles(attachments.files, files)
    const violation = getChatComposerDraftLimitViolation({
      input: control.input.input.value,
      files: mergedFiles,
    })
    if (violation) {
      throw new AppError(
        'VALIDATION',
        formatChatComposerLimitViolation(violation, (key, values) =>
          translateMessage(params.locale, key, values)
        )
      )
    }

    if (mergedFiles.length !== attachments.files.length) {
      attachments.onFilesChange(mergedFiles)
    }
    return true
  })
  return {
    addBrowserElementSelection: wiring.composerDraft.addBrowserElementSelection,
    attachFiles,
    clearBrowserElementSelections: wiring.composerDraft.clearBrowserElementSelections,
    control,
    preflightUserActionCard: wiring.preflightUserActionCard,
    preflightDecisionMessages: wiring.preflightDecisionMessages,
    continueGoal: wiring.continueGoal,
    queuedDrafts: wiring.queuedDrafts,
    restoreMessageToInput: wiring.restoreMessageToInput,
    resolvePreflightUserActionCard: wiring.resolvePreflightUserActionCard,
    submitAwaitingInput: wiring.submitAwaitingInput,
    suggestions: {
      ...suggestions,
      applyLandingSuggestion,
    },
  }
}
