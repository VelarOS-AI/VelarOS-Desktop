import { useEffect } from 'react'

import { Result } from '@shared/result'
import type { ChatMessage } from '@shared/types'
import type { ChatRuntimeState, ChatSession } from '@hooks/chat'
import { useChat } from '@hooks/chat'
import { useLatest } from '@hooks/generic'
import { persistSessionWorkspaceOverview } from '@hooks/workspace/sessionWorkspacePersistence'
import { sleepMs } from '@utils/async/sleepMs'
import { buildComposerMessage } from '@utils/chat/chatComposer.utils'
import {
  formatChatComposerLimitViolation,
  getChatComposerDraftLimitViolation,
} from '@utils/chat/chatComposerLimits'
import { getLatestTraceTurnActivitySummary } from '@utils/chat/chatTrace.utils'
import { translateMessage, useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

interface SelfIterationTargetBridgeRequest {
  message?: unknown
  waitForCompletion?: unknown
  timeoutMs?: unknown
  workspaceRoot?: unknown
}

interface SelfIterationTargetBridgeStatus {
  available: boolean
  version: number
  sessionId: string
  sessionKind: ChatSession['kind']
  runtimeStatus: ChatRuntimeState['status']
  isStreaming: boolean
  messageCount: number
  lastUserText: Nullable<string>
  lastAssistantText: Nullable<string>
  lastTraceSummary: Nullable<string>
  updatedAt: number
}

interface SelfIterationTargetBridgeResult {
  sent: boolean
  status: SelfIterationTargetBridgeStatus
  error: Nullable<string>
}

interface SelfIterationTargetBridge {
  version: 1
  getStatus: () => SelfIterationTargetBridgeStatus
  sendMessage: (
    request: SelfIterationTargetBridgeRequest
  ) => Promise<SelfIterationTargetBridgeResult>
  stop: () => SelfIterationTargetBridgeStatus
}

declare global {
  interface Window {
    __VELAROS_SELF_ITERATION_TARGET_BRIDGE__?: SelfIterationTargetBridge
  }
}

function extractMessageText(message: LooseOptional<ChatMessage>): LooseOptional<string> {
  if (!message) {
    return null
  }

  const text = message.blocks
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim()

  return text || null
}

function normalizeTimeoutMs(value: unknown): number {
  const parsed = isNumber(value) ? value : +(value as string | boolean)
  const finite = Number.isFinite(parsed) ? Math.round(parsed) : 90_000

  return Math.min(180_000, Math.max(10_000, finite))
}

function isSettledStatus(status: ChatRuntimeState['status']): boolean {
  return (
    status === 'completed' ||
    status === 'failed' ||
    status === 'aborted' ||
    status === 'max-steps' ||
    status === 'awaiting-confirmation' ||
    status === 'awaiting-input'
  )
}

async function activateBridgeWorkspaceRoot(
  sessionId: string,
  workspaceRoot: unknown
): Promise<void> {
  const root = trimmedStringOrEmpty(workspaceRoot)
  if (!root) {
    return
  }

  Result.unwrap(await rendererIpc.workspace.addWorkspaceRoot(sessionId, root))
  const overview = Result.unwrap(
    await rendererIpc.workspace.setActiveWorkspaceRoot(sessionId, root)
  )
  persistSessionWorkspaceOverview(sessionId, overview)
}

export function useSelfIterationTargetBridge(): void {
  const { locale } = useI18n()
  const chat = useChat()
  const stateLatest = useLatest({ chat, locale })

  useEffect(() => {
    if (!rendererIpc.selfIteration.isSelfIterationTarget) {
      return
    }

    function getStatus(): SelfIterationTargetBridgeStatus {
      const { chat: currentChat } = stateLatest.current
      const lastUser = [...currentChat.messages]
        .reverse()
        .find((message) => message.role === 'user')
      const lastAssistant = [...currentChat.messages]
        .reverse()
        .find((message) => message.role === 'assistant')
      const lastTrace = currentChat.trace.at(-1)
      const latestTraceTurnSummary = getLatestTraceTurnActivitySummary(
        currentChat.trace,
        locale,
        undefined,
        currentChat.runtime.connectionRetryAttempt
      )

      return {
        available: true,
        version: 1,
        sessionId: currentChat.currentSession.id,
        sessionKind: currentChat.currentSession.kind,
        runtimeStatus: currentChat.runtime.status,
        isStreaming: currentChat.isStreaming,
        messageCount: currentChat.messages.length,
        lastUserText: extractMessageText(lastUser) || null,
        lastAssistantText: extractMessageText(lastAssistant) || null,
        lastTraceSummary: toNullable(
          latestTraceTurnSummary?.title ??
            lastTrace?.summary ??
            lastTrace?.error ??
            lastTrace?.toolName
        ),
        updatedAt: Date.now(),
      }
    }

    async function waitForCompletion(timeoutMs: number): Promise<SelfIterationTargetBridgeStatus> {
      const deadline = Date.now() + timeoutMs

      while (Date.now() <= deadline) {
        const status = getStatus()
        if (!status.isStreaming && isSettledStatus(status.runtimeStatus)) {
          return status
        }
        await sleepMs(500)
      }

      return getStatus()
    }

    window.__VELAROS_SELF_ITERATION_TARGET_BRIDGE__ = {
      version: 1,
      getStatus,
      sendMessage: async (request) => {
        const message = isString(request?.message) ? request.message.trim() : ''
        if (!message) {
          return {
            sent: false,
            status: getStatus(),
            error: 'Message is required.',
          }
        }

        const initialStatus = getStatus()
        if (
          initialStatus.isStreaming ||
          initialStatus.runtimeStatus === 'running' ||
          initialStatus.runtimeStatus === 'awaiting-confirmation' ||
          initialStatus.runtimeStatus === 'awaiting-input'
        ) {
          return {
            sent: false,
            status: initialStatus,
            error: `Target chat is busy: ${initialStatus.runtimeStatus}.`,
          }
        }

        const { chat: currentChat, locale: currentLocale } = stateLatest.current
        const violation = getChatComposerDraftLimitViolation({
          input: message,
          files: [],
        })
        if (violation) {
          return {
            sent: false,
            status: initialStatus,
            error: formatChatComposerLimitViolation(violation, (key, params) =>
              translateMessage(currentLocale, key, params)
            ),
          }
        }

        await activateBridgeWorkspaceRoot(currentChat.currentSession.id, request.workspaceRoot)
        const submission = {
          ...(await buildComposerMessage(message, [], currentLocale)),
          developerContext: 'self-iteration-workbench' as const,
        }
        await currentChat.sendMessage(submission)

        const shouldWait = !Object.is(request.waitForCompletion, false)
        return {
          sent: true,
          status: shouldWait
            ? await waitForCompletion(normalizeTimeoutMs(request.timeoutMs))
            : getStatus(),
          error: null,
        }
      },
      stop: () => {
        stateLatest.current.chat.stopStreaming()
        return getStatus()
      },
    }

    return () => {
      delete window.__VELAROS_SELF_ITERATION_TARGET_BRIDGE__
    }
  }, [])
}

export function SelfIterationTargetBridgeMount(): null {
  useSelfIterationTargetBridge()

  return null
}
