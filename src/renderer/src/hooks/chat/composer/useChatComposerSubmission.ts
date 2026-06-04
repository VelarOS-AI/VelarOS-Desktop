import { useCallback } from 'react'

import { getRunProfileSelectionDefaults } from '@shared/constants/runProfiles'
import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  AppLocale,
  BrowserControlMode,
  BrowserElementSelection,
  BrowserElementSelectionStep,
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
  browserControlMode: BrowserControlMode
  browserElementSelections: readonly BrowserElementSelection[]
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
  resolvePromptFeaturesBeforeSend?: (input: {
    input: string
    promptFeatures: ChatPromptFeatureId[]
  }) => Promise<ChatPromptFeatureId[]>
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
  validateBeforeSend: () => Promise<boolean>
}

interface UseChatComposerSubmissionReturn {
  submitAwaitingInput: (answer: string) => Promise<void>
  submitComposerDraft: (draft: SubmitComposerDraftInput) => Promise<boolean>
}

function formatBrowserElementAttributeSummary(attributes: Record<string, string>): string {
  return Object.entries(attributes)
    .filter(([key]) =>
      ['id', 'name', 'type', 'role', 'aria-label', 'data-testid', 'placeholder'].includes(key)
    )
    .map(([key, value]) => `${key}="${value}"`)
    .join(' ')
}

function formatBrowserElementAction(action: BrowserElementSelectionStep['action']): string {
  return action === 'click' ? 'click(real page action)' : 'select(pointer only)'
}

function formatBrowserElementSnapshot(
  selection: BrowserElementSelection | BrowserElementSelectionStep
): string[] {
  const attributes = formatBrowserElementAttributeSummary(selection.attributes)

  return [
    selection.label,
    `tag=${selection.tagName}`,
    selection.role ? `role=${selection.role}` : null,
    selection.selector ? `selector=${selection.selector}` : null,
    selection.text ? `text="${selection.text.truncate(240)}"` : null,
    attributes ? `attrs=${attributes}` : null,
    `rect=${selection.rect.x},${selection.rect.y},${selection.rect.width}x${selection.rect.height}`,
    `center=${selection.rect.centerX},${selection.rect.centerY}`,
    `viewport=${selection.viewportWidth}x${selection.viewportHeight}`,
    `url=${selection.url}`,
  ].filter((part): part is string => !!part)
}

function formatBrowserElementSelectionsForPrompt(
  selections: readonly BrowserElementSelection[]
): string {
  if (selections.isEmpty) {
    return ''
  }

  const lines = selections.map((selection, index) => {
    const parts = [`${index + 1}. current=${formatBrowserElementSnapshot(selection).join('\n   ')}`]
    const chain = selection.interactionSteps ?? []

    if (!chain.isEmpty) {
      parts.push(
        'interaction_chain:',
        ...chain.map((step) =>
          [
            `   ${step.sequence}. action=${formatBrowserElementAction(step.action)}`,
            ...formatBrowserElementSnapshot(step).map((part) => `      ${part}`),
          ].join('\n')
        )
      )
    }

    return parts.join('\n   ')
  })

  return [
    '用户在当前浏览器页面手动选择了元素，请优先结合它们理解本轮意图。interaction_chain 是用户在拾取模式里的完整链路；select 表示只选取不触发页面，click(real page action) 表示用户按组合键触发了页面真实点击，后续元素可能已经消失但仍应按链路理解和复现：',
    ...lines,
  ].join('\n')
}

function buildBrowserElementDisplayFallback(selections: readonly BrowserElementSelection[]): string {
  if (selections.isEmpty) {
    return ''
  }

  return `已选择页面元素：${selections.map((selection) => selection.label).join('、').truncate(120)}`
}

export function useChatComposerSubmission({
  clearPreflightNotice,
  locale,
  onWorkbenchActionDispatched,
  resolvePromptFeaturesBeforeSend,
  sendMessage,
  validateBeforeSend,
}: UseChatComposerSubmissionOptions): UseChatComposerSubmissionReturn {
  const clearPreflightNoticeLatest = useLatest(clearPreflightNotice)
  const message = useGlobalMessage()
  const messageLatest = useLatest(message)
  const onWorkbenchActionDispatchedLatest = useLatest(onWorkbenchActionDispatched)
  const resolvePromptFeaturesBeforeSendLatest = useLatest(resolvePromptFeaturesBeforeSend)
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
      browserControlMode,
      browserElementSelections,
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

      const baseSubmission = await buildComposerMessage(input, [...files], locale)
      const browserElementContext = formatBrowserElementSelectionsForPrompt(browserElementSelections)
      const runProfileDefaults = getRunProfileSelectionDefaults(runProfile)
      const submission = {
        ...baseSubmission,
        displayText: baseSubmission.displayText,
        summary: baseSubmission.summary.isBlank
          ? buildBrowserElementDisplayFallback(browserElementSelections)
          : baseSubmission.summary,
        browserElementSelections: optionalWhenLazy(!browserElementSelections.isEmpty, () => [...browserElementSelections!]),
        serialized: {
          ...baseSubmission.serialized,
          textBlocks: browserElementContext
            ? [...baseSubmission.serialized.textBlocks, browserElementContext]
            : baseSubmission.serialized.textBlocks,
        },
        orchestratorMode,
        promptFeatures,
        runProfile,
        selectedSkillIds: [...selectedSkillIds],
        toolSurfaceProfile: runProfileDefaults?.toolSurfaceProfile ?? toolSurfaceProfile,
        agentSurfaceId: toNullable(agentSurfaceId),
        developerContext: toNullable(developerContext),
        isGuidance,
        browserControlMode,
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

      const resolvedPromptFeatures =
        (await resolvePromptFeaturesBeforeSendLatest.current?.({
          input,
          promptFeatures,
        })) ?? promptFeatures

      clearPreflightNoticeLatest.current()
      await sendMessageLatest.current({
        ...submission,
        promptFeatures: resolvedPromptFeatures,
      })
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
