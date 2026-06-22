export interface DebugNetworkEntry {
  id: string
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  method: string
  url: string
  pathname: string
  searchParams: Record<string, string>
  status: Nullable<number>
  statusText: Nullable<string>
  durationMs: number
  startedAt: number
  finishedAt: number
  timestamp: number
  error: Nullable<string>
  requestHeaders: Record<string, string>
  requestBody: Nullable<string>
  requestBodyTruncated: boolean
  responseHeaders: Record<string, string>
  responseBody: Nullable<string>
  responseBodyTruncated: boolean
  responseContentType: Nullable<string>
  responseSizeBytes: Nullable<number>
}

export interface DebugIpcTapEvent {
  id: string
  channel: string
  sessionId: string
  workspaceContextId?: LooseOptional<string>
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
