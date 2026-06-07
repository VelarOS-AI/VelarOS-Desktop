import { serializeDebugPreview, serializeDebugPreviewArgs } from './debugPreview.utils'

export interface DebugIpcTapEvent {
  id: string
  channel: string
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

type DebugIpcTapListener = (events: DebugIpcTapEvent[]) => void

let events: DebugIpcTapEvent[] = []
const listeners = new Set<DebugIpcTapListener>()
let tapInstalled = false
let notifyScheduled = false

function notify(): void {
  if (notifyScheduled) return
  notifyScheduled = true
  requestAnimationFrame(() => {
    notifyScheduled = false
    const snapshot = [...events]
    listeners.forEach((listener) => listener(snapshot))
  })
}

function appendEvent(event: DebugIpcTapEvent): void {
  events = [...events.slice(-(MAX_IPC_EVENTS - 1)), event]
  notify()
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

    return invoke(channel, ...args)
      .then((result) => {
        const resultPreview = serializeDebugPreview(result)
        appendEvent({
          id,
          channel,
          startedAt,
          finishedAt: Date.now(),
          durationMs: Date.now() - startedAt,
          ok: true,
          argsPreview: argsPreview.text ?? undefined,
          argsTruncated: argsPreview.truncated,
          resultPreview: resultPreview.text ?? undefined,
          resultTruncated: resultPreview.truncated,
        })
        return result
      })
      .catch((error: unknown) => {
        appendEvent({
          id,
          channel,
          startedAt,
          finishedAt: Date.now(),
          durationMs: Date.now() - startedAt,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
          argsPreview: argsPreview.text ?? undefined,
          argsTruncated: argsPreview.truncated,
        })
        throw error
      })
  }
}

export function getDebugIpcEvents(): DebugIpcTapEvent[] {
  return [...events]
}

export function subscribeDebugIpcEvents(listener: DebugIpcTapListener): () => void {
  listeners.add(listener)
  listener([...events])
  return () => {
    listeners.delete(listener)
  }
}
