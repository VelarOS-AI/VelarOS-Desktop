import { useEffect, useSyncExternalStore } from 'react'

import { createRafNotifier } from './debugStoreNotify.utils'
import {
  headersToRecord,
  mergeHeaderRecords,
  parseUrlParts,
  readInitBodyPreview,
  readTextBodyPreview,
} from './debugNetworkBody.utils'

export interface DebugNetworkEntry {
  id: string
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

let entries: DebugNetworkEntry[] = []
let installed = false
let activeSubscriptions = 0
let originalFetch: typeof window.fetch | null = null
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
  if (typeof input === 'string') {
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
  } catch {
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
  startedAt: number
  response: Response
}): Promise<void> {
  const finishedAt = Date.now()
  const requestDetails = await collectRequestDetails(input.input, input.init)
  const responsePreview = await readTextBodyPreview(input.response.clone())

  appendEntry({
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
  startedAt: number
  error: unknown
}): Promise<void> {
  const finishedAt = Date.now()
  const requestDetails = await collectRequestDetails(input.input, input.init)

  appendEntry({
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
    error: input.error instanceof Error ? input.error.message : String(input.error),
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

function getSnapshot(): DebugNetworkEntry[] {
  return entries
}

export function useDebugNetworkTrace(enabled: boolean): DebugNetworkEntry[] {
  useEffect(() => {
    if (!enabled) return

    activeSubscriptions += 1
    installNetworkTrace()

    return () => {
      activeSubscriptions = Math.max(0, activeSubscriptions - 1)
      uninstallNetworkTraceIfIdle()
    }
  }, [enabled])

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
