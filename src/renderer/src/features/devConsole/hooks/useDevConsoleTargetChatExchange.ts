/**
 * Target Chat 侧栏：发送 IPC、transcript 追加、发送中/错误态与 ledger 事件；与主 Dev Console model 通过显式 deps 连接。
 */
import { useMemo } from 'react'
import type { MutableRefObject, RefObject } from 'react'

import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { SelfIterationEventRecord, SelfIterationTargetChatResult } from '@shared/types'
import type { SetState } from '@hooks/ahooks'
import { useMemoizedFn } from '@hooks/generic'
import { useScrollToBottom } from '@hooks/ui/useScrollToBottom'
import type { GlobalMessageApi } from '@/contexts/GlobalMessageContext'
import type { DevConsoleLocalStateSnapshot } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import { targetChatScrollKey as buildDevConsoleTargetChatScrollKey } from '@/features/devConsole/models/devConsolePageScrollKeys'
import type { TargetChatTranscriptEntry } from '@/features/devConsole/models/devConsolePageState.types'
import {
  appendTargetChatSlice,
  DEV_CONSOLE_MANUAL_TARGET_CHAT_TIMEOUT_MS,
  targetChatDetailLines,
  targetChatReplyText,
} from '@/features/devConsole/models/devConsolePageTargetChatTranscript'
import type { I18nContextValue } from '@/i18n'
import { rendererIpc } from '@/ipc'

export type DevConsoleTargetChatMerge = SetState<DevConsoleLocalStateSnapshot>

type AppendSelfIterationEvent = (
  input: Omit<SelfIterationEventRecord, 'id' | 'createdAt' | 'runId'>
) => Promise<Nullable<SelfIterationEventRecord>>

export interface UseDevConsoleTargetChatExchangeInput {
  sessionId: string
  lockedWorkspaceRoot: Nullable<string>
  targetIsLive: boolean
  targetChatDraft: string
  targetChatTranscript: TargetChatTranscriptEntry[]
  isTargetChatSending: boolean
  mergeDevConsole: DevConsoleTargetChatMerge
  appendSelfIterationEvent: AppendSelfIterationEvent
  t: I18nContextValue['t']
  tLatest: MutableRefObject<I18nContextValue['t']>
  messageLatest: MutableRefObject<GlobalMessageApi>
  formatTargetProcessStatus: (status: string | undefined) => string
  formatTargetRuntimeStatus: (status: string | undefined) => string
}

export function useDevConsoleTargetChatExchange(input: UseDevConsoleTargetChatExchangeInput): {
  handleSendTargetChat: (nextDraft?: { value?: string }) => Promise<void>
  toggleTargetChat: () => void
  targetChatScrollRef: RefObject<Nullable<HTMLDivElement>>
} {
    const objectAssemblySource53 = input
  const { sessionId, lockedWorkspaceRoot, targetIsLive, targetChatDraft, targetChatTranscript, isTargetChatSending, mergeDevConsole, appendSelfIterationEvent, t, tLatest } = objectAssemblySource53
  const { messageLatest, formatTargetProcessStatus, formatTargetRuntimeStatus } = objectAssemblySource53

  const lastTargetChatEntry = targetChatTranscript.at(-1)
  const targetChatScrollKey = useMemo(
    () =>
      buildDevConsoleTargetChatScrollKey({
        sessionId,
        transcriptLength: targetChatTranscript.length,
        lastEntryId: lastTargetChatEntry?.id ?? '',
        lastEntryTextLength: lastTargetChatEntry?.text.length ?? 0,
        lastEntryDetailLength: lastTargetChatEntry?.detail?.length ?? 0,
        sendingToken: isTargetChatSending ? 'sending' : 'idle',
      }),
    [
      sessionId,
      targetChatTranscript.length,
      lastTargetChatEntry?.id,
      lastTargetChatEntry?.text.length,
      lastTargetChatEntry?.detail?.length,
      isTargetChatSending,
    ]
  )
  const targetChatScrollRef = useScrollToBottom<HTMLDivElement>(targetChatScrollKey)

  const appendTargetChatExchange = useMemoizedFn(
    (
      prompt: string,
      result: SelfIterationTargetChatResult,
      options: { source?: 'manual' | 'probe' } = {}
    ) => {
      const now = Date.now()
      const hostPrefix =
        options.source === 'probe' ? t('devConsole.targetChatAutoProbePrefix') : null
      const hostText = hostPrefix ? `${hostPrefix}\n\n${prompt}` : prompt
      const replyText = targetChatReplyText(result, t)
      const detail = targetChatDetailLines(
        result,
        { formatTargetRuntimeStatus, formatTargetProcessStatus },
        t
      )

      mergeDevConsole((prev) => ({
        targetChatOpen: true,
        targetChatTranscript: appendTargetChatSlice(prev.targetChatTranscript, {
          hostText,
          replyText,
          detail,
          result,
          now,
        }),
      }))
    }
  )

  const handleSendTargetChat = useMemoizedFn(
    async (nextDraft?: { value?: string }): Promise<void> => {
      const prompt = (nextDraft?.value ?? targetChatDraft).trim()
      if (!prompt) {
        messageLatest.current.open({
          title: tLatest.current('devConsole.targetChatRequiredTitle'),
          description: tLatest.current('devConsole.targetChatRequiredDescription'),
          tone: 'warning',
          showClose: true,
        })
        return
      }

      if (!lockedWorkspaceRoot || !targetIsLive) {
        messageLatest.current.open({
          title: tLatest.current('devConsole.targetChatUnavailableTitle'),
          description: tLatest.current('devConsole.targetChatUnavailableDescription'),
          tone: 'warning',
          showClose: true,
        })
        return
      }

      try {
        mergeDevConsole({
          targetChatOpen: true,
          isTargetChatSending: true,
          targetChatDraft: '',
        })
        const result = Result.unwrap(
          await rendererIpc.selfIteration.chatWithSelfIterationTarget({
            workspaceRoot: lockedWorkspaceRoot,
            chatSessionId: sessionId,
            message: prompt,
            waitForCompletion: true,
            timeoutMs: DEV_CONSOLE_MANUAL_TARGET_CHAT_TIMEOUT_MS,
          })
        )
        mergeDevConsole({ targetChatResult: result })
        appendTargetChatExchange(prompt, result)

        await appendSelfIterationEvent({
          kind: result.error ? 'error' : 'note',
          title: result.error ? 'Manual target chat failed' : 'Manual target chat completed',
          summary:
            result.error ??
            result.status?.lastAssistantText?.truncate(240) ??
            (result.sent ? t('devConsole.targetChatSent') : t('devConsole.targetChatNotSent')),
          payload: {
            prompt,
            sent: result.sent,
            error: result.error,
            status: result.status,
            debugPort: result.debugPort,
            pageId: result.pageId,
          },
        }).catch(() => null)
      } catch (error) {
        mergeDevConsole({ targetChatDraft: prompt })
        messageLatest.current.open({
          title: tLatest.current('devConsole.targetChatFailedTitle'),
          description: AppError.from(error).message,
          tone: 'error',
          showClose: true,
        })
      } finally {
        mergeDevConsole({ isTargetChatSending: false })
      }
    }
  )

  const toggleTargetChat = useMemoizedFn((): void => {
    mergeDevConsole((prev) => {
      const nextOpen = !prev.targetChatOpen
      return {
        targetChatOpen: nextOpen,
        supervisorLaneOpen: nextOpen ? false : prev.supervisorLaneOpen,
        targetChatFullscreen: nextOpen ? prev.targetChatFullscreen : false,
      }
    })
  })

  return { handleSendTargetChat, toggleTargetChat, targetChatScrollRef }
}
