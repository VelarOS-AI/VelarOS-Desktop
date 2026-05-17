import { useCallback } from 'react'

import type {
  AgentDeveloperContext, AppLocale, ChatPromptFeatureId, CodingOrchestratorMode, } from '@shared/types'
import { useLatest } from '@hooks/generic'
import { buildComposerMessage } from '@utils/chat/chatComposer.utils'

import type { ChatComposerSubmission } from '../runtime/models/chatTypes'

interface SubmitComposerDraftInput {
  files: readonly File[]
  input: string
  isGuidance?: boolean
  orchestratorMode: CodingOrchestratorMode
  promptFeatures: ChatPromptFeatureId[]
  selectedSkillIds: readonly string[]
  workbenchActionRunId: Nullable<string>
  developerContext?: LooseOptional<AgentDeveloperContext>
}

interface UseChatComposerSubmissionOptions {
  clearPreflightNotice: () => void
  locale: AppLocale
  onWorkbenchActionDispatched: (actionRunId: string) => void
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
  validateBeforeSend: () => Promise<boolean>
}

interface UseChatComposerSubmissionReturn {
  submitAwaitingInput: (answer: string) => Promise<void>
  submitComposerDraft: (draft: SubmitComposerDraftInput) => Promise<boolean>
}

export function useChatComposerSubmission({
  clearPreflightNotice,
  locale,
  onWorkbenchActionDispatched,
  sendMessage,
  validateBeforeSend,
}: UseChatComposerSubmissionOptions): UseChatComposerSubmissionReturn {
  const clearPreflightNoticeLatest = useLatest(clearPreflightNotice)
  const onWorkbenchActionDispatchedLatest = useLatest(onWorkbenchActionDispatched)
  const sendMessageLatest = useLatest(sendMessage)
  const validateBeforeSendLatest = useLatest(validateBeforeSend)

  const submitComposerDraft = useCallback(
    async ({
      input,
      files,
      isGuidance = false,
      orchestratorMode,
      promptFeatures,
      selectedSkillIds,
      workbenchActionRunId,
      developerContext,
    }: SubmitComposerDraftInput): Promise<boolean> => {
      const submission = {
        ...(await buildComposerMessage(input, [...files], locale)),
        orchestratorMode,
        promptFeatures,
        selectedSkillIds: [...selectedSkillIds],
        developerContext: (isPresent(developerContext) ? developerContext : null),
        isGuidance,
      }
      if (
        submission.displayText.isBlank &&
        submission.attachments.isEmpty &&
        submission.serialized.textBlocks.isEmpty
      ) {
        return false
      }

      const canProceed = await validateBeforeSendLatest.current()
      if (!canProceed) {
        return false
      }

      clearPreflightNoticeLatest.current()
      await sendMessageLatest.current(submission)
      if (workbenchActionRunId) {
        onWorkbenchActionDispatchedLatest.current(workbenchActionRunId)
      }

      return true
    },
    [locale]
  )

  const submitAwaitingInput = useCallback(
    async (answer: string): Promise<void> => {
      const submission = await buildComposerMessage(answer, [], locale)

      clearPreflightNoticeLatest.current()
      await sendMessageLatest.current(submission)
    },
    [locale]
  )

  return {
    submitAwaitingInput,
    submitComposerDraft,
  }
}
