import { useCallback } from 'react'

import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  AppLocale,
  ChatPromptFeatureId,
  CodingOrchestratorMode,
  RunProfileSelectionId,
  ToolSurfaceProfileId,
} from '@shared/types'
import { useLatest } from '@hooks/generic'
import { buildComposerMessage } from '@utils/chat/chatComposer.utils'
import {
  formatChatComposerLimitViolation,
  getChatComposerDraftLimitViolation,
} from '@utils/chat/chatComposerLimits'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { translateMessage } from '@/i18n'

import type { ChatComposerSubmission } from '../runtime/models/chatTypes'

interface SubmitComposerDraftInput {
  files: readonly File[]
  input: string
  isGuidance?: boolean
  orchestratorMode: CodingOrchestratorMode
  promptFeatures: ChatPromptFeatureId[]
  runProfile: RunProfileSelectionId
  selectedSkillIds: readonly string[]
  toolSurfaceProfile: ToolSurfaceProfileId
  workbenchActionRunId: Nullable<string>
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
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
  const message = useGlobalMessage()
  const messageLatest = useLatest(message)
  const onWorkbenchActionDispatchedLatest = useLatest(onWorkbenchActionDispatched)
  const sendMessageLatest = useLatest(sendMessage)
  const validateBeforeSendLatest = useLatest(validateBeforeSend)

  const showLimitViolation = useCallback(
    (message: string): void => {
      messageLatest.current.warning({
        title: translateMessage(locale, 'chat.composerLimitTitle'),
        description: message,
      })
    },
    [locale, messageLatest]
  )

  const submitComposerDraft = useCallback(
    async ({
      input,
      files,
      isGuidance = false,
      orchestratorMode,
      promptFeatures,
      runProfile,
      selectedSkillIds,
      toolSurfaceProfile,
      workbenchActionRunId,
      agentSurfaceId,
      developerContext,
    }: SubmitComposerDraftInput): Promise<boolean> => {
      const violation = getChatComposerDraftLimitViolation({
        input,
        files,
      })
      if (violation) {
        showLimitViolation(
          formatChatComposerLimitViolation(violation, (key, params) =>
            translateMessage(locale, key, params)
          )
        )
        return false
      }

      const submission = {
        ...(await buildComposerMessage(input, [...files], locale)),
        orchestratorMode,
        promptFeatures,
        runProfile,
        selectedSkillIds: [...selectedSkillIds],
        toolSurfaceProfile,
        agentSurfaceId: toNullable(agentSurfaceId),
        developerContext: toNullable(developerContext),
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
    [locale, showLimitViolation]
  )

  const submitAwaitingInput = useCallback(
    async (answer: string): Promise<void> => {
      const violation = getChatComposerDraftLimitViolation({
        input: answer,
        files: [],
      })
      if (violation) {
        showLimitViolation(
          formatChatComposerLimitViolation(violation, (key, params) =>
            translateMessage(locale, key, params)
          )
        )
        return
      }

      const submission = await buildComposerMessage(answer, [], locale)

      clearPreflightNoticeLatest.current()
      await sendMessageLatest.current(submission)
    },
    [locale, showLimitViolation]
  )

  return {
    submitAwaitingInput,
    submitComposerDraft,
  }
}
