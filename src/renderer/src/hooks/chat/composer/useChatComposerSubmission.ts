import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  AppLocale,
  ChatPromptFeatureId,
  RunProfileSelectionId,
} from '@velaros-ai/agent/protocol'
import type { ReasoningLevel } from '@velaros-ai/agent/protocol'
import type {
  BrowserElementSelection,
  BrowserElementSelectionStep,
} from '@velaros-ai/browser/core/contracts'
import {
  isBlank,
  isEmpty,
  optionalWhenLazy,
  toNullable,
  toOptional,
  truncate,
} from '@velaros-ai/core'

import type { AgentEngineTurnOverrides } from '@velaros/ipc'

import { useLatest, useMemoizedFn } from '@hooks/generic'
import { buildComposerMessage } from '@utils/chat/chatComposer.utils'
import {
  formatChatComposerLimitViolation,
  getChatComposerDraftLimitViolation,
} from '@utils/chat/chatComposerLimits'
import type { ChatVirtualPasteReference } from '@utils/chat/chatVirtualPasteReferences'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { translateMessage } from '@/i18n'
import { resolveDroppedFilePath } from '@/ipc'

import type { ChatComposerSubmission } from '../runtime/models/chatTypes'

interface SubmitComposerDraftInput {
  files: readonly File[]
  browserElementSelections: readonly BrowserElementSelection[]
  dismissedTurnContextDeltaIds?: readonly string[]
  input: string
  isGuidance?: boolean
  runProfile: RunProfileSelectionId
  thinkingDepth: ReasoningLevel
  promptFeatures: ChatPromptFeatureId[]
  goalMode: boolean
  planMode: boolean
  /** 外部引擎会话的本轮覆盖项；Velar 执行链会话恒缺席。 */
  engineOverrides?: AgentEngineTurnOverrides
  selectedSkillIds: readonly string[]
  virtualPasteReferences: readonly ChatVirtualPasteReference[]
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  surfaceContextBlock?: LooseOptional<string>
  developerContext?: LooseOptional<AgentDeveloperContext>
}

interface UseChatComposerSubmissionOptions {
  sessionId: string
  runStartedAt: Nullable<number>
  clearPreflightNotice: () => void
  locale: AppLocale
  resolveComposerOptionsBeforeSend?: (input: {
    input: string
    promptFeatures: ChatPromptFeatureId[]
    goalMode: boolean
    planMode: boolean
  }) => Promise<{
    promptFeatures: ChatPromptFeatureId[]
    goalMode: boolean
    planMode: boolean
  }>
  sendMessage: (
    submission: ChatComposerSubmission,
    options: { sessionId: string }
  ) => Promise<boolean>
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
    selection.text ? `text="${truncate(selection.text, 240)}"` : null,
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
  if (isEmpty(selections)) return ''

  const lines = selections.map((selection, index) => {
    const parts = [`${index + 1}. current=${formatBrowserElementSnapshot(selection).join('\n   ')}`]
    const chain = selection.interactionSteps ?? []

    if (!isEmpty(chain)) {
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

function buildBrowserElementDisplayFallback(
  selections: readonly BrowserElementSelection[]
): string {
  if (isEmpty(selections)) return ''

  return `已选择页面元素：${truncate(
    selections.map((selection) => selection.label).join('、'),
    120
  )}`
}

export function createChatComposerSubmission({
  sessionId,
  runStartedAt,
  clearPreflightNotice,
  locale,
  resolveComposerOptionsBeforeSend,
  sendMessage,
  validateBeforeSend,
  getCurrentSessionId,
  getCurrentRunStartedAt,
  showLimitViolation,
  buildMessage = buildComposerMessage,
}: UseChatComposerSubmissionOptions & {
  getCurrentSessionId: () => string
  getCurrentRunStartedAt: () => Nullable<number>
  showLimitViolation: (message: string) => void
  buildMessage?: typeof buildComposerMessage
}): UseChatComposerSubmissionReturn {
  const isCurrentSession = (): boolean =>
    getCurrentSessionId() === sessionId && getCurrentRunStartedAt() === runStartedAt
  const submitComposerDraft = async ({
    input,
    files,
    browserElementSelections,
    dismissedTurnContextDeltaIds,
    isGuidance = false,
    runProfile,
    thinkingDepth,
    promptFeatures,
    goalMode,
    planMode,
    engineOverrides,
    selectedSkillIds,
    virtualPasteReferences,
    agentSurfaceId,
    surfaceContextBlock,
    developerContext,
  }: SubmitComposerDraftInput): Promise<boolean> => {
    if (!isCurrentSession()) return false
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

    const baseSubmission = await buildMessage(input, [...files], locale, virtualPasteReferences, {
      resolveFilePath: resolveDroppedFilePath,
    })
    if (!isCurrentSession()) return false
    const browserElementContext = formatBrowserElementSelectionsForPrompt(browserElementSelections)
    const submission: ChatComposerSubmission = {
      ...baseSubmission,
      displayText: baseSubmission.displayText,
      summary: isBlank(baseSubmission.summary)
        ? buildBrowserElementDisplayFallback(browserElementSelections)
        : baseSubmission.summary,
      browserElementSelections: optionalWhenLazy(!isEmpty(browserElementSelections), () => [
        ...browserElementSelections!,
      ]),
      dismissedTurnContextDeltaIds: optionalWhenLazy(
        !!dismissedTurnContextDeltaIds && !isEmpty(dismissedTurnContextDeltaIds),
        () => [...dismissedTurnContextDeltaIds!]
      ),
      serialized: {
        ...baseSubmission.serialized,
        textBlocks: [
          ...baseSubmission.serialized.textBlocks,
          ...(browserElementContext ? [browserElementContext] : []),
          ...(surfaceContextBlock?.trim() ? [surfaceContextBlock.trim()] : []),
        ],
      },
      runProfile,
      thinkingDepth,
      promptFeatures,
      goalMode,
      planMode,
      engineOverrides: toOptional(engineOverrides),
      selectedSkillIds: [...selectedSkillIds],
      agentSurfaceId: toNullable(agentSurfaceId),
      developerContext: toNullable(developerContext),
      isGuidance,
    }
    if (
      isBlank(submission.displayText) &&
      isEmpty(submission.attachments) &&
      isEmpty(submission.serialized.textBlocks)
    )
      return false

    const canProceed = await validateBeforeSend()
    if (!canProceed || !isCurrentSession()) return false

    const resolvedOptions = (await resolveComposerOptionsBeforeSend?.({
      input,
      promptFeatures,
      goalMode,
      planMode,
    })) ?? { promptFeatures, goalMode, planMode }

    if (!isCurrentSession()) return false
    clearPreflightNotice()
    return await sendMessage(
      {
        ...submission,
        promptFeatures: resolvedOptions.promptFeatures,
        goalMode: resolvedOptions.goalMode,
        planMode: resolvedOptions.planMode,
      },
      { sessionId }
    )
  }

  const submitAwaitingInput = async (answer: string): Promise<void> => {
    if (!isCurrentSession()) return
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

    const submission = await buildMessage(answer, [], locale)
    if (!isCurrentSession()) return
    clearPreflightNotice()
    await sendMessage(submission, { sessionId })
  }

  return {
    submitAwaitingInput,
    submitComposerDraft,
  }
}

export function useChatComposerSubmission(
  options: UseChatComposerSubmissionOptions
): UseChatComposerSubmissionReturn {
  const message = useGlobalMessage()
  const latest = useLatest(options)
  const actions = createChatComposerSubmission({
    ...options,
    getCurrentSessionId: () => latest.current.sessionId,
    getCurrentRunStartedAt: () => latest.current.runStartedAt,
    showLimitViolation: (description) =>
      message.warning({
        title: translateMessage(options.locale, 'chat.composerLimitTitle'),
        description,
      }),
  })
  return {
    submitComposerDraft: useMemoizedFn(actions.submitComposerDraft),
    submitAwaitingInput: useMemoizedFn(actions.submitAwaitingInput),
  }
}
