import { useEffect, useMemo } from 'react'
import type { FeatureSelection } from '@velaros/ipc'
import type { AppLocale, ReasoningLevel } from '@velaros/ipc/protocol'
import { useLatest, useMemoizedFn } from 'ahooks'

import type {
  BrowserElementSelection,
  BrowserElementSelectionStep,
} from '@velaros-ai/capabilities/browser/contracts'
import { isBlank, isEmpty, optionalWhenLazy, truncate } from '@velaros-ai/velaros/core'

import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { translateMessage } from '@/i18n/core/i18n.shared'
import { buildComposerMessage } from '@/utils/chat/chatComposer.utils'
import {
  formatChatComposerLimitViolation,
  getChatComposerDraftLimitViolation,
} from '@/utils/chat/chatComposerLimits'
import type { ChatVirtualPasteReference } from '@/utils/chat/chatVirtualPasteReferences'

import type { ChatComposerSubmission } from '../runtime/models/chatTypes'

import { resolveComposerFilePath } from './composerPersistence'

interface SubmitComposerDraftInput {
  features?: readonly FeatureSelection[]
  files: readonly File[]
  browserElementSelections: readonly BrowserElementSelection[]
  input: string
  isGuidance?: boolean
  sendWithoutGuidance?: boolean
  thinkingDepth: ReasoningLevel
  goalMode: boolean
  planMode: boolean
  virtualPasteReferences: readonly ChatVirtualPasteReference[]
}

interface UseChatComposerSubmissionOptions {
  sessionId: string
  runStartedAt: Nullable<number>
  clearPreflightNotice: () => void
  locale: AppLocale
  resolveComposerOptionsBeforeSend?: (input: {
    input: string
    goalMode: boolean
    planMode: boolean
  }) => Promise<
    Nullable<{
      goalMode: boolean
      planMode: boolean
    }>
  >
  sendMessage: (
    submission: ChatComposerSubmission,
    options: { sessionId: string }
  ) => Promise<boolean>
  validateBeforeSend: () => Promise<boolean>
}

interface UseChatComposerSubmissionReturn {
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
  isActive,
  showLimitViolation,
  buildMessage = buildComposerMessage,
}: UseChatComposerSubmissionOptions & {
  getCurrentSessionId: () => string
  getCurrentRunStartedAt: () => Nullable<number>
  isActive: () => boolean
  showLimitViolation: (message: string) => void
  buildMessage?: typeof buildComposerMessage
}): UseChatComposerSubmissionReturn {
  const isCurrentSession = (): boolean =>
    isActive() && getCurrentSessionId() === sessionId && getCurrentRunStartedAt() === runStartedAt
  const submitComposerDraft = async ({
    input,
    files,
    browserElementSelections,
    isGuidance = false,
    sendWithoutGuidance,
    thinkingDepth,
    features,
    goalMode,
    planMode,
    virtualPasteReferences,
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
      resolveFilePath: resolveComposerFilePath,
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
      serialized: {
        ...baseSubmission.serialized,
        textBlocks: [
          ...baseSubmission.serialized.textBlocks,
          ...(browserElementContext ? [browserElementContext] : []),
        ],
      },
      thinkingDepth,
      features,
      goalMode,
      planMode,
      isGuidance,
      sendWithoutGuidance,
    }
    if (
      isBlank(submission.displayText) &&
      isEmpty(submission.attachments) &&
      isEmpty(submission.serialized.textBlocks)
    )
      return false

    const canProceed = await validateBeforeSend()
    if (!canProceed || !isCurrentSession()) return false

    const resolvedOptions = resolveComposerOptionsBeforeSend
      ? await resolveComposerOptionsBeforeSend({ input, goalMode, planMode })
      : { goalMode, planMode }

    if (!resolvedOptions || !isCurrentSession()) return false
    clearPreflightNotice()
    return sendMessage(
      {
        ...submission,
        goalMode: resolvedOptions.goalMode,
        planMode: resolvedOptions.planMode,
      },
      { sessionId }
    )
  }

  return {
    submitComposerDraft,
  }
}

export function useChatComposerSubmission(
  options: UseChatComposerSubmissionOptions
): UseChatComposerSubmissionReturn {
  const message = useGlobalMessage()
  const latest = useLatest(options)
  // 同一成员切换执行、离开页面或 HMR 重挂后，旧异步准备不能继续投递。
  const submissionScope = useMemo(
    () => ({ active: true }),
    [options.sessionId, options.runStartedAt]
  )
  useEffect(() => {
    submissionScope.active = true
    return () => {
      submissionScope.active = false
    }
  }, [submissionScope])
  const actions = createChatComposerSubmission({
    ...options,
    getCurrentSessionId: () => latest.current.sessionId,
    getCurrentRunStartedAt: () => latest.current.runStartedAt,
    isActive: () => submissionScope.active,
    showLimitViolation: (description) =>
      message.warning({
        title: translateMessage(options.locale, 'chat.composerLimitTitle'),
        description,
      }),
  })
  return {
    submitComposerDraft: useMemoizedFn(actions.submitComposerDraft),
  }
}
