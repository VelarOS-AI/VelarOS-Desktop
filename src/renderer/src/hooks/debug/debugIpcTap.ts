import { AppError } from '@velaros/core/error'
import { IpcChannel } from '@velaros/ipc'

import { createRafNotifier } from './debugStoreNotify.utils'
import { serializeDebugPreview, serializeDebugPreviewArgs } from './debugPreview.utils'

export interface DebugIpcTapEvent {
  id: string
  channel: string
  sessionId: string
  startedAt: number
  finishedAt: number
  durationMs: number
  ok: boolean
  error?: string
  argsPreview?: string
  argsTruncated?: boolean
  resultPreview?: string
  resultTruncated?: boolean
}

const MAX_IPC_EVENTS = 200
const ChatExecutionDebugIpcChannels = new Set<string>([
  IpcChannel.Chat_Send,
  IpcChannel.Chat_Abort,
  IpcChannel.Execution_ProvideInput,
  IpcChannel.Execution_ProvideGuidance,
  IpcChannel.Execution_ResolveConfirmation,
])

type DebugIpcTapListener = (events: DebugIpcTapEvent[]) => void

let events: DebugIpcTapEvent[] = []
const listeners = new Set<DebugIpcTapListener>()
let tapInstalled = false

const notify = createRafNotifier(() => {
  const snapshot = [...events]
  listeners.forEach((listener) => listener(snapshot))
})

function appendEvent(event: DebugIpcTapEvent): void {
  events = [...events.slice(-(MAX_IPC_EVENTS - 1)), event]
  notify()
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

export function shouldRecordDebugIpcEvent(channel: string, args: readonly unknown[]): boolean {
  return ChatExecutionDebugIpcChannels.has(channel) && !!extractDebugIpcSessionId(args)
}

function filterDebugIpcEventsBySession(
  sourceEvents: DebugIpcTapEvent[],
  sessionId?: LooseOptional<string>
): DebugIpcTapEvent[] {
  const normalizedSessionId = trimmedStringOrEmpty(sessionId)
  if (!normalizedSessionId) return [...sourceEvents]

  return sourceEvents.filter((event) => event.sessionId === normalizedSessionId)
}

export function installDebugIpcInvokeTap(
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
): (channel: string, ...args: unknown[]) => Promise<unknown> {
  if (tapInstalled) return invoke

  tapInstalled = true

  return (channel: string, ...args: unknown[]): Promise<unknown> => {
    const startedAt = Date.now()
    const id = `ipc-${startedAt}-${Math.random().toString(36).slice(2, 8)}`
    const argsPreview = serializeDebugPreviewArgs(args)
    const sessionId = extractDebugIpcSessionId(args)
    const shouldRecord = !!sessionId && shouldRecordDebugIpcEvent(channel, args)

    return invoke(channel, ...args)
      .then((result) => {
        if (!shouldRecord) return result

        const resultPreview = serializeDebugPreview(result)
        appendEvent({
          id,
          channel,
          sessionId,
          startedAt,
          finishedAt: Date.now(),
          durationMs: Date.now() - startedAt,
          ok: true,
          argsPreview: toOptional(argsPreview.text),
          argsTruncated: argsPreview.truncated,
          resultPreview: toOptional(resultPreview.text),
          resultTruncated: resultPreview.truncated,
        })
        return result
      })
      .catch((error: unknown) => {
        if (shouldRecord) {
          appendEvent({
            id,
            channel,
            sessionId,
            startedAt,
            finishedAt: Date.now(),
            durationMs: Date.now() - startedAt,
            ok: false,
            error: AppError.getMessage(error),
            argsPreview: toOptional(argsPreview.text),
            argsTruncated: argsPreview.truncated,
          })
        }
        throw error
      })
  }
}

export function getDebugIpcEvents(sessionId?: LooseOptional<string>): DebugIpcTapEvent[] {
  return filterDebugIpcEventsBySession(events, sessionId)
}

export function subscribeDebugIpcEvents(listener: DebugIpcTapListener): () => void {
  listeners.add(listener)
  listener([...events])
  return () => {
    listeners.delete(listener)
  }
}
