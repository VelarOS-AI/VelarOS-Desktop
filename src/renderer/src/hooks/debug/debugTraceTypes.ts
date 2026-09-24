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
