/**
 * Composer surface for Chat — dependency tree:
 *
 *   useChatPageComposerSurface
 *   ├─ useChatPageComposerDraftQueueSubmission  → draft / queue / submit / bridges
 *   └─ buildChatPageComposerControl             → maps wiring → ChatComposerControl
 */

import type { BrowserElementSelection, ChatMessage, UserActionCardResult } from '@shared/types'
import type { ChatComposerControl } from '@components/chat/composer/ChatComposer'
import type { QueuedComposerDraft } from '@hooks/chat/composer/useQueuedComposerDrafts'

import { buildChatPageComposerControl } from './buildChatPageComposerControl'
import type { UseChatPageComposerSurfaceParams } from './composerSurfaceParams'
import { useChatPageComposerDraftQueueSubmission } from './useChatPageComposerDraftQueueSubmission'

export type { UseChatPageComposerSurfaceParams } from './composerSurfaceParams'

export interface UseChatPageComposerSurfaceReturn {
  addBrowserElementSelection: (selection: BrowserElementSelection) => void
  clearBrowserElementSelections: () => void
  control: ChatComposerControl
  planModePreflightCard: ReturnType<
    typeof useChatPageComposerDraftQueueSubmission
  >['planModePreflightCard']
  queuedDrafts: QueuedComposerDraft[]
  restoreMessageToInput: (message: Nullable<ChatMessage>) => Promise<void>
  resolvePlanModePreflightCard: (result: UserActionCardResult) => void
  submitAwaitingInput: (answer: string) => Promise<void>
}

export function useChatPageComposerSurface(
  params: UseChatPageComposerSurfaceParams
): UseChatPageComposerSurfaceReturn {
  const wiring = useChatPageComposerDraftQueueSubmission(params)

  const control = buildChatPageComposerControl({
    lockedPromptFeatures: params.lockedPromptFeatures,
    manualTestPrompts: params.manualTestPrompts,
    placeholder: params.placeholder,
    stopStreaming: params.stopStreaming,
    wiring,
  })

  return {
    addBrowserElementSelection: wiring.composerDraft.addBrowserElementSelection,
    clearBrowserElementSelections: wiring.composerDraft.clearBrowserElementSelections,
    control,
    planModePreflightCard: wiring.planModePreflightCard,
    queuedDrafts: wiring.queuedDrafts,
    restoreMessageToInput: wiring.restoreMessageToInput,
    resolvePlanModePreflightCard: wiring.resolvePlanModePreflightCard,
    submitAwaitingInput: wiring.submitAwaitingInput,
  }
}
