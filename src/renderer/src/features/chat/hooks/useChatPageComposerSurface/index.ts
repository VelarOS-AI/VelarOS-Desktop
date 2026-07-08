/**
 * 聊天组合器表面依赖树：
 *
 *   useChatPageComposerSurface
 *   ├─ useChatPageComposerDraftQueueSubmission  → 草稿、队列、提交和桥接
 *   └─ buildChatPageComposerControl             → 将接线映射为组合器控制对象
 */

import { readStringScalar } from '@utils'

import type {
  BrowserElementSelection,
  ChatMessage,
  UserActionCardResult,
} from '@velaros/core/types'

import type { ChatComposerControl } from '@components/chat/composer/ChatComposer'
import type { QueuedComposerDraft } from '@hooks/chat/composer/useQueuedComposerDrafts'
import { rendererIpc } from '@/ipc'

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
}

export function useChatPageComposerSurface(
  params: UseChatPageComposerSurfaceParams
): UseChatPageComposerSurfaceReturn {
  const wiring = useChatPageComposerDraftQueueSubmission(params)
  const openAttachedFile = (file: File): void => {
    const filePath = readStringScalar((file as File & { path?: unknown }).path)?.trim()
    if (!filePath) return

    void rendererIpc.workspace.openPath(params.currentSession.id, filePath)
  }

  const control = buildChatPageComposerControl({
    capabilities: params.composerCapabilities,
    lockedPromptFeatures: params.lockedPromptFeatures,
    manualTestPrompts: params.manualTestPrompts,
    onOpenFile: openAttachedFile,
    onOpenSkillDetail: params.onOpenSkillDetail,
    placeholder: params.placeholder,
    runtime: params.runtime,
    stopStreaming: params.stopStreaming,
    wiring,
  })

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
  }
}
