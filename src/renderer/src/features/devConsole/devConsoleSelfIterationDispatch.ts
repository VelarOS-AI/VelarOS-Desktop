import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { AppLocale, SelfIterationRunRecord } from '@shared/types'
import type { SetState } from '@hooks/ahooks'
import type { ChatComposerSubmission } from '@hooks/chat/runtime/models/chatTypes'
import { buildComposerMessage } from '@utils/chat/chatComposer.utils'
import type { ChatNoticeMeta } from '@utils/chat/chatStatus.utils'
import type { GlobalMessageApiRef } from '@/contexts/globalMessageRef.types'
import type { DevConsoleLocalStateSnapshot } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import { rendererIpc } from '@/ipc'

/** 派发 self-iteration 提示时所需的聊天台账钩子窄接口。 */
interface SelfIterationLedgerDispatchSlice {
  ensureRun: (objective: string) => Promise<SelfIterationRunRecord>
  refresh: () => Promise<void>
}

export interface CreateDispatchSelfIterationPromptInput {
  isSendingSelfCommand: boolean
  validateBeforeSend: () => Promise<boolean>
  preflightNotice?: ChatNoticeMeta
  messageLatest: GlobalMessageApiRef
  mergeDevConsole: SetState<DevConsoleLocalStateSnapshot>
  selfIteration: SelfIterationLedgerDispatchSlice
  locale: AppLocale
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
  sessionId: string
  clearPreflightNotice: () => void
}

export function createDispatchSelfIterationPrompt(
  input: CreateDispatchSelfIterationPromptInput
): (options: {
  objective: string
  eventTitle: string
  buildPrompt: (run: SelfIterationRunRecord) => string
  displayText?: string
  files?: File[]
  clearComposer?: boolean
  run?: SelfIterationRunRecord
}) => Promise<boolean> {
  return async function dispatchSelfIterationPrompt(options: {
    objective: string
    eventTitle: string
    buildPrompt: (run: SelfIterationRunRecord) => string
    displayText?: string
    files?: File[]
    clearComposer?: boolean
    run?: SelfIterationRunRecord
  }): Promise<boolean> {
    const objective = options.objective.trim()
    if (!objective || input.isSendingSelfCommand) {
      return false
    }

    const canProceed = await input.validateBeforeSend()
    if (!canProceed) {
      if (input.preflightNotice) {
        input.messageLatest.current?.open({
          title: input.preflightNotice.title,
          description: input.preflightNotice.description,
          tone: input.preflightNotice.tone === 'warning' ? 'warning' : 'error',
          showClose: true,
          onClose: input.clearPreflightNotice,
        })
      }
      return false
    }

    let runId: Nullable<string> = null

    try {
      input.mergeDevConsole({ isSendingSelfCommand: true })
      const run = options.run ?? (await input.selfIteration.ensureRun(objective))
      runId = run.id
      const selfIterationPrompt = options.buildPrompt(run)
      const visibleText = options.displayText ?? selfIterationPrompt
      const visibleSubmission = await buildComposerMessage(visibleText, options.files ?? [], input.locale)
      const composerContent = visibleSubmission.serialized.textBlocks.join('\n\n')
      const hasFiles = !!options.files && !options.files.isEmpty
      const modelTextBlocks = hasFiles
        ? [selfIterationPrompt, '', '[Composer content and attachments]', composerContent || 'none'].join(
            '\n'
          )
        : selfIterationPrompt
      const submission: ChatComposerSubmission = {
        ...visibleSubmission,
        summary: objective.truncate(160),
        developerContext: 'self-iteration-workbench',
        serialized: {
          ...visibleSubmission.serialized,
          textBlocks: [modelTextBlocks],
        },
      }
      if (options.clearComposer ?? true) {
        input.mergeDevConsole({
          draft: {
            input: '',
            files: [],
          },
        })
      }
      await input.sendMessage(submission)
      Result.unwrap(
        await rendererIpc.selfIteration.appendSelfIterationEvent({
          runId: run.id,
          kind: 'chat-dispatched',
          title: options.eventTitle,
          summary: objective,
          payload: {
            sessionId: input.sessionId,
          },
        })
      )
      await input.selfIteration.refresh()
      input.clearPreflightNotice()
      return true
    } catch (error) {
      if (runId) {
        await rendererIpc.selfIteration.appendSelfIterationEvent({
            runId,
            kind: 'error',
            title: `${options.eventTitle} failed`,
            summary: AppError.from(error).message,
            payload: {},
          })
          .catch(() => null)
      }
      throw error
    } finally {
      input.mergeDevConsole({ isSendingSelfCommand: false })
    }
  }
}
