import {
  IpcChannel,
  type IpcRequestArgs,
  type IpcRequestChannel,
  type IpcResponse,
  type RendererIpcBridge,
} from '@velaros/ipc'

import { isNonBlankString, isObject, toOptional } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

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
  IpcChannel.Execution_ProvideGuidance,
  IpcChannel.Execution_AnswerInteraction,
])

type DebugIpcTapListener = (events: DebugIpcTapEvent[]) => void

let tapInstalled = false
const listeners = new Set<DebugIpcTapListener>()

function notifyListeners(): void {
  const snapshot = getDebugIpcEntries()
  listeners.forEach((listener) => listener(snapshot))
}

function extractDebugIpcSessionId(args: readonly unknown[]): Nullable<string> {
  for (const arg of args) {
    if (!isObject(arg) || !('sessionId' in arg)) continue

    const sessionId = (arg as { sessionId?: unknown }).sessionId
    if (!isNonBlankString(sessionId)) continue

    return sessionId.trim()
  }

  return null
}

function shouldRecordDebugIpcEvent(channel: string, args: readonly unknown[]): boolean {
  return ChatExecutionDebugIpcChannels.has(channel) && !!extractDebugIpcSessionId(args)
}

export function installDebugIpcInvokeTap(
  invoke: RendererIpcBridge['invoke']
): RendererIpcBridge['invoke'] {
  if (tapInstalled) return invoke

  tapInstalled = true
  subscribeDebugTraceStore(notifyListeners)

  return <C extends IpcRequestChannel>(
    channel: C,
    ...args: IpcRequestArgs<C>
  ): Promise<IpcResponse<C>> => {
    const startedAt = Date.now()
    const id = `ipc-${startedAt}-${Math.random().toString(36).slice(2, 8)}`
    const sessionId = extractDebugIpcSessionId(args)
    const shouldRecord = !!sessionId && shouldRecordDebugIpcEvent(channel, args)
    const argsPreview = shouldRecord ? serializeDebugPreviewArgs(args) : null

    return invoke(channel, ...args)
      .then((result) => {
        if (!shouldRecord) return result

        const resultPreview = serializeDebugPreview(result)
        appendDebugIpcEntry({
          id,
          channel,
          sessionId,
          startedAt,
          finishedAt: Date.now(),
          durationMs: Date.now() - startedAt,
          ok: true,
          argsPreview: toOptional(argsPreview?.text),
          argsTruncated: argsPreview?.truncated,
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
            startedAt,
            finishedAt: Date.now(),
            durationMs: Date.now() - startedAt,
            ok: false,
            error: AppError.getMessage(error),
            argsPreview: toOptional(argsPreview?.text),
            argsTruncated: argsPreview?.truncated,
          })
          notifyListeners()
        }
        throw error
      })
  }
}
