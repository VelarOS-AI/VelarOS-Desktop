import { useCallback } from 'react'
import type { AgentDeveloperContext, AppLocale, ChatPromptFeatureId } from '@shared/types'
import type { ChatComposerSubmission } from '../runtime/models/chatTypes'
import { buildComposerMessage } from '@/utils/chat/chatComposer.utils'

interface SubmitComposerDraftInput {
  files: File[]
  input: string
  promptFeatures: ChatPromptFeatureId[]
  selectedSkillIds: string[]
  workbenchActionRunId: string | null
  developerContext?: AgentDeveloperContext | null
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
  const submitComposerDraft = useCallback(
    async ({
      input,
      files,
      promptFeatures,
      selectedSkillIds,
      workbenchActionRunId,
      developerContext,
    }: SubmitComposerDraftInput): Promise<boolean> => {
      const submission = {
        ...(await buildComposerMessage(input, files, locale)),
        promptFeatures,
        selectedSkillIds,
        developerContext: developerContext ?? null,
      }
      if (
        submission.displayText.isBlank &&
        submission.attachments.isEmpty &&
        submission.serialized.textBlocks.isEmpty
      ) {
        return false
      }

      const canProceed = await validateBeforeSend()
      if (!canProceed) {
        return false
      }

      clearPreflightNotice()
      await sendMessage(submission)
      if (workbenchActionRunId) {
        onWorkbenchActionDispatched(workbenchActionRunId)
      }

      return true
    },
    [clearPreflightNotice, locale, onWorkbenchActionDispatched, sendMessage, validateBeforeSend]
  )

  const submitAwaitingInput = useCallback(
    async (answer: string): Promise<void> => {
      const submission = await buildComposerMessage(answer, [], locale)

      clearPreflightNotice()
      await sendMessage(submission)
    },
    [clearPreflightNotice, locale, sendMessage]
  )

  return {
    submitAwaitingInput,
    submitComposerDraft,
  }
}
