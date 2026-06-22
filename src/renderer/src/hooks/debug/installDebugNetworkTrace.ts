import { AppError } from '@velaros/core/error'

import { getActiveDebugChatRequestScope } from './debugChatRequestScope'
import {
  headersToRecord,
  mergeHeaderRecords,
  parseUrlParts,
  readInitBodyPreview,
  readTextBodyPreview,
} from './debugNetworkBody.utils'
import { appendDebugNetworkEntry } from './debugTraceSessionStore'

const log = Log.tag('debug-network-trace')

let installed = false
let originalFetch: Nullable<typeof window.fetch> = null

function summarizeRequestInput(input: RequestInfo | URL, init?: RequestInit): {
  method: string
  url: string
} {
  if (isString(input)) return {
      method: init?.method ?? 'GET',
      url: input,
    }

  if (input instanceof URL) return {
      method: init?.method ?? 'GET',
      url: input.toString(),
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

async function recordNetworkSuccess(input: {
  input: RequestInfo | URL
  init?: RequestInit
  method: string
  url: string
  pathname: string
  searchParams: Record<string, string>
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  startedAt: number
  response: Response
}): Promise<void> {
  const finishedAt = Date.now()
  const requestDetails = await collectRequestDetails(input.input, input.init)
  const responsePreview = await readTextBodyPreview(input.response.clone())

  appendDebugNetworkEntry({
    sessionId: input.sessionId,
    workspaceContextId: input.workspaceContextId,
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
  workspaceContextId?: LooseOptional<string>
  startedAt: number
  error: unknown
}): Promise<void> {
  const finishedAt = Date.now()
  const requestDetails = await collectRequestDetails(input.input, input.init)

  appendDebugNetworkEntry({
    sessionId: input.sessionId,
    workspaceContextId: input.workspaceContextId,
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

export function installDebugNetworkTrace(): void {
  if (installed) return

  const browserWindow = (globalThis as { window?: Window }).window
  if (!isFunction(browserWindow?.fetch)) return

  installed = true
  originalFetch = browserWindow.fetch.bind(browserWindow)

  browserWindow.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const scope = getActiveDebugChatRequestScope()
    if (!scope) return originalFetch!(input, init)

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
        sessionId: scope.sessionId,
        workspaceContextId: scope.workspaceContextId,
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
        sessionId: scope.sessionId,
        workspaceContextId: scope.workspaceContextId,
        startedAt,
        error,
      })
      throw error
    }
  }
}
