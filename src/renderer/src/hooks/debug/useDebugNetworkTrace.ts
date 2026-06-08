import { useEffect, useSyncExternalStore } from 'react'

import { AppError } from '@velaros/core/error'

import { createRafNotifier } from './debugStoreNotify.utils'
import {
  headersToRecord,
  mergeHeaderRecords,
  parseUrlParts,
  readInitBodyPreview,
  readTextBodyPreview,
} from './debugNetworkBody.utils'
import { getActiveDebugChatRequestSessionId } from './debugChatRequestScope'

export interface DebugNetworkEntry {
  id: string
  sessionId: string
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

const MAX_NETWORK_ENTRIES = 120
const log = Log.tag('debug-network-trace')

let entries: DebugNetworkEntry[] = []
let installed = false
let activeSubscriptions = 0
let originalFetch: Nullable<typeof window.fetch> = null
const listeners = new Set<() => void>()

const scheduleEmit = createRafNotifier(() => {
  listeners.forEach((listener) => listener())
})

function emit(): void {
  scheduleEmit()
}

function appendEntry(entry: Omit<DebugNetworkEntry, 'id'>): void {
  entries = [
    ...entries.slice(-(MAX_NETWORK_ENTRIES - 1)),
    {
      ...entry,
      id: `network-${entry.startedAt}-${Math.random().toString(36).slice(2, 8)}`,
    },
  ]
  emit()
}

function summarizeRequestInput(input: RequestInfo | URL, init?: RequestInit): {
  method: string
  url: string
} {
  if (isString(input)) {
    return {
      method: init?.method ?? 'GET',
      url: input,
    }
  }

  if (input instanceof URL) {
    return {
      method: init?.method ?? 'GET',
      url: input.toString(),
    }
  }

  return {
    method: init?.method ?? input.method ?? 'GET',
    url: input.url,
  }
}

async function collectRequestDetails(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<{
  requestHeaders: Record<string, string>
  requestBody: Nullable<string>
  requestBodyTruncated: boolean
}> {
  try {
    if (input instanceof Request) {
      const clonedPreview = await readTextBodyPreview(input.clone())
      return {
        requestHeaders: mergeHeaderRecords(headersToRecord(input.headers)),
        requestBody: clonedPreview.text,
        requestBodyTruncated: clonedPreview.truncated,
      }
    }

    const initHeaders =
      init?.headers instanceof Headers
        ? headersToRecord(init.headers)
        : isRecord(init?.headers)
          ? Object.fromEntries(
              Object.entries(init.headers).map(([key, value]) => [key, String(value)])
            )
          : {}

    const initBody = await readInitBodyPreview(init?.body)

    return {
      requestHeaders: initHeaders,
      requestBody: initBody.text,
      requestBodyTruncated: initBody.truncated,
    }
  } catch (error) {
    log.debug('读取调试网络请求预览失败', { error })
    return {
      requestHeaders: {},
      requestBody: null,
      requestBodyTruncated: false,
    }
  }
}

function installNetworkTrace(): void {
  if (installed) return
  installed = true

  originalFetch = window.fetch.bind(window)

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const sessionId = getActiveDebugChatRequestSessionId()
    if (!sessionId) return originalFetch!(input, init)

    const startedAt = Date.now()
    const { method, url } = summarizeRequestInput(input, init)
    const { pathname, searchParams } = parseUrlParts(url)

    try {
      const response = await originalFetch!(input, init)
      void recordNetworkSuccess({
        input,
        init,
        method,
        url,
        pathname,
        searchParams,
        sessionId,
        startedAt,
        response,
      })
      return response
    } catch (error) {
      void recordNetworkFailure({
        input,
        init,
        method,
        url,
        pathname,
        searchParams,
        sessionId,
        startedAt,
        error,
      })
      throw error
    }
  }

}

async function recordNetworkSuccess(input: {
  input: RequestInfo | URL
  init?: RequestInit
  method: string
  url: string
  pathname: string
  searchParams: Record<string, string>
  sessionId: string
  startedAt: number
  response: Response
}): Promise<void> {
  const finishedAt = Date.now()
  const requestDetails = await collectRequestDetails(input.input, input.init)
  const responsePreview = await readTextBodyPreview(input.response.clone())

  appendEntry({
    sessionId: input.sessionId,
    method: input.method,
    url: input.url,
    pathname: input.pathname,
    searchParams: input.searchParams,
    status: input.response.status,
    statusText: input.response.statusText,
    durationMs: finishedAt - input.startedAt,
    startedAt: input.startedAt,
    finishedAt,
    timestamp: input.startedAt,
    error: null,
    requestHeaders: requestDetails.requestHeaders,
    requestBody: requestDetails.requestBody,
    requestBodyTruncated: requestDetails.requestBodyTruncated,
    responseHeaders: headersToRecord(input.response.headers),
    responseBody: responsePreview.text,
    responseBodyTruncated: responsePreview.truncated,
    responseContentType: responsePreview.contentType,
    responseSizeBytes: responsePreview.sizeBytes,
  })
}

async function recordNetworkFailure(input: {
  input: RequestInfo | URL
  init?: RequestInit
  method: string
  url: string
  pathname: string
  searchParams: Record<string, string>
  sessionId: string
  startedAt: number
  error: unknown
}): Promise<void> {
  const finishedAt = Date.now()
  const requestDetails = await collectRequestDetails(input.input, input.init)

  appendEntry({
    sessionId: input.sessionId,
    method: input.method,
    url: input.url,
    pathname: input.pathname,
    searchParams: input.searchParams,
    status: null,
    statusText: null,
    durationMs: finishedAt - input.startedAt,
    startedAt: input.startedAt,
    finishedAt,
    timestamp: input.startedAt,
    error: AppError.getMessage(input.error),
    requestHeaders: requestDetails.requestHeaders,
    requestBody: requestDetails.requestBody,
    requestBodyTruncated: requestDetails.requestBodyTruncated,
    responseHeaders: {},
    responseBody: null,
    responseBodyTruncated: false,
    responseContentType: null,
    responseSizeBytes: null,
  })
}

function uninstallNetworkTraceIfIdle(): void {
  if (activeSubscriptions > 0 || !installed) return

  if (originalFetch) {
    window.fetch = originalFetch
    originalFetch = null
  }

  installed = false
  entries = []
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

type FilteredSnapshotCache = {
  sessionId: string
  sourceEntries: DebugNetworkEntry[]
  filtered: DebugNetworkEntry[]
}

let filteredSnapshotCache: FilteredSnapshotCache | null = null

function getSnapshot(sessionId?: LooseOptional<string>): DebugNetworkEntry[] {
  const normalizedSessionId = trimmedStringOrEmpty(sessionId)
  if (!normalizedSessionId) return entries

  if (
    filteredSnapshotCache &&
    filteredSnapshotCache.sessionId === normalizedSessionId &&
    filteredSnapshotCache.sourceEntries === entries
  ) {
    return filteredSnapshotCache.filtered
  }

  const filtered = entries.filter((entry) => entry.sessionId === normalizedSessionId)
  filteredSnapshotCache = {
    sessionId: normalizedSessionId,
    sourceEntries: entries,
    filtered,
  }
  return filtered
}

export function useDebugNetworkTrace(
  enabled: boolean,
  sessionId?: LooseOptional<string>
): DebugNetworkEntry[] {
  useEffect(() => {
    if (!enabled) return

    activeSubscriptions += 1
    installNetworkTrace()

    return () => {
      activeSubscriptions = Math.max(0, activeSubscriptions - 1)
      uninstallNetworkTraceIfIdle()
    }
  }, [enabled])

  return useSyncExternalStore(
    subscribe,
    () => getSnapshot(sessionId),
    () => getSnapshot(sessionId)
  )
}
