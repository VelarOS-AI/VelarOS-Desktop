/**
 * 聊天组合器表面依赖树：
 *
 *   useChatPageComposerSurface
 *   ├─ useChatPageComposerDraftQueueSubmission  → 草稿、队列、提交和桥接
 *   └─ buildChatPageComposerControl             → 将接线映射为组合器控制对象
 */

import type { UserActionCardResult } from '@velaros/ipc/protocol'
import { useMemoizedFn } from 'ahooks'

import type { BrowserElementSelection } from '@velaros-ai/capabilities/browser/contracts'
import type { ChatComposerControl } from '@velaros-ai/ui/conversation/composer'
import { toOptional } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { resolveComposerFilePath } from '@/hooks/chat/composer/composerPersistence'
import type { QueuedComposerDraft } from '@/hooks/chat/composer/useQueuedComposerDrafts'
import { translateMessage } from '@/i18n/core/i18n.shared'
import { rendererIpc } from '@/ipc'
import { mergeChatComposerFiles } from '@/utils/chat/chatComposer.utils'
import {
  formatChatComposerLimitViolation,
  getChatComposerDraftLimitViolation,
} from '@/utils/chat/chatComposerLimits'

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
  resolvePreflightUserActionCard: (result: UserActionCardResult) => void
  suggestions: ChatSuggestionsState & {
    applyLandingSuggestion: (id: string) => void
  }
}

export function useChatPageComposerSurface(
  params: UseChatPageComposerSurfaceParams
): UseChatPageComposerSurfaceReturn {
  const wiring = useChatPageComposerDraftQueueSubmission(params)

  const { draft } = wiring.composerDraft
  const suggestions = useChatSuggestions({
    nextStepStarted: Boolean(
      draft.input ||
        draft.files.length ||
        draft.virtualPasteReferences.length ||
        draft.browserElementSelections.length ||
        wiring.queuedDrafts.length ||
        params.queuedMessages.length ||
        wiring.isPreflightPending
    ),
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
    const filePath = resolveComposerFilePath(file).trim()
    if (!filePath) return

    void rendererIpc.system.openPath(params.currentSession.id, filePath)
  }

  const control = buildChatPageComposerControl({
    onOpenFile: openAttachedFile,
    placeholder: params.placeholder,
    readOnly: Boolean(params.currentSession.corrupted),
    followUpSuggestions: suggestions.followUp,
    selectedFollowUpSuggestionId: toOptional(suggestions.selectedFollowUpId),
    onSelectFollowUpSuggestion: suggestions.selectFollowUp,
    runtime: params.runtime,
    stopStreaming: params.stopStreaming,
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
    resolvePreflightUserActionCard: wiring.resolvePreflightUserActionCard,
    suggestions: {
      ...suggestions,
      applyLandingSuggestion,
    },
  }
}
