/**
 * Composer surface for Chat — dependency tree:
 *
 *   useChatPageComposerSurface
 *   ├─ useChatPageComposerDraftQueueSubmission  → draft / queue / submit / bridges
 *   └─ buildChatPageComposerControl             → maps wiring → ChatComposerControl
 */

import type { ChatMessage } from '@shared/types'
import type { ChatComposerControl } from '@components/chat/composer/ChatComposer'
import type { QueuedComposerDraft } from '@hooks/chat/composer/useQueuedComposerDrafts'

import { buildChatPageComposerControl } from './buildChatPageComposerControl'
import type { UseChatPageComposerSurfaceParams } from './composerSurfaceParams'
import { useChatPageComposerDraftQueueSubmission } from './useChatPageComposerDraftQueueSubmission'

export type { UseChatPageComposerSurfaceParams } from './composerSurfaceParams'

export interface UseChatPageComposerSurfaceReturn {
  control: ChatComposerControl
  queuedDrafts: QueuedComposerDraft[]
  restoreMessageToInput: (message: Nullable<ChatMessage>) => Promise<void>
  submitAwaitingInput: (answer: string) => Promise<void>
}

export function useChatPageComposerSurface(
  params: UseChatPageComposerSurfaceParams
): UseChatPageComposerSurfaceReturn {
  const wiring = useChatPageComposerDraftQueueSubmission(params)

  const control = buildChatPageComposerControl({
    manualTestPrompts: params.manualTestPrompts,
    placeholder: params.placeholder,
    stopStreaming: params.stopStreaming,
    wiring,
  })

  return {
    control,
    queuedDrafts: wiring.queuedDrafts,
    restoreMessageToInput: wiring.restoreMessageToInput,
    submitAwaitingInput: wiring.submitAwaitingInput,
  }
}
