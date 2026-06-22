import { AppError } from '@velaros/core/error'
import { IpcChannel } from '@velaros/ipc'

import { serializeDebugPreview, serializeDebugPreviewArgs } from './debugPreview.utils'
import {
  appendDebugIpcEntry,
  getDebugIpcEntries,
  subscribeDebugTraceStore,
} from './debugTraceSessionStore'
import type { DebugIpcTapEvent } from './debugTraceTypes'

export type { DebugIpcTapEvent } from './debugTraceTypes'

const ChatExecutionDebugIpcChannels = new Set<string>([
  IpcChannel.Chat_Send,
  IpcChannel.Chat_Abort,
  IpcChannel.Chat_CancelWorkspaceCrewInstance,
  IpcChannel.Chat_ClearWorkspaceCrewSession,
  IpcChannel.Chat_ReconcileWorkspaceCrewSession,
  IpcChannel.Chat_RetryWorkspaceCrewEnvelope,
  IpcChannel.Execution_ProvideInput,
  IpcChannel.Execution_ProvideGuidance,
  IpcChannel.Execution_ResolveConfirmation,
  IpcChannel.Execution_AbortSubAgentWorker,
  IpcChannel.Execution_RelaySubAgentGuidance,
])

type DebugIpcTapListener = (events: DebugIpcTapEvent[]) => void

let tapInstalled = false
const listeners = new Set<DebugIpcTapListener>()

function notifyListeners(): void {
  const snapshot = getDebugIpcEntries()
  listeners.forEach((listener) => listener(snapshot))
}

export function extractDebugIpcSessionId(args: readonly unknown[]): Nullable<string> {
  for (const arg of args) {
    if (!isObject(arg) || !('sessionId' in arg)) continue

    const sessionId = (arg as { sessionId?: unknown }).sessionId
    if (!isNonBlankString(sessionId)) continue

    return sessionId.trim()
  }

  return null
}

export function extractDebugIpcWorkspaceContextId(args: readonly unknown[]): Nullable<string> {
  for (const arg of args) {
    if (!isObject(arg) || !('workspaceContextId' in arg)) continue

    const workspaceContextId = (arg as { workspaceContextId?: unknown }).workspaceContextId
    if (!isNonBlankString(workspaceContextId)) continue

    return workspaceContextId.trim()
  }

  return null
}

export function shouldRecordDebugIpcEvent(channel: string, args: readonly unknown[]): boolean {
  return ChatExecutionDebugIpcChannels.has(channel) && !!extractDebugIpcSessionId(args)
}

export function installDebugIpcInvokeTap(
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
): (channel: string, ...args: unknown[]) => Promise<unknown> {
  if (tapInstalled) return invoke

  tapInstalled = true
  subscribeDebugTraceStore(notifyListeners)

  return (channel: string, ...args: unknown[]): Promise<unknown> => {
    const startedAt = Date.now()
    const id = `ipc-${startedAt}-${Math.random().toString(36).slice(2, 8)}`
    const argsPreview = serializeDebugPreviewArgs(args)
    const sessionId = extractDebugIpcSessionId(args)
    const workspaceContextId = extractDebugIpcWorkspaceContextId(args)
    const shouldRecord = !!sessionId && shouldRecordDebugIpcEvent(channel, args)

    return invoke(channel, ...args)
      .then((result) => {
        if (!shouldRecord) return result

        const resultPreview = serializeDebugPreview(result)
        appendDebugIpcEntry({
          id,
          channel,
          sessionId,
          workspaceContextId,
          startedAt,
          finishedAt: Date.now(),
          durationMs: Date.now() - startedAt,
          ok: true,
          argsPreview: toOptional(argsPreview.text),
          argsTruncated: argsPreview.truncated,
          resultPreview: toOptional(resultPreview.text),
          resultTruncated: resultPreview.truncated,
        })
        notifyListeners()
        return result
      })
      .catch((error: unknown) => {
        if (shouldRecord) {
          appendDebugIpcEntry({
            id,
            channel,
            sessionId,
            workspaceContextId,
            startedAt,
            finishedAt: Date.now(),
            durationMs: Date.now() - startedAt,
            ok: false,
            error: AppError.getMessage(error),
            argsPreview: toOptional(argsPreview.text),
            argsTruncated: argsPreview.truncated,
          })
          notifyListeners()
        }
        throw error
      })
  }
}

export function getDebugIpcEvents(
  sessionId?: LooseOptional<string>,
  workspaceContextId?: LooseOptional<string>
): DebugIpcTapEvent[] {
  return getDebugIpcEntries(sessionId, workspaceContextId)
}

export function subscribeDebugIpcEvents(listener: DebugIpcTapListener): () => void {
  listeners.add(listener)
  listener(getDebugIpcEvents())
  return () => {
    listeners.delete(listener)
  }
}
