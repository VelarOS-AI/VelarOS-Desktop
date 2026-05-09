import { useCallback } from 'react'
import type {
  AgentExperienceMode,
  AgentSkillConfig,
  AppLocale,
  ChatAttachmentMeta,
  ChatConfig,
  ChatMessage,
} from '@shared/types'
import { Result } from '@shared/result'
import type { ChatComposerControl } from '@/components/chat/composer/ChatComposer'
import type { ChatInputManualTestPromptOption } from '@/components/chat/composer/ChatInput'
import type {
  ChatComposerSubmission,
  ChatRuntimeState,
  ChatSession,
} from '@/hooks/chat/runtime/models/chatTypes'
import { useChatComposerDraftState } from '@/hooks/chat/composer/useChatComposerDraftState'
import { useChatComposerOptions } from '@/hooks/chat/composer/useChatComposerOptions'
import { useChatComposerSubmission } from '@/hooks/chat/composer/useChatComposerSubmission'
import {
  useQueuedComposerDrafts,
  type QueuedComposerDraft,
} from '@/hooks/chat/composer/useQueuedComposerDrafts'
import { usePromptFeaturesEnabledBridge } from '@/hooks/chat/bridges/usePromptFeaturesEnabledBridge'
import { useWidgetPromptBridge } from '@/hooks/chat/bridges/useWidgetPromptBridge'
import { useWorkbenchChatActionBridge } from '@/features/workbench/hooks/useWorkbenchChatActionBridge'
import {
  getChatMessageComposerDraftText,
  getChatMessageComposerRestorableAttachments,
} from '@/utils/chat/chatComposer.utils'
import type { ModelSelectOption } from '@/utils/model/modelOptions.utils'

interface UseChatPageComposerSurfaceOptions {
  agentExperienceMode: AgentExperienceMode
  clearPreflightNotice: () => void
  config: ChatConfig
  currentSession: ChatSession
  isModelSaving: boolean
  isStreaming: boolean
  locale: AppLocale
  manualTestPrompts?: ChatInputManualTestPromptOption[]
  messages: ChatMessage[]
  modelOptions: ModelSelectOption[]
  placeholder: string
  queuedMessages: ChatMessage[]
  runtime: ChatRuntimeState
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
  setSessionModel: (model: string, defaultModel: string) => void
  setSessionTeamStrategy: (strategy: ChatSession['teamStrategy']) => void
  skills: AgentSkillConfig[]
  stopStreaming: () => void
  validateBeforeSend: () => Promise<boolean>
}

interface UseChatPageComposerSurfaceReturn {
  control: ChatComposerControl
  queuedDrafts: QueuedComposerDraft[]
  restoreMessageToInput: (message: ChatMessage | null) => Promise<void>
  submitAwaitingInput: (answer: string) => Promise<void>
}

async function restoreAttachmentFile(
  sessionId: string,
  attachment: ChatAttachmentMeta
): Promise<File | null> {
  const path = attachment.path?.trim()

  if (!path) {
    return null
  }

  try {
    const result = Result.unwrap(
      await window.api.readLocalAttachmentFile({
        sessionId,
        path,
        name: attachment.name,
        mediaType: attachment.mediaType,
        expectedSize: attachment.size,
        expectedLastModified: attachment.lastModified,
      })
    )

    const fileBuffer = new ArrayBuffer(result.data.byteLength)
    new Uint8Array(fileBuffer).set(result.data)

    const file = new File([fileBuffer], result.name, {
      type: result.mediaType,
      lastModified: Math.round(result.lastModified),
    })

    Object.defineProperty(file, 'path', {
      configurable: true,
      value: result.path,
    })

    return file
  } catch {
    return null
  }
}

export function useChatPageComposerSurface({
  agentExperienceMode,
  clearPreflightNotice,
  config,
  currentSession,
  isModelSaving,
  isStreaming,
  locale,
  manualTestPrompts,
  messages,
  modelOptions,
  placeholder,
  queuedMessages,
  runtime,
  sendMessage,
  setSessionModel,
  setSessionTeamStrategy,
  skills,
  stopStreaming,
  validateBeforeSend,
}: UseChatPageComposerSurfaceOptions): UseChatPageComposerSurfaceReturn {
  const isAwaitingConfirmation = runtime.status === 'awaiting-confirmation'
  const isAwaitingInput = runtime.status === 'awaiting-input'
  const isAwaitingInteraction = isAwaitingConfirmation || isAwaitingInput
  const hasActiveRun = isStreaming || runtime.status === 'running'
  const hasDeferredQueuedMessages = queuedMessages.length > 0
  const canQueueComposerDraft = hasActiveRun && !isAwaitingInteraction
  const handleComposerModelChange = useCallback(
    (model: string): void => {
      setSessionModel(model, config.model)
    },
    [config.model, setSessionModel]
  )
  const composerOptions = useChatComposerOptions({
    agentExperienceMode,
    defaultModel: config.model,
    isAwaitingInteraction,
    isModelSaving,
    isStreaming,
    modelOptions,
    onModelChange: handleComposerModelChange,
    onTeamStrategyChange: setSessionTeamStrategy,
    provider: config.provider,
    selectedModel: currentSession.selectedModel,
    skills,
    teamStrategy: currentSession.teamStrategy,
  })
  const composerDraft = useChatComposerDraftState({
    enabledSkillIds: composerOptions.enabledSkillIds,
    isAwaitingInput,
  })
  const { draft } = composerDraft
  const workbenchActionBridge = useWorkbenchChatActionBridge({
    messages,
    onDraftHandoff: composerDraft.appendPrompt,
    runtime,
    sessionId: currentSession.id,
  })
  useWidgetPromptBridge({
    clearPreflightNotice,
    isAwaitingInteraction,
    locale,
    onFallbackDraft: composerDraft.replaceWithPrompt,
    sendMessage,
    validateBeforeSend,
  })
  usePromptFeaturesEnabledBridge({
    onPromptFeaturesEnabled: composerDraft.enablePromptFeatures,
    sessionId: currentSession.id,
  })
  const { submitComposerDraft, submitAwaitingInput } = useChatComposerSubmission({
    clearPreflightNotice,
    locale,
    onWorkbenchActionDispatched: workbenchActionBridge.markActionRunDispatched,
    sendMessage,
    validateBeforeSend,
  })
  const submitQueuedComposerDraft = useCallback(
    (item: QueuedComposerDraft): Promise<boolean> =>
      submitComposerDraft({
        input: item.value,
        files: item.files,
        promptFeatures: item.promptFeatures,
        selectedSkillIds: item.selectedSkillIds,
        workbenchActionRunId: item.workbenchActionRunId,
        developerContext: item.developerContext,
      }),
    [submitComposerDraft]
  )
  const queuedComposerDrafts = useQueuedComposerDrafts({
    isRunBlocked: hasActiveRun || hasDeferredQueuedMessages || isAwaitingInteraction,
    sessionId: currentSession.id,
    submitDraft: submitQueuedComposerDraft,
  })
  const queuedDrafts = queuedComposerDrafts.drafts

  const handleSend = useCallback(
    async (nextDraft?: { value?: string; files?: File[] }): Promise<void> => {
      const input = nextDraft?.value ?? draft.input
      const files = nextDraft?.files ?? draft.files

      if (input.isBlank && files.isEmpty) {
        return
      }

      if (canQueueComposerDraft) {
        queuedComposerDrafts.enqueueDraft({
          value: input,
          files,
          promptFeatures: draft.promptFeatures,
          selectedSkillIds: draft.selectedSkillIds,
          workbenchActionRunId: workbenchActionBridge.pendingActionRunId,
          developerContext: workbenchActionBridge.pendingDeveloperContext,
        })
        composerDraft.clearMessageDraft()
        workbenchActionBridge.setPendingActionRunId(null)
        workbenchActionBridge.setPendingDeveloperContext(null)
        return
      }

      const sent = await submitComposerDraft({
        input,
        files,
        promptFeatures: draft.promptFeatures,
        selectedSkillIds: draft.selectedSkillIds,
        workbenchActionRunId: workbenchActionBridge.pendingActionRunId,
        developerContext: workbenchActionBridge.pendingDeveloperContext,
      })

      if (!sent) {
        return
      }

      composerDraft.clearMessageDraft()
      workbenchActionBridge.setPendingActionRunId(null)
      workbenchActionBridge.setPendingDeveloperContext(null)
    },
    [
      canQueueComposerDraft,
      composerDraft,
      draft,
      queuedComposerDrafts,
      submitComposerDraft,
      workbenchActionBridge,
    ]
  )

  const returnQueuedComposerDraftToInput = useCallback(
    (id: string): void => {
      const item = queuedComposerDrafts.takeDraftToInput(id)
      if (!item) {
        return
      }

      composerDraft.mergeQueuedDraftToInput(item)
      if (item.workbenchActionRunId) {
        workbenchActionBridge.setPendingActionRunId(item.workbenchActionRunId)
      }
      workbenchActionBridge.setPendingDeveloperContext(item.developerContext)
    },
    [composerDraft, queuedComposerDrafts, workbenchActionBridge]
  )
  const restoreMessageToInput = useCallback(
    async (message: ChatMessage | null): Promise<void> => {
      if (!message || message.role !== 'user') {
        return
      }

      const text = getChatMessageComposerDraftText(message)
      const restorableAttachments = getChatMessageComposerRestorableAttachments(message)
      composerDraft.replaceWithPrompt(text)

      if (!restorableAttachments.length) {
        return
      }

      const restoredFiles = (
        await Promise.all(
          restorableAttachments.map((attachment) =>
            restoreAttachmentFile(currentSession.id, attachment)
          )
        )
      ).filter((file): file is File => !!file)

      if (restoredFiles.length) {
        composerDraft.setFiles(restoredFiles)
      }
    },
    [composerDraft, currentSession.id]
  )

  return {
    control: {
      input: {
        value: draft.input,
        files: draft.files,
        promptFeatures: draft.promptFeatures,
        availableSkills: composerOptions.availableSkillOptions,
        selectedSkillIds: draft.selectedSkillIds,
        manualTestPrompts,
        queuedDrafts,
        isQueueDraining: queuedComposerDrafts.isDraining,
        placeholder,
        disabled: isAwaitingInteraction,
        isStreaming,
        onValueChange: composerDraft.setInput,
        onFilesChange: isAwaitingInput ? undefined : composerDraft.setFiles,
        onPromptFeaturesChange: composerDraft.setPromptFeatures,
        onSelectedSkillIdsChange: composerDraft.setSelectedSkillIds,
        onSend: handleSend,
        onStop: stopStreaming,
        onQueuedDraftMove: queuedComposerDrafts.moveDraft,
        onQueuedDraftRemove: queuedComposerDrafts.removeDraft,
        onQueuedDraftUpdate: queuedComposerDrafts.updateDraft,
        onQueuedDraftReturnToInput: returnQueuedComposerDraftToInput,
        onQueuedDraftRunNow: queuedComposerDrafts.runDraftNow,
      },
      selector: composerOptions.selector,
    },
    queuedDrafts,
    restoreMessageToInput,
    submitAwaitingInput,
  }
}
