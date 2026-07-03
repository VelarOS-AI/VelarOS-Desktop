/**
 * @test-meta
 * title: 浏览器工具
 * summary: 工具 · 集合工具集合：浏览器工具的模式定义、执行与返回格式。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { browserTools } from '@velaros/browser-tools'
import type {
  BrowserCaptureScreenshotOptions,
  BrowserClickCoordinatesOptions,
  BrowserDragOptions,
  BrowserElementQueryOptions,
  BrowserEvaluateScriptOptions,
  BrowserFetchResourceOptions,
  BrowserHandleDialogOptions,
  BrowserHandleDownloadOptions,
  BrowserHandlePermissionOptions,
  BrowserInspectPageOptions,
  BrowserListMediaSourcesOptions,
  BrowserMoveMouseOptions,
  BrowserPageAction,
  BrowserPageDiagnosticEntry,
  BrowserPageDiagnostics,
  BrowserPageDiagnosticsOptions,
  BrowserPageNavigationOptions,
  BrowserPageScrollOptions,
  BrowserPageStorageOptions,
  BrowserPageWaitOptions,
  BrowserPageZoomOptions,
  BrowserPendingEventSummary,
  BrowserPressKeyOptions,
  BrowserSwitchPageTargetOptions,
  BrowserTargetActionOptions,
  BrowserTargetActionResult,
  BrowserUploadFileOptions,
  BrowserViewportOptions,
  BrowserWaitForSelectorOptions,
} from '@velaros/core/types'

import type { ToolContext } from '../../../main/tools/ToolTypes'

function createBrowserHarness(
  active = true,
  options: {
    customDropdown?: boolean
    customDropdownOptions?: boolean
    diagnostics?: BrowserPageDiagnostics
    targetActionResult?: BrowserTargetActionResult
  } = {}
): {
  ctx: ToolContext
  files: Map<string, string>
  targetActions: BrowserTargetActionOptions[]
  navigations: BrowserPageNavigationOptions[]
  scrolls: BrowserPageScrollOptions[]
  elementQueries: BrowserElementQueryOptions[]
  textInputs: string[]
  keyPresses: BrowserPressKeyOptions[]
  mouseMoves: BrowserMoveMouseOptions[]
  coordinateClicks: BrowserClickCoordinatesOptions[]
  dragActions: BrowserDragOptions[]
  waitedSelectors: BrowserWaitForSelectorOptions[]
  pageWaits: BrowserPageWaitOptions[]
  switchedTargets: BrowserSwitchPageTargetOptions[]
  viewportChanges: BrowserViewportOptions[]
  pageZoomChanges: BrowserPageZoomOptions[]
  emulationControls: Array<{
    colorScheme?: 'light' | 'dark' | 'no-preference'
    reducedMotion?: 'reduce' | 'no-preference'
    timezoneId?: string
    locale?: string
    geolocation?: {
      latitude: number
      longitude: number
      accuracy?: number
    }
  }>
  performanceCalls: Array<{ kind: 'start' | 'stop' | 'insight' | 'heapsnapshot'; options?: unknown }>
  screencastCalls: Array<{ kind: 'start' | 'stop'; options?: unknown }>
  networkControls: Array<{
    offline?: boolean
    extraHTTPHeaders?: Record<string, string>
    blockedURLPatterns?: string[]
    blockedResourceTypes?: string[]
    mockResponses?: Array<{
      urlPattern: string
      status?: number
      contentType?: string
      body?: string
      headers?: Record<string, string>
    }>
  }>
  networkResponseBodyReads: Array<{ requestId: string; maxChars?: number }>
  networkRequestDetailReads: Array<{
    requestId: string
    includeResponseBody?: boolean
    maxBodyChars?: number
  }>
  inspectionReads: BrowserInspectPageOptions[]
  storageReads: BrowserPageStorageOptions[]
  evaluatedScripts: BrowserEvaluateScriptOptions[]
  fetchedResources: BrowserFetchResourceOptions[]
  listedMediaSources: BrowserListMediaSourcesOptions[]
  pendingEvents: BrowserPendingEventSummary[]
  pageDiagnosticReads: BrowserPageDiagnosticsOptions[]
  pageTargetListReads: number
  pageVisibilityEvents: string[]
  fileReads: Array<{ path: string; startLine?: number; endLine?: number; maxChars?: number }>
} {
  const files = new Map<string, string>()
  const targetActions: BrowserTargetActionOptions[] = []
  const navigations: BrowserPageNavigationOptions[] = []
  const scrolls: BrowserPageScrollOptions[] = []
  const elementQueries: BrowserElementQueryOptions[] = []
  const textInputs: string[] = []
  const keyPresses: BrowserPressKeyOptions[] = []
  const mouseMoves: BrowserMoveMouseOptions[] = []
  const coordinateClicks: BrowserClickCoordinatesOptions[] = []
  const dragActions: BrowserDragOptions[] = []
  const waitedSelectors: BrowserWaitForSelectorOptions[] = []
  const pageWaits: BrowserPageWaitOptions[] = []
  const switchedTargets: BrowserSwitchPageTargetOptions[] = []
  const viewportChanges: BrowserViewportOptions[] = []
  const pageZoomChanges: BrowserPageZoomOptions[] = []
  const emulationControls: Array<{
    colorScheme?: 'light' | 'dark' | 'no-preference'
    reducedMotion?: 'reduce' | 'no-preference'
    timezoneId?: string
    locale?: string
    geolocation?: {
      latitude: number
      longitude: number
      accuracy?: number
    }
  }> = []
  const performanceCalls: Array<{ kind: 'start' | 'stop' | 'insight' | 'heapsnapshot'; options?: unknown }> = []
  const screencastCalls: Array<{ kind: 'start' | 'stop'; options?: unknown }> = []
  const networkControls: Array<{
    offline?: boolean
    extraHTTPHeaders?: Record<string, string>
    blockedURLPatterns?: string[]
    blockedResourceTypes?: string[]
    mockResponses?: Array<{
      urlPattern: string
      status?: number
      contentType?: string
      body?: string
      headers?: Record<string, string>
    }>
  }> = []
  const networkResponseBodyReads: Array<{ requestId: string; maxChars?: number }> = []
  const networkRequestDetailReads: Array<{
    requestId: string
    includeResponseBody?: boolean
    maxBodyChars?: number
  }> = []
  const inspectionReads: BrowserInspectPageOptions[] = []
  const storageReads: BrowserPageStorageOptions[] = []
  const evaluatedScripts: BrowserEvaluateScriptOptions[] = []
  const fetchedResources: BrowserFetchResourceOptions[] = []
  const listedMediaSources: BrowserListMediaSourcesOptions[] = []
  const pendingEvents: BrowserPendingEventSummary[] = []
  const pageDiagnosticReads: BrowserPageDiagnosticsOptions[] = []
  let pageTargetListReads = 0
  const diagnostics = options.diagnostics
  const pageVisibilityEvents: string[] = []
  const fileReads: Array<{ path: string; startLine?: number; endLine?: number; maxChars?: number }> = []
  let isActive = active
  let isVisible = false
  let browserContext = active
    ? {
        url: 'https://example.com',
        workspaceRoot: '/tmp/browser-workspace',
      }
    : null
  const buildInspectionActions = (): BrowserPageAction[] => {
    const actions: BrowserPageAction[] = [
      {
        text: 'Sign in',
        role: 'button' as const,
        target: {
          css: 'button[data-testid="sign-in"]',
          role: 'button',
          text: 'Sign in',
          name: null,
          attributes: {
            'data-testid': 'sign-in',
          },
        },
      },
    ]

    if (options.customDropdown) {
      actions.push({
        text: 'Plan',
        role: 'combobox',
        target: {
          css: 'button[data-testid="plan-select"]',
          role: 'combobox',
          text: 'Plan',
          name: null,
          attributes: {
            'aria-haspopup': 'listbox',
            'aria-expanded': 'false',
            'data-testid': 'plan-select',
          },
        },
      })
    }

    if (options.customDropdownOptions) {
      actions.push({
        text: 'Pro Plan',
        role: 'option' as BrowserPageAction['role'],
        target: {
          css: '[role="option"][data-value="pro"]',
          role: 'option',
          text: 'Pro Plan',
          name: null,
          attributes: {
            role: 'option',
            'data-value': 'pro',
          },
        },
      })
    }

    return actions
  }

  const ctx: ToolContext = {
    abortSignal: new AbortController().signal,
    browser: {
      isActive: () => isActive,
      enterSite: async (url: string) => {
        isActive = true
        browserContext = {
          url,
          workspaceRoot: '/tmp/browser-workspace',
        }
        return browserContext
      },
      leaveSite: async () => {
        isActive = false
        isVisible = false
        browserContext = null
      },
      getContext: () => browserContext,
      showPage: async () => {
        isVisible = true
        pageVisibilityEvents.push('show')
        return {
          active: isActive,
          visible: isVisible,
          driverKind: 'webview',
          url: browserContext?.url ?? null,
          title: 'Example',
          canGoBack: false,
          canGoForward: false,
        }
      },
      hidePage: async () => {
        isVisible = false
        pageVisibilityEvents.push('hide')
        return {
          active: isActive,
          visible: isVisible,
          driverKind: 'webview',
          url: browserContext?.url ?? null,
          title: 'Example',
          canGoBack: false,
          canGoForward: false,
        }
      },
      inspectPage: async (options?: BrowserInspectPageOptions) => {
        inspectionReads.push({ ...options })
        return {
          url: browserContext?.url ?? 'https://example.com',
          title: 'Example',
          metaDescription: null,
          text: `max:${options?.maxTextChars ?? 'default'}`,
          textTruncated: false,
          headings: [],
          links: [],
          actions: buildInspectionActions(),
          formFields: [
            {
              label: 'Email',
              type: 'email',
              name: 'email',
              placeholder: 'Email',
              required: true,
              target: {
                css: 'input[name="email"]',
                role: 'textbox',
                text: 'Email',
                name: 'email',
                attributes: {
                  name: 'email',
                  type: 'email',
                },
              },
            },
            {
              label: 'Password',
              type: 'password',
              name: 'password',
              placeholder: 'Password',
              required: true,
              target: {
                css: 'input[name="password"]',
                role: 'textbox',
                text: 'Password',
                name: 'password',
                attributes: {
                  name: 'password',
                  type: 'password',
                },
              },
            },
            {
              label: 'Backup Email',
              type: 'email',
              name: 'email',
              placeholder: 'Backup Email',
              required: false,
              target: {
                css: 'input[data-testid="backup-email"]',
                role: 'textbox',
                text: 'Backup Email',
                name: 'email',
                attributes: {
                  name: 'email',
                  type: 'email',
                  'data-testid': 'backup-email',
                },
              },
            },
            {
              label: 'Remember me',
              type: 'checkbox',
              name: 'remember',
              placeholder: null,
              required: false,
              target: {
                css: 'input[name="remember"]',
                role: 'checkbox',
                text: 'Remember me',
                name: 'remember',
                attributes: {
                  name: 'remember',
                  type: 'checkbox',
                },
              },
            },
          {
            label: 'Country',
            type: 'select',
            name: 'country',
              placeholder: null,
              required: false,
              target: {
                css: 'select[name="country"]',
                role: 'combobox',
                text: 'Country',
                name: 'country',
                attributes: {
                  name: 'country',
              },
            },
          },
          {
            label: 'Upload receipt',
            type: 'file',
            name: 'receipt',
            placeholder: null,
            required: false,
            target: {
              css: 'input[type="file"][name="receipt"]',
              role: 'textbox',
              text: 'Upload receipt',
              name: 'receipt',
              attributes: {
                name: 'receipt',
                type: 'file',
                accept: 'application/pdf,image/*',
              },
            },
          },
        ],
        capturedAt: 1,
      }
      },
      captureScreenshot: async (options?: BrowserCaptureScreenshotOptions) => ({
        url: 'https://example.com',
        path: `/tmp/browser-workspace/${options?.path ?? 'shot.png'}`,
        relativePath: options?.path ?? 'shot.png',
        width: options?.width ?? 1365,
        height: options?.height ?? 768,
        bytes: 12,
        capturedAt: 1,
      }),
      performTargetAction: async (actionOptions: BrowserTargetActionOptions) => {
        targetActions.push(actionOptions)
        const href = actionOptions.target.attributes.href
        if (actionOptions.action === 'click' && href) {
          browserContext = {
            url: href,
            workspaceRoot: '/tmp/browser-workspace-external',
          }
        }

        if (options.targetActionResult) return options.targetActionResult

        return {
          action: actionOptions.action,
          url: browserContext?.url ?? 'https://example.com',
          matched: true,
          selector: actionOptions.target.css,
          text: actionOptions.target.text,
          capturedAt: 1,
        }
      },
      navigatePage: async (options: BrowserPageNavigationOptions) => {
        navigations.push(options)
        if (options.action === 'goto' && options.url) {
          browserContext = {
            url: options.url,
            workspaceRoot: '/tmp/browser-workspace-goto',
          }
        }

        return {
          action: options.action,
          navigated: options.action !== 'back',
          url: browserContext?.url ?? 'https://example.com',
          title: 'Example',
          canGoBack: true,
          canGoForward: false,
          capturedAt: 1,
        }
      },
      scrollPage: async (options?: BrowserPageScrollOptions) => {
        scrolls.push(options ?? {})
        return {
          url: browserContext?.url ?? 'https://example.com',
          scrollX: options?.x ?? 0,
          scrollY: options?.y ?? options?.amount ?? 600,
          maxScrollX: 0,
          maxScrollY: 2000,
          viewportWidth: 1365,
          viewportHeight: 768,
          capturedAt: 1,
        }
      },
      queryElements: async (options: BrowserElementQueryOptions) => {
        elementQueries.push(options)
        return {
          url: browserContext?.url ?? 'https://example.com',
          selector: options.selector,
          selectorError: null,
          count: 1,
          limit: options.limit ?? 50,
          elements: [
            {
              index: 0,
              tagName: 'button',
              text: 'Sign in',
              textTruncated: false,
              attributes: {
                'data-testid': 'sign-in',
              },
              href: null,
              value: null,
              checked: null,
              visible: true,
              target: {
                css: 'button[data-testid="sign-in"]',
                role: 'button',
                text: 'Sign in',
                name: null,
                attributes: {
                  'data-testid': 'sign-in',
                },
              },
            },
          ],
          capturedAt: 1,
        }
      },
      getPageDiagnostics: async (options?: BrowserPageDiagnosticsOptions) => {
        pageDiagnosticReads.push({ ...options })
        return diagnostics
          ? diagnostics
          : {
              url: browserContext?.url ?? 'https://example.com',
              title: 'Example',
              entries: [
                {
                  kind: 'console' as const,
                  level: 'error' as const,
                  message: `limit:${options?.limit ?? 'default'}`,
                  url: browserContext?.url ?? 'https://example.com',
                  line: 12,
                  column: null,
                  code: null,
                  capturedAt: 1,
                },
              ],
              summary: {
                total: 1,
                byLevel: { error: 1 },
                byKind: { console: 1 },
                byOrigin: { 'https://example.com': 1 },
                byStatus: {},
                byResourceType: {},
              },
              capturedAt: 1,
            }
      },
      listPageTargets: async () => {
        pageTargetListReads += 1
        return {
          driverKind: 'webview',
          activeTargetId: 'current',
          targets: [
            {
              id: 'current',
              type: 'page',
              url: browserContext?.url ?? 'https://example.com',
              title: 'Example',
              active: true,
            },
          ],
          capturedAt: 1,
        }
      },
      switchPageTarget: async (options: BrowserSwitchPageTargetOptions) => {
        switchedTargets.push(options)
        return {
          driverKind: 'external',
          activeTargetId: options.targetId,
          target: {
            id: options.targetId,
            type: 'page',
            url: 'https://example.com/docs',
            title: 'Docs',
            active: true,
          },
          targets: [
            {
              id: 'current',
              type: 'page',
              url: browserContext?.url ?? 'https://example.com',
              title: 'Example',
              active: false,
            },
            {
              id: options.targetId,
              type: 'page',
              url: 'https://example.com/docs',
              title: 'Docs',
              active: true,
            },
          ],
          url: 'https://example.com/docs',
          title: 'Docs',
          capturedAt: 1,
        }
      },
      typeText: async (options: { text: string }) => {
        textInputs.push(options.text)
        return {
          url: browserContext?.url ?? 'https://example.com',
          textLength: options.text.length,
          capturedAt: 1,
        }
      },
      pressKey: async (options: BrowserPressKeyOptions) => {
        keyPresses.push(options)
        return {
          url: browserContext?.url ?? 'https://example.com',
          key: options.key,
          repeat: options.repeat ?? 1,
          capturedAt: 1,
        }
      },
      moveMouse: async (options: BrowserMoveMouseOptions) => {
        mouseMoves.push(options)
        return {
          url: browserContext?.url ?? 'https://example.com',
          x: options.x,
          y: options.y,
          capturedAt: 1,
        }
      },
      clickCoordinates: async (options: BrowserClickCoordinatesOptions) => {
        coordinateClicks.push(options)
        return {
          url: browserContext?.url ?? 'https://example.com',
          x: options.x,
          y: options.y,
          button: options.button ?? 'left',
          clickCount: options.clickCount ?? 1,
          capturedAt: 1,
        }
      },
      dragTargets: async (options: BrowserDragOptions) => {
        dragActions.push(options)
        return {
          url: browserContext?.url ?? 'https://example.com',
          matched: true,
          source: {
            matched: true,
            selector: options.source.css ?? null,
            text: null,
            point: { x: 10, y: 20 },
          },
          target: {
            matched: true,
            selector: options.target.css ?? null,
            text: null,
            point: { x: 120, y: 160 },
          },
          startX: 10,
          startY: 20,
          endX: 120,
          endY: 160,
          steps: options.steps ?? 10,
          failureReason: null,
          capturedAt: 1,
        }
      },
      waitForSelector: async (options: BrowserWaitForSelectorOptions) => {
        const record: BrowserWaitForSelectorOptions = { selector: options.selector }
        if (options.state !== undefined) record.state = options.state
        if (options.visible !== undefined) record.visible = options.visible
        if (options.timeoutMs !== undefined) record.timeoutMs = options.timeoutMs
        waitedSelectors.push(record)
        return {
          url: browserContext?.url ?? 'https://example.com',
          selector: options.selector,
          state: options.state ?? (options.visible ? 'visible' : 'attached'),
          matched: true,
          visible: options.visible === true,
          count: 1,
          elapsedMs: 20,
          target: {
            css: options.selector,
            role: null,
            text: null,
            name: null,
            attributes: {},
          },
          capturedAt: 1,
        }
      },
      waitForPage: async (options: BrowserPageWaitOptions) => {
        pageWaits.push(options)
        return {
          url: browserContext?.url ?? 'https://example.com',
          loadState: 'complete',
          requestedLoadState: options.loadState ?? null,
          urlPattern: options.urlPattern ?? null,
          functionExpression: options.functionExpression ?? null,
          functionResult: options.functionExpression ? true : null,
          text: options.text ?? null,
          matched: true,
          durationMs: options.durationMs ?? 0,
          timeoutMs: options.timeoutMs ?? 5000,
          elapsedMs: options.durationMs ?? 0,
          timedOut: false,
          capturedAt: 1,
        }
      },
      setViewport: async (options: BrowserViewportOptions) => {
        viewportChanges.push(options)
        return {
          url: browserContext?.url ?? 'https://example.com',
          width: options.width,
          height: options.height,
          capturedAt: 1,
        }
      },
      setPageZoom: async (options: BrowserPageZoomOptions) => {
        pageZoomChanges.push(options)
        const previousZoomFactor = 1
        const zoomFactor =
          options.action === 'set'
            ? options.zoomFactor ?? previousZoomFactor
            : options.action === 'in'
              ? previousZoomFactor + (options.step ?? 0.1)
              : options.action === 'out'
                ? previousZoomFactor - (options.step ?? 0.1)
                : 1

        return {
          url: browserContext?.url ?? 'https://example.com',
          zoomFactor,
          previousZoomFactor,
          capturedAt: 1,
        }
      },
      configureNetwork: async (options: {
        offline?: boolean
        extraHTTPHeaders?: Record<string, string>
        blockedURLPatterns?: string[]
        blockedResourceTypes?: string[]
        mockResponses?: Array<{
          urlPattern: string
          status?: number
          contentType?: string
          body?: string
          headers?: Record<string, string>
        }>
      }) => {
        networkControls.push(options)
        return {
          url: browserContext?.url ?? 'https://example.com',
          offline: options.offline ?? false,
          extraHTTPHeaders: options.extraHTTPHeaders ?? {},
          blockedURLPatterns: options.blockedURLPatterns ?? [],
          blockedResourceTypes: options.blockedResourceTypes ?? [],
          mockResponses: options.mockResponses ?? [],
          capturedAt: 1,
        }
      },
      readNetworkResponseBody: async (options: { requestId: string; maxChars?: number }) => {
        networkResponseBodyReads.push(options)
        return {
          url: browserContext?.url ?? 'https://example.com',
          requestId: options.requestId,
          body: '{"ok"',
          base64Encoded: false,
          bodyLength: 11,
          returnedChars: options.maxChars ?? 5,
          bodyTruncated: true,
          capturedAt: 1,
        }
      },
      readNetworkRequestDetails: async (options: {
        requestId: string
        includeResponseBody?: boolean
        maxBodyChars?: number
      }) => {
        networkRequestDetailReads.push(options)
        return {
          url: browserContext?.url ?? 'https://example.com',
          requestId: options.requestId,
          request: {
            method: 'POST',
            url: 'https://example.com/api/profile',
            headers: {
              'Content-Type': 'application/json',
            },
            postData: '{"name":"Ada"}',
            resourceType: 'Fetch',
            timestamp: 10,
            wallTime: 1_700_000_000.5,
          },
          response: {
            status: 201,
            statusText: 'Created',
            headers: {
              'Content-Type': 'application/json',
            },
            mimeType: 'application/json',
            protocol: 'h2',
            fromDiskCache: false,
            fromServiceWorker: true,
            encodedDataLength: 456,
            remoteIPAddress: '203.0.113.10',
            remotePort: 443,
            timing: {
              requestTime: 10,
              receiveHeadersEnd: 42.5,
            },
          },
          failure: null,
          durationMs: 200,
          responseBody: options.includeResponseBody
            ? {
                body: '{"ok"',
                base64Encoded: false,
                bodyLength: 11,
                returnedChars: options.maxBodyChars ?? 5,
                bodyTruncated: true,
              }
            : undefined,
          capturedAt: 1,
        }
      },
      configureEmulation: async (options: {
        colorScheme?: 'light' | 'dark' | 'no-preference'
        reducedMotion?: 'reduce' | 'no-preference'
        timezoneId?: string
        locale?: string
        geolocation?: {
          latitude: number
          longitude: number
          accuracy?: number
        }
        cpuThrottlingRate?: number
        networkThrottling?: 'none' | 'slow-3g' | 'fast-3g' | 'slow-4g' | 'fast-4g'
      }) => {
        emulationControls.push(options)
        return {
          url: browserContext?.url ?? 'https://example.com',
          colorScheme: options.colorScheme ?? 'no-preference',
          reducedMotion: options.reducedMotion ?? 'no-preference',
          timezoneId: options.timezoneId ?? null,
          locale: options.locale ?? null,
          geolocation: options.geolocation ?? null,
          cpuThrottlingRate: options.cpuThrottlingRate ?? 1,
          networkThrottling: options.networkThrottling ?? 'none',
          capturedAt: 1,
        }
      },
      readPageStorage: async (options?: BrowserPageStorageOptions) => {
        storageReads.push(options ?? {})
        return {
          url: browserContext?.url ?? 'https://example.com',
          localStorage: [
            {
              name: 'theme',
              value: 'dark',
              valueTruncated: false,
            },
          ],
          sessionStorage: [],
          cookies: options?.includeCookies
            ? [
                {
                  name: 'seen',
                  value: '1',
                  valueTruncated: false,
                },
              ]
            : undefined,
          capturedAt: 1,
        }
      },
      evaluateScript: async (options: BrowserEvaluateScriptOptions) => {
        evaluatedScripts.push(options)
        return {
          url: browserContext?.url ?? 'https://example.com',
          ok: true,
          mode: options.mode ?? 'expression',
          result: {
            title: 'Example',
          },
          resultText: '{\\n  "title": "Example"\\n}',
          resultTruncated: false,
          error: null,
          durationMs: 2,
          capturedAt: 1,
        }
      },
      startPerformanceTrace: async (options: { reload?: boolean; autoStopMs?: number | null }) => {
        performanceCalls.push({ kind: 'start', options })
        return {
          status: 'completed' as const,
          url: browserContext?.url ?? 'https://example.com',
          summary: 'trace summary with insight list',
          insightSetIds: ['NAV-1'],
          rawTracePath: '/tmp/browser-workspace/artifacts/performance/trace-test.json.gz',
          rawTraceRelativePath: 'artifacts/performance/trace-test.json.gz',
          durationMs: 5000,
          capturedAt: 1,
        }
      },
      stopPerformanceTrace: async () => {
        performanceCalls.push({ kind: 'stop' })
        return {
          url: browserContext?.url ?? 'https://example.com',
          summary: 'trace summary with insight list',
          insightSetIds: ['NAV-1'],
          rawTracePath: '/tmp/browser-workspace/artifacts/performance/trace-test.json.gz',
          rawTraceRelativePath: 'artifacts/performance/trace-test.json.gz',
          durationMs: 1200,
          capturedAt: 1,
        }
      },
      analyzePerformanceInsight: async (options: { insightSetId: string; insightName: string }) => {
        performanceCalls.push({ kind: 'insight', options })
        return {
          insightSetId: options.insightSetId,
          insightName: options.insightName,
          output: 'insight detail',
          capturedAt: 1,
        }
      },
      captureHeapSnapshot: async (options?: { path?: string }) => {
        performanceCalls.push({ kind: 'heapsnapshot', options })
        return {
          url: browserContext?.url ?? 'https://example.com',
          path: `/tmp/browser-workspace/${options?.path ?? 'artifacts/memory/heap-test.heapsnapshot'}`,
          relativePath: options?.path ?? 'artifacts/memory/heap-test.heapsnapshot',
          bytes: 2048,
          capturedAt: 1,
        }
      },
      startScreencast: async (options?: { maxWidth?: number; everyNthFrame?: number }) => {
        screencastCalls.push({ kind: 'start', options })
        return {
          url: browserContext?.url ?? 'https://example.com',
          status: 'recording' as const,
          startedAt: 1,
          note: 'recording',
        }
      },
      stopScreencast: async (options?: { name?: string }) => {
        screencastCalls.push({ kind: 'stop', options })
        return {
          url: browserContext?.url ?? 'https://example.com',
          path: '/tmp/browser-workspace/artifacts/recordings/screencast-test.gif',
          relativePath: 'artifacts/recordings/screencast-test.gif',
          frameCount: 12,
          durationMs: 3200,
          bytes: 20480,
          frameLimitReached: false,
          capturedAt: 1,
        }
      },
      listPendingEvents: async () => ({
        pending: pendingEvents,
        capturedAt: Date.now(),
      }),
      handleDialog: async (options: BrowserHandleDialogOptions) => ({
        handled: true,
        eventId: 'pending-1',
        accept: options.accept,
        promptText: options.promptText ?? '',
      }),
      handleDownload: async (options: BrowserHandleDownloadOptions) => ({
        handled: true,
        eventId: 'pending-1',
        action: options.action,
        savePath: options.savePath ?? null,
        state: options.action,
      }),
      handlePermission: async (options: BrowserHandlePermissionOptions) => ({
        handled: true,
        eventId: 'pending-1',
        granted: options.grant,
      }),
      uploadFile: async (options: BrowserUploadFileOptions) => ({
        matched: true,
        selector: options.target.css,
        files: [options.filePath],
        capturedAt: Date.now(),
      }),
      fetchResource: async (options: BrowserFetchResourceOptions) => {
        fetchedResources.push(options)
        return {
          url: options.url,
          path: `/tmp/browser-workspace/${options.savePath}`,
          relativePath: options.savePath,
          mimeType: 'image/jpeg',
          bytes: 128,
          status: 200,
          capturedAt: Date.now(),
        }
      },
      listMediaSources: async (options: BrowserListMediaSourcesOptions = {}) => {
        listedMediaSources.push(options)
        return {
          url: browserContext?.url ?? 'https://example.com',
          items: [
            {
              kind: 'image',
              url: 'https://example.com/hero.jpg',
              fetchable: true,
              tagName: 'img',
              attribute: 'src',
              alt: 'Hero',
              width: 640,
              height: 360,
            },
          ],
          truncated: false,
          capturedAt: Date.now(),
        }
      },
      listFiles: async (options?: { path?: string; limit?: number }) =>
        [...files.keys()]
          .filter((path) => {
            if (!options?.path || options.path === '.') return true

            return path === options.path || path.startsWith(`${options.path}/`)
          })
          .slice(0, options?.limit ?? 100)
          .map((path) => ({
            path: `/tmp/browser-workspace/${path}`,
            type: 'file' as const,
          })),
      readFile: async (
        path: string,
        startLine?: number,
        endLine?: number,
        maxChars?: number
      ) => {
        fileReads.push({ path, startLine, endLine, maxChars })
        return {
          path,
          content:
            files.get(path)?.slice(0, maxChars ?? Number.POSITIVE_INFINITY)
            ?? (() => {
              throw new Error(`missing file: ${path}`)
            })(),
          totalLines: 1,
          startLine: 1,
          endLine: 1,
          totalChars: 12,
          returnedChars: 12,
          truncated: false,
        }
      },
      writeFile: async (path: string, content: string, options?: { overwrite?: boolean }) => {
        const created = !files.has(path)
        if (!created && options?.overwrite !== true) {
          throw new Error(`file exists: ${path}`)
        }

        files.set(path, content)
        return {
          path: `/tmp/browser-workspace/${path}`,
          bytes: content.length,
          created,
        }
      },
    },
  } as any

  return {
    ctx,
    files,
    targetActions,
    navigations,
    scrolls,
    elementQueries,
    textInputs,
    keyPresses,
    mouseMoves,
    coordinateClicks,
    dragActions,
    waitedSelectors,
    pageWaits,
    switchedTargets,
    viewportChanges,
    pageZoomChanges,
    emulationControls,
    performanceCalls,
    screencastCalls,
    networkControls,
    networkResponseBodyReads,
    networkRequestDetailReads,
    inspectionReads,
    storageReads,
    evaluatedScripts,
    fetchedResources,
    listedMediaSources,
    pendingEvents,
    pageDiagnosticReads,
    get pageTargetListReads() {
      return pageTargetListReads
    },
    pageVisibilityEvents,
    fileReads,
  }
}

test('enter_browser_site opens a browser page session', async () => {
  const harness = createBrowserHarness(false)
  const result = await browserTools.enter_browser_site.execute(
    { url: 'https://example.com' },
    harness.ctx
  )

  assert.equal((result as { active: boolean }).active, true)
  assert.equal((result as { browserContext: { url: string } }).browserContext.url, 'https://example.com')
  assert.equal(
    (result as { workspaceManifest: { siteUrl: string; workspaceRoot: string } }).workspaceManifest.siteUrl,
    'https://example.com'
  )
  assert.equal(
    harness.files.has('manifest.json'),
    true
  )
})

test('browser page visibility tools show and hide the active page window', async () => {
  assert.equal(browserTools.browser_show_page.isAvailable?.(createBrowserHarness(false).ctx), false)
  assert.equal(browserTools.browser_hide_page.isAvailable?.(createBrowserHarness(false).ctx), false)

  const harness = createBrowserHarness(true)
  const showResult = await browserTools.browser_show_page.execute({}, harness.ctx)
  const hideResult = await browserTools.browser_hide_page.execute({}, harness.ctx)

  assert.equal((showResult as { visible: boolean }).visible, true)
  assert.equal((hideResult as { visible: boolean }).visible, false)
  assert.deepEqual(harness.pageVisibilityEvents, ['show', 'hide'])
})

test('browser_inspect_page requires an active browser session and forwards limits', async () => {
  assert.equal(browserTools.browser_inspect_page.isAvailable?.(createBrowserHarness(false).ctx), false)
  assert.equal(browserTools.browser_inspect_page.isAvailable?.(createBrowserHarness(true).ctx), true)

  const result = await browserTools.browser_inspect_page.execute(
    {
      maxTextChars: 42,
      includeHtml: true,
      maxHtmlChars: 100,
    },
    createBrowserHarness(true).ctx
  )

  assert.equal((result as { text: string }).text, 'max:42')
})

test('browser_observe_actions returns cacheable action candidates from inspection', async () => {
  assert.equal(browserTools.browser_observe_actions.isAvailable?.(createBrowserHarness(false).ctx), false)
  assert.equal(browserTools.browser_observe_actions.isAvailable?.(createBrowserHarness(true).ctx), true)

  const harness = createBrowserHarness(true)
  const result = await browserTools.browser_observe_actions.execute(
    {
      instruction: 'email',
      limit: 2,
    },
    harness.ctx
  )

  const candidates = (result as {
    candidates: Array<{
      id: string
      actionId: string
      method: string
      description: string
      source: string
      requiresValue: boolean
      arguments: string[]
      preview: {
        label: string
        target: string
        command: string
        requiresValue: boolean
        twoStep: boolean
      }
      replay: {
        tool: string
        input: {
          action: string
          targetAction: string
          target: { css: string | null; text: string | null }
        }
      }
      actionInput: {
        action: string
        targetAction: string
        target: { css: string | null; text: string | null }
      }
    }>
  }).candidates

  assert.equal(candidates.length, 2)
  assert.deepEqual(
    candidates.map((candidate) => ({
      method: candidate.method,
      source: candidate.source,
      css: candidate.actionInput.target.css,
      text: candidate.actionInput.target.text,
      actionId: candidate.actionId,
      preview: candidate.preview,
      replayTool: candidate.replay.tool,
      replayTargetAction: candidate.replay.input.targetAction,
      replayCss: candidate.replay.input.target.css,
      requiresValue: candidate.requiresValue,
      arguments: candidate.arguments,
    })),
    [
      {
        method: 'fill',
        source: 'form_field',
        css: 'input[name="email"]',
        text: 'Email',
        actionId: 'form_field-0:fill:input[name="email"]',
        preview: {
          label: 'Fill Email',
          target: 'input[name="email"]',
          command: 'browser_act target fill input[name="email"]',
          requiresValue: true,
          twoStep: false,
        },
        replayTool: 'browser_act',
        replayTargetAction: 'fill',
        replayCss: 'input[name="email"]',
        requiresValue: true,
        arguments: ['value'],
      },
      {
        method: 'fill',
        source: 'form_field',
        css: 'input[data-testid="backup-email"]',
        text: 'Backup Email',
        actionId: 'form_field-2:fill:input[data-testid="backup-email"]',
        preview: {
          label: 'Fill Backup Email',
          target: 'input[data-testid="backup-email"]',
          command: 'browser_act target fill input[data-testid="backup-email"]',
          requiresValue: true,
          twoStep: false,
        },
        replayTool: 'browser_act',
        replayTargetAction: 'fill',
        replayCss: 'input[data-testid="backup-email"]',
        requiresValue: true,
        arguments: ['value'],
      },
    ]
  )
})

test('browser_observe_actions forwards ignoreSelectors to inspection', async () => {
  const harness = createBrowserHarness(true)
  await browserTools.browser_observe_actions.execute(
    {
      instruction: 'email',
      ignoreSelectors: ['[data-testid="backup-email"]'],
      limit: 5,
    },
    harness.ctx
  )

  assert.deepEqual(harness.inspectionReads, [
    {
      maxTextChars: 2_000,
      maxElements: 80,
      ignoreSelectors: ['[data-testid="backup-email"]'],
    },
  ])
})

test('browser_observe_actions treats native selects as value-taking select candidates', async () => {
  const harness = createBrowserHarness(true)
  const result = await browserTools.browser_observe_actions.execute(
    {
      instruction: 'country',
      limit: 1,
    },
    harness.ctx
  )

  const [candidate] = (result as {
    candidates: Array<{
      method: string
      requiresValue: boolean
      arguments: string[]
      actionInput: {
        targetAction: string
        target: { css: string | null; role: string | null }
      }
    }>
  }).candidates

  assert.deepEqual(
    {
      method: candidate?.method,
      targetAction: candidate?.actionInput.targetAction,
      css: candidate?.actionInput.target.css,
      role: candidate?.actionInput.target.role,
      requiresValue: candidate?.requiresValue,
      arguments: candidate?.arguments,
    },
    {
      method: 'select',
      targetAction: 'select',
      css: 'select[name="country"]',
      role: 'combobox',
      requiresValue: true,
      arguments: ['value'],
    }
  )
})

test('browser_observe_actions treats checkbox fields as check candidates', async () => {
  const harness = createBrowserHarness(true)
  const result = await browserTools.browser_observe_actions.execute(
    {
      instruction: 'remember',
      limit: 1,
    },
    harness.ctx
  )

  const [candidate] = (result as {
    candidates: Array<{
      method: string
      requiresValue: boolean
      arguments: string[]
      actionInput: {
        targetAction: string
        target: { css: string | null; role: string | null }
      }
    }>
  }).candidates

  assert.deepEqual(
    {
      method: candidate?.method,
      targetAction: candidate?.actionInput.targetAction,
      css: candidate?.actionInput.target.css,
      role: candidate?.actionInput.target.role,
      requiresValue: candidate?.requiresValue,
      arguments: candidate?.arguments,
    },
    {
      method: 'check',
      targetAction: 'check',
      css: 'input[name="remember"]',
      role: 'checkbox',
      requiresValue: false,
      arguments: [],
    }
  )
})

test('browser_observe_actions treats file inputs as upload candidates', async () => {
  const harness = createBrowserHarness(true)
  const result = await browserTools.browser_observe_actions.execute(
    {
      instruction: 'receipt',
      limit: 1,
    },
    harness.ctx
  )

  const [candidate] = (result as {
    candidates: Array<{
      method: string
      requiresValue: boolean
      arguments: string[]
      actionInput?: unknown
      replay: {
        tool: string
        input: {
          target: { css: string | null; attributes: Record<string, string> }
          filePath?: string
        }
      }
      preview: {
        command: string
      }
    }>
  }).candidates

  assert.deepEqual(
    {
      method: candidate?.method,
      replayTool: candidate?.replay.tool,
      replayCss: candidate?.replay.input.target.css,
      filePath: candidate?.replay.input.filePath,
      accept: candidate?.replay.input.target.attributes.accept,
      actionInput: candidate?.actionInput,
      requiresValue: candidate?.requiresValue,
      arguments: candidate?.arguments,
      command: candidate?.preview.command,
    },
    {
      method: 'upload',
      replayTool: 'browser_upload_file',
      replayCss: 'input[type="file"][name="receipt"]',
      filePath: '',
      accept: 'application/pdf,image/*',
      actionInput: undefined,
      requiresValue: true,
      arguments: ['filePath'],
      command: 'browser_upload_file input[type="file"][name="receipt"] <filePath>',
    }
  )
})

test('browser_observe_actions marks custom dropdown triggers as two-step click candidates', async () => {
  const harness = createBrowserHarness(true, { customDropdown: true })
  const result = await browserTools.browser_observe_actions.execute(
    {
      instruction: 'plan',
      limit: 1,
    },
    harness.ctx
  )

  const [candidate] = (result as {
    candidates: Array<{
      method: string
      twoStep: boolean
      requiresValue: boolean
      arguments: string[]
      actionInput: {
        targetAction: string
        target: { css: string | null; role: string | null; attributes: Record<string, string> }
      }
    }>
  }).candidates

  assert.deepEqual(
    {
      method: candidate?.method,
      targetAction: candidate?.actionInput.targetAction,
      css: candidate?.actionInput.target.css,
      role: candidate?.actionInput.target.role,
      hasPopup: candidate?.actionInput.target.attributes['aria-haspopup'],
      twoStep: candidate?.twoStep,
      requiresValue: candidate?.requiresValue,
      arguments: candidate?.arguments,
    },
    {
      method: 'click',
      targetAction: 'click',
      css: 'button[data-testid="plan-select"]',
      role: 'combobox',
      hasPopup: 'listbox',
      twoStep: true,
      requiresValue: false,
      arguments: [],
    }
  )
})

test('browser_observe_actions prioritizes expanded dropdown options over their trigger', async () => {
  const harness = createBrowserHarness(true, {
    customDropdown: true,
    customDropdownOptions: true,
  })
  const result = await browserTools.browser_observe_actions.execute(
    {
      instruction: 'plan',
      limit: 2,
    },
    harness.ctx
  )

  const candidates = (result as {
    candidates: Array<{
      method: string
      description: string
      twoStep: boolean
      actionInput: {
        targetAction: string
        target: { css: string | null; role: string | null; text: string | null }
      }
    }>
  }).candidates

  assert.deepEqual(
    candidates.map((candidate) => ({
      method: candidate.method,
      targetAction: candidate.actionInput.targetAction,
      css: candidate.actionInput.target.css,
      role: candidate.actionInput.target.role,
      text: candidate.actionInput.target.text,
      twoStep: candidate.twoStep,
    })),
    [
      {
        method: 'click',
        targetAction: 'click',
        css: '[role="option"][data-value="pro"]',
        role: 'option',
        text: 'Pro Plan',
        twoStep: false,
      },
      {
        method: 'click',
        targetAction: 'click',
        css: 'button[data-testid="plan-select"]',
        role: 'combobox',
        text: 'Plan',
        twoStep: true,
      },
    ]
  )
})

test('browser_capture_screenshot saves into the active browser workspace', async () => {
  const harness = createBrowserHarness(true)
  const result = await browserTools.browser_capture_screenshot.execute(
    {
      path: 'artifacts/home.png',
      width: 800,
      height: 600,
    },
    harness.ctx
  )

  assert.deepEqual(result, {
    url: 'https://example.com',
    path: '/tmp/browser-workspace/artifacts/home.png',
    relativePath: 'artifacts/home.png',
    width: 800,
    height: 600,
    bytes: 12,
    capturedAt: 1,
  })
})

test('browser file tools require bounded inputs and forward overwrite intent', async () => {
  const harness = createBrowserHarness(true)
  assert.ok(browserTools.browser_files)
  for (const legacyName of [
    'browser_list_files',
    'browser_list_artifacts',
    'browser_read_file',
    'browser_write_file',
    'browser_write_artifact',
    'browser_save_page_snapshot',
  ]) {
    assert.equal(
      (browserTools as Record<string, unknown>)[legacyName],
      undefined,
      `${legacyName} should be folded into browser_files`
    )
  }
  assert.equal(
    browserTools.browser_files.schema.safeParse({ action: 'read_file', path: 'snapshot.json' })
      .success,
    true
  )
  assert.equal(
    browserTools.browser_files.schema.safeParse({
      action: 'read_file',
      path: 'snapshot.json',
      maxChars: 200,
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_files.schema.safeParse({ action: 'list_files', recursive: true, limit: 20 }).success,
    false
  )
  assert.equal(
    browserTools.browser_files.schema.safeParse({
      action: 'list_files',
      recursive: true,
      maxDepth: 2,
      limit: 20,
    }).success,
    true
  )

  const result = await browserTools.browser_files.execute(
    {
      action: 'write_file',
      path: 'recipe.json',
      content: '{}',
      overwrite: true,
    },
    harness.ctx
  )

  assert.equal((result as { created: boolean }).created, true)

  const routedRead = await browserTools.browser_files.execute(
    {
      action: 'read_file',
      path: 'recipe.json',
      maxChars: 10,
    },
    harness.ctx
  )
  const routedList = await browserTools.browser_files.execute(
    {
      action: 'list_files',
      limit: 10,
    },
    harness.ctx
  )

  assert.equal((routedRead as { content: string }).content, '{}')
  assert.equal((routedList as Array<{ path: string }>).some((entry) => entry.path.endsWith('recipe.json')), true)

  const defaultBoundedRead = await browserTools.browser_files.execute(
    {
      action: 'read_file',
      path: 'recipe.json',
    },
    harness.ctx
  )
  assert.equal((defaultBoundedRead as { content: string }).content, '{}')
  assert.deepEqual(harness.fileReads.at(-1), {
    path: 'recipe.json',
    startLine: undefined,
    endLine: undefined,
    maxChars: 200_000,
  })
})

test('browser target action and recipe runner execute controlled page steps', async () => {
  const harness = createBrowserHarness(true)

  for (const legacyName of [
    'browser_generate_recipe_skeleton',
    'browser_generate_recipe_skeleton_from_snapshot',
    'browser_read_recipe_skeleton',
    'browser_run_recipe_skeleton',
    'browser_read_recipe_run',
    'browser_rerun_recipe_from_run',
  ]) {
    assert.equal(
      (browserTools as Record<string, unknown>)[legacyName],
      undefined,
      `${legacyName} should be folded into browser_recipe`
    )
  }
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'target',
      targetAction: 'fill',
      target: {
        css: 'input[name="email"]',
      },
    }).success,
    false
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'target',
      targetAction: 'click',
      target: {
        ref: '@e3',
      },
    }).success,
    true
  )

  const directAction = await browserTools.browser_act.execute(
    {
      action: 'target',
      targetAction: 'click',
      target: {
        css: 'button[data-testid="sign-in"]',
        role: 'button',
        text: 'Sign in',
        name: null,
        attributes: {
          'data-testid': 'sign-in',
        },
      },
    },
    harness.ctx
  )
  const framedAction = await browserTools.browser_act.execute(
    {
      action: 'target',
      targetAction: 'click',
      target: {
        ref: '@e14',
        css: 'button[data-testid="pay"]',
        role: 'button',
        text: 'Pay',
        name: null,
        frame: {
          css: 'iframe[name="checkout"]',
          name: 'checkout',
          title: null,
          url: null,
        },
        attributes: {
          'data-testid': 'pay',
        },
      },
    },
    harness.ctx
  )
  const refAction = await browserTools.browser_act.execute(
    {
      action: 'target',
      targetAction: 'click',
      target: {
        ref: '@e3',
      },
    },
    harness.ctx
  )
  await browserTools.browser_recipe.execute(
    {
      action: 'generate_skeleton',
      maxTextChars: 120,
    },
    harness.ctx
  )
  await assert.rejects(
    browserTools.browser_recipe.execute(
      {
        action: 'run_skeleton',
        path: 'pages/example.json',
      },
      harness.ctx
    ),
    /recipes\/ 目录下的 JSON 文件/
  )
  const dryRun = await browserTools.browser_recipe.execute(
    {
      action: 'run_skeleton',
      path: 'recipes/example-skeleton.json',
      dryRun: true,
      inputs: {
        email: 'person@example.com',
      },
    },
    harness.ctx
  )
  const recipePreview = await browserTools.browser_recipe.execute(
    {
      action: 'read_skeleton',
      path: 'recipes/example-skeleton.json',
      inputs: {
        email: 'person@example.com',
      },
    },
    harness.ctx
  )

  assert.equal((directAction as { matched: boolean }).matched, true)
  assert.equal((framedAction as { matched: boolean }).matched, true)
  assert.deepEqual(harness.targetActions[1]?.target.frame, {
    css: 'iframe[name="checkout"]',
    name: 'checkout',
    title: null,
    url: null,
  })
  assert.equal((refAction as { matched: boolean }).matched, true)
  assert.equal(harness.targetActions[2]?.target.ref, '@e3')
  assert.equal((dryRun as { dryRun: boolean }).dryRun, true)
  assert.equal((dryRun as { readyStepCount: number }).readyStepCount, 3)
  assert.equal((dryRun as { missingInputCount: number }).missingInputCount, 1)
  assert.deepEqual(
    (dryRun as { missingInputs: Array<{ name: string; stepId: string }> }).missingInputs,
    [
      {
        stepId: 'fill-field-password',
        name: 'password',
        label: 'Password',
        type: 'password',
        required: true,
      },
    ]
  )
  assert.equal(
    (recipePreview as { summary: { missingInputCount: number } }).summary.missingInputCount,
    1
  )
  assert.deepEqual(
    (recipePreview as { summary: { requiredInputNames: string[] } }).summary.requiredInputNames,
    ['email', 'password']
  )
  assert.deepEqual(
    harness.targetActions.map((action) => action.action),
    ['click', 'click', 'click']
  )
  await assert.rejects(
    browserTools.browser_recipe.execute(
      {
        action: 'run_skeleton',
        path: 'recipes/example-skeleton.json',
        inputs: {
          email: 'person@example.com',
        },
      },
      harness.ctx
    ),
    /recipe 输入缺失：password/
  )
  assert.deepEqual(
    harness.targetActions.map((action) => action.action),
    ['click', 'click', 'click']
  )
  await assert.rejects(
    browserTools.browser_recipe.execute(
      {
        action: 'run_skeleton',
        path: 'recipes/example-skeleton.json',
        inputs: {
          email: 'person@example.com',
          password: '%password%',
        },
        saveRun: false,
        saveSnapshots: false,
      },
      harness.ctx
    ),
    /recipe 变量缺失：password/
  )
  assert.deepEqual(
    harness.targetActions.map((action) => action.action),
    ['click', 'click', 'click']
  )
  const recipeRun = await browserTools.browser_recipe.execute(
    {
      action: 'run_skeleton',
      path: 'recipes/example-skeleton.json',
      inputs: {
        email: 'person@example.com',
        password: '%password%',
        remember: 'true',
        country: 'Canada',
      },
      variables: {
        password: 'secret-pass',
      },
    },
    harness.ctx
  )

  assert.equal((recipeRun as { executedStepCount: number }).executedStepCount, 6)
  assert.deepEqual(
    (recipeRun as { requiredInputNames: string[] }).requiredInputNames,
    ['email', 'password']
  )
  assert.deepEqual(
    (recipeRun as { optionalInputNames: string[] }).optionalInputNames,
    ['email_2', 'remember', 'country']
  )
  assert.deepEqual((recipeRun as { unusedInputNames: string[] }).unusedInputNames, [])
  assert.equal(
    (recipeRun as { runArtifact: { kind: string; relativePath: string } }).runArtifact.kind,
    'run'
  )
  const runArtifactPath = (recipeRun as {
    runArtifact: { relativePath: string }
  }).runArtifact.relativePath
  assert.equal(
    runArtifactPath.startsWith('runs/'),
    true
  )
  assert.equal([...harness.files.keys()].some((path) => path.startsWith('runs/')), true)
  const runRecordContent = harness.files.get(runArtifactPath) ?? '{}'
  assert.equal(runRecordContent.includes('secret-pass'), false)
  const runRecord = JSON.parse(runRecordContent) as {
    usedVariableNames: string[]
    unusedVariableNames: string[]
    snapshotArtifacts: {
      before: Nullable<{ relativePath: string }>
      after: Nullable<{ relativePath: string }>
    }
    snapshotSaveSkippedReason: Nullable<string>
    stepResults: Array<{ status: string }>
  }
  assert.deepEqual(runRecord.usedVariableNames, ['password'])
  assert.deepEqual(runRecord.unusedVariableNames, [])
  assert.equal(runRecord.snapshotArtifacts.before?.relativePath.startsWith('pages/'), true)
  assert.equal(runRecord.snapshotArtifacts.after?.relativePath.startsWith('pages/'), true)
  assert.equal(runRecord.snapshotSaveSkippedReason, null)
  assert.deepEqual(
    runRecord.stepResults.map((step) => step.status),
    ['executed', 'executed', 'executed', 'skipped', 'executed', 'executed', 'executed']
  )
  const readRun = await browserTools.browser_recipe.execute(
    {
      action: 'read_run',
      path: runArtifactPath,
    },
    harness.ctx
  )
  assert.equal(
    (readRun as { summary: { recipePath: string } }).summary.recipePath,
    'recipes/example-skeleton.json'
  )
  assert.equal(
    (readRun as { summary: { executedStepCount: number } }).summary.executedStepCount,
    6
  )
  assert.deepEqual(
    (readRun as { summary: { usedVariableNames: string[] } }).summary.usedVariableNames,
    ['password']
  )
  assert.deepEqual(
    (readRun as { summary: { unusedVariableNames: string[] } }).summary.unusedVariableNames,
    []
  )
  assert.equal(JSON.stringify((readRun as { summary: unknown }).summary).includes('secret-pass'), false)
  const actionCountBeforeRerun = harness.targetActions.length
  const rerunDryRun = await browserTools.browser_recipe.execute(
    {
      action: 'rerun_from_run',
      path: runArtifactPath,
      dryRun: true,
      inputs: {
        email: 'person@example.com',
        password: '%password%',
        email_2: 'backup@example.com',
        remember: 'true',
        country: 'Canada',
      },
      variables: {
        password: 'secret-pass',
      },
    },
    harness.ctx
  )
  assert.equal((rerunDryRun as { dryRun: boolean }).dryRun, true)
  assert.equal((rerunDryRun as { readyStepCount: number }).readyStepCount, 7)
  assert.equal(harness.targetActions.length, actionCountBeforeRerun)
  assert.deepEqual(
    harness.targetActions.map((action) => action.action),
    ['click', 'click', 'click', 'fill', 'fill', 'fill', 'fill', 'click']
  )
  assert.equal(harness.targetActions[3].value, 'person@example.com')
  assert.equal(harness.targetActions[3].target.css, 'input[name="email"]')
  assert.equal(harness.targetActions[4].value, 'secret-pass')
  assert.equal(harness.targetActions[4].target.css, 'input[name="password"]')
  assert.equal(harness.targetActions[5].value, 'true')
  assert.equal(harness.targetActions[5].target.role, 'checkbox')
  assert.equal(harness.targetActions[6].value, 'Canada')
  assert.equal(harness.targetActions[6].target.role, 'combobox')
  assert.equal(harness.targetActions[7].target.css, 'button[data-testid="sign-in"]')
})

test('browser target action tools route explicit focus and hover actions', async () => {
  const harness = createBrowserHarness(true)

  await browserTools.browser_act.execute(
    {
      action: 'target',
      targetAction: 'focus',
      target: { css: 'input[name="email"]' },
    },
    harness.ctx
  )
  await browserTools.browser_act.execute(
    {
      action: 'target',
      targetAction: 'hover',
      target: { css: 'button[data-testid="menu"]' },
    },
    harness.ctx
  )

  assert.deepEqual(
    harness.targetActions.map((action) => action.action),
    ['focus', 'hover']
  )
  assert.equal(harness.targetActions[0]?.target.css, 'input[name="email"]')
  assert.equal(harness.targetActions[1]?.target.css, 'button[data-testid="menu"]')
})

test('browser target action tools route explicit check and uncheck actions', async () => {
  const harness = createBrowserHarness(true)

  await browserTools.browser_act.execute(
    {
      action: 'target',
      targetAction: 'check',
      target: { css: 'input[name="remember"]' },
    },
    harness.ctx
  )
  await browserTools.browser_act.execute(
    {
      action: 'target',
      targetAction: 'uncheck',
      target: { css: 'input[name="remember"]' },
    },
    harness.ctx
  )

  assert.deepEqual(
    harness.targetActions.map((action) => action.action),
    ['check', 'uncheck']
  )
  assert.equal(harness.targetActions[0]?.target.css, 'input[name="remember"]')
  assert.equal(harness.targetActions[1]?.target.css, 'input[name="remember"]')
})

test('browser target action tools route explicit scroll_into_view actions without values', async () => {
  const harness = createBrowserHarness(true)

  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'target',
      targetAction: 'scroll_into_view',
      target: { css: 'section[data-testid="pricing"]' },
    }).success,
    true
  )

  await browserTools.browser_act.execute(
    {
      action: 'target',
      targetAction: 'scroll_into_view',
      target: { css: 'section[data-testid="pricing"]' },
    },
    harness.ctx
  )

  assert.deepEqual(
    harness.targetActions.map((action) => action.action),
    ['scroll_into_view']
  )
  assert.equal(harness.targetActions[0]?.target.css, 'section[data-testid="pricing"]')
})

test('browser target action tools route explicit clear and select_all actions without values', async () => {
  const harness = createBrowserHarness(true)

  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'target',
      targetAction: 'clear',
      target: { css: 'textarea[name="notes"]' },
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'target',
      targetAction: 'select_all',
      target: { css: 'input[name="email"]' },
    }).success,
    true
  )

  await browserTools.browser_act.execute(
    {
      action: 'target',
      targetAction: 'clear',
      target: { css: 'textarea[name="notes"]' },
    },
    harness.ctx
  )
  await browserTools.browser_act.execute(
    {
      action: 'target',
      targetAction: 'select_all',
      target: { css: 'input[name="email"]' },
    },
    harness.ctx
  )

  assert.deepEqual(
    harness.targetActions.map((action) => action.action),
    ['clear', 'select_all']
  )
  assert.equal(harness.targetActions[0]?.target.css, 'textarea[name="notes"]')
  assert.equal(harness.targetActions[1]?.target.css, 'input[name="email"]')
})

test('browser target action tools route explicit select actions with multiple values', async () => {
  const harness = createBrowserHarness(true)

  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'target',
      targetAction: 'select',
      target: { css: 'select[name="sizes"]' },
      value: ['small', 'Medium'],
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'target',
      targetAction: 'select',
      target: { css: 'select[name="sizes"]' },
    }).success,
    false
  )

  await browserTools.browser_act.execute(
    {
      action: 'target',
      targetAction: 'select',
      target: { css: 'select[name="sizes"]' },
      value: ['small', 'Medium'],
    },
    harness.ctx
  )

  assert.deepEqual(
    harness.targetActions.map((action) => action.action),
    ['select']
  )
  assert.deepEqual(harness.targetActions[0]?.value, ['small', 'Medium'])
})

test('browser target action reports matched clicks with no observable effect', async () => {
  const harness = createBrowserHarness(true, {
    targetActionResult: {
      action: 'click',
      url: 'https://example.com',
      matched: true,
      selector: 'button[data-testid="save"]',
      text: 'Save',
      effect: {
        observed: true,
        urlChanged: false,
        titleChanged: false,
        textChanged: false,
        before: {
          url: 'https://example.com',
          title: 'Settings',
          textHash: 'same',
          textLength: 120,
        },
        after: {
          url: 'https://example.com',
          title: 'Settings',
          textHash: 'same',
          textLength: 120,
        },
      },
      capturedAt: 1,
    },
  })

  const result = await browserTools.browser_act.execute(
    {
      action: 'target',
      targetAction: 'click',
      target: {
        css: 'button[data-testid="save"]',
        role: 'button',
        text: 'Save',
      },
    },
    harness.ctx
  )

  assert.equal((result as { matched: boolean }).matched, true)
  assert.deepEqual((result as { actionEffect?: Record<string, unknown> }).actionEffect, {
    source: 'target-action-effect',
    reason: 'no-observable-change',
    recommendedNextActions: ['inspect_page', 'observe_actions'],
  })
})

test('browser page control tools expose navigation, scrolling, element query, and diagnostics', async () => {
  const harness = createBrowserHarness(true)

  assert.equal(
    browserTools.browser_act.schema.safeParse({ action: 'navigate', navigationAction: 'goto' }).success,
    false
  )
  // limit 现在可选（省略用默认上限）；query_elements 仅必填 selector，故 { selector } 即合法。
  assert.equal(
    browserTools.browser_query_elements.schema.safeParse({ selector: 'button' }).success,
    true
  )

  const navigation = await browserTools.browser_act.execute(
    {
      action: 'navigate',
      navigationAction: 'goto',
      url: 'https://example.com/settings',
    },
    harness.ctx
  )
  const scroll = await browserTools.browser_act.execute(
    {
      action: 'scroll',
      direction: 'down',
      amount: 400,
    },
    harness.ctx
  )
  const elements = await browserTools.browser_query_elements.execute(
    {
      selector: 'button[data-testid="sign-in"]',
      limit: 10,
      attributes: ['data-testid'],
    },
    harness.ctx
  )
  const diagnostics = await browserTools.browser_get_page_diagnostics.execute(
    {
      limit: 5,
      clear: true,
    },
    harness.ctx
  )
  const targets = await browserTools.browser_list_page_targets.execute({}, harness.ctx)

  assert.equal((navigation as { url: string }).url, 'https://example.com/settings')
  assert.deepEqual(harness.navigations, [
    {
      action: 'goto',
      url: 'https://example.com/settings',
    },
  ])
  assert.equal((scroll as { scrollY: number }).scrollY, 400)
  assert.equal(harness.scrolls[0]?.direction, 'down')
  assert.equal(harness.scrolls[0]?.amount, 400)
  assert.equal((elements as { count: number }).count, 1)
  assert.deepEqual(harness.elementQueries, [
    {
      selector: 'button[data-testid="sign-in"]',
      limit: 10,
      attributes: ['data-testid'],
    },
  ])
  assert.equal(
    (diagnostics as { entries: Array<{ message: string }> }).entries[0]?.message,
    'limit:5'
  )
  assert.deepEqual(
    (diagnostics as { summary: unknown }).summary,
    {
      total: 1,
      byLevel: { error: 1 },
      byKind: { console: 1 },
      byOrigin: { 'https://example.com': 1 },
      byStatus: {},
      byResourceType: {},
    }
  )
  assert.equal(harness.pageTargetListReads, 1)
  assert.deepEqual(targets, {
    driverKind: 'webview',
    activeTargetId: 'current',
    targets: [
      {
        id: 'current',
        type: 'page',
        url: 'https://example.com/settings',
        title: 'Example',
        active: true,
      },
    ],
    capturedAt: 1,
  })
})

test('browser_switch_page_target forwards selected target id', async () => {
  const harness = createBrowserHarness(true)

  assert.equal(
    browserTools.browser_switch_page_target.schema.safeParse({ targetId: '' }).success,
    false
  )

  const result = await browserTools.browser_switch_page_target.execute(
    {
      targetId: 'page-2',
    },
    harness.ctx
  )

  assert.deepEqual(harness.switchedTargets, [{ targetId: 'page-2' }])
  assert.equal((result as { activeTargetId: string }).activeTargetId, 'page-2')
  assert.equal((result as { target: { url: string } }).target.url, 'https://example.com/docs')
})

test('browser_list_network_events filters network diagnostics and forwards read options', async () => {
  const entries: BrowserPageDiagnosticEntry[] = [
    {
      kind: 'console',
      level: 'error',
      message: 'console failed',
      url: 'https://example.com/app',
      line: 12,
      column: null,
      code: null,
      capturedAt: 1,
    },
    {
      kind: 'network',
      level: 'warning',
      message: 'POST 401 https://example.com/api/login',
      url: 'https://example.com/api/login',
      line: null,
      column: null,
      code: 401,
      capturedAt: 2,
      details: {
        requestId: 'r1',
        method: 'POST',
        status: 401,
        resourceType: 'Fetch',
      },
    },
    {
      kind: 'network',
      level: 'error',
      message: 'GET 500 https://example.com/api/report',
      url: 'https://example.com/api/report',
      line: null,
      column: null,
      code: 500,
      capturedAt: 3,
      details: {
        requestId: 'r2',
        method: 'GET',
        status: 500,
        resourceType: 'Fetch',
      },
    },
    {
      kind: 'network',
      level: 'error',
      message: 'Script request failed: net::ERR_BLOCKED_BY_CLIENT',
      url: 'https://cdn.example.net/app.js',
      line: null,
      column: null,
      code: null,
      capturedAt: 4,
      details: {
        requestId: 'r3',
        resourceType: 'Script',
        errorText: 'net::ERR_BLOCKED_BY_CLIENT',
      },
    },
  ]
  const harness = createBrowserHarness(true, {
    diagnostics: {
      url: 'https://example.com',
      title: 'Example',
      entries,
      summary: {
        total: entries.length,
        byLevel: { error: 3, warning: 1 },
        byKind: { console: 1, network: 3 },
        byOrigin: { 'https://example.com': 3, 'https://cdn.example.net': 1 },
        byStatus: { '401': 1, '500': 1 },
        byResourceType: { Fetch: 2, Script: 1 },
      },
      capturedAt: 10,
    },
  })
  const result = await browserTools.browser_list_network_events.execute(
    {
      limit: 20,
      clear: true,
      status: 401,
      resourceType: 'Fetch',
    },
    harness.ctx
  )

  assert.deepEqual(harness.pageDiagnosticReads, [{ limit: 20, clear: true }])
  assert.equal((result as { diagnosticTotal: number }).diagnosticTotal, 4)
  assert.equal((result as { networkTotal: number }).networkTotal, 3)
  assert.deepEqual(
    (result as { entries: Array<{ message: string }> }).entries.map((entry) => entry.message),
    ['POST 401 https://example.com/api/login']
  )
  assert.deepEqual((result as { summary: unknown }).summary, {
    total: 1,
    byLevel: { warning: 1 },
    byKind: { network: 1 },
    byOrigin: { 'https://example.com': 1 },
    byStatus: { '401': 1 },
    byResourceType: { Fetch: 1 },
  })
})

test('browser_list_network_events exposes successful network diagnostics', async () => {
  const entries: BrowserPageDiagnosticEntry[] = [
    {
      kind: 'network',
      level: 'info',
      message: 'GET 200 https://example.com/api/profile',
      url: 'https://example.com/api/profile',
      line: null,
      column: null,
      code: 200,
      capturedAt: 1,
      details: {
        requestId: 'ok-1',
        method: 'GET',
        status: 200,
        resourceType: 'Fetch',
      },
    },
    {
      kind: 'network',
      level: 'warning',
      message: 'POST 401 https://example.com/api/login',
      url: 'https://example.com/api/login',
      line: null,
      column: null,
      code: 401,
      capturedAt: 2,
      details: {
        requestId: 'r1',
        method: 'POST',
        status: 401,
        resourceType: 'Fetch',
      },
    },
  ]
  const harness = createBrowserHarness(true, {
    diagnostics: {
      url: 'https://example.com',
      title: 'Example',
      entries,
      summary: {
        total: entries.length,
        byLevel: { info: 1, warning: 1 },
        byKind: { network: 2 },
        byOrigin: { 'https://example.com': 2 },
        byStatus: { '200': 1, '401': 1 },
        byResourceType: { Fetch: 2 },
      },
      capturedAt: 10,
    },
  })

  const successful = await browserTools.browser_list_network_events.execute(
    {
      limit: 20,
      status: 200,
      resourceType: 'Fetch',
    },
    harness.ctx
  )
  const failedOnly = await browserTools.browser_list_network_events.execute(
    {
      limit: 20,
      status: 200,
      failedOnly: true,
    },
    harness.ctx
  )

  assert.equal((successful as { networkTotal: number }).networkTotal, 2)
  assert.deepEqual(
    (successful as { entries: Array<{ message: string }> }).entries.map((entry) => entry.message),
    ['GET 200 https://example.com/api/profile']
  )
  assert.deepEqual((failedOnly as { entries: unknown[] }).entries, [])
})

test('browser_get_network_response_body reads a captured response body by requestId', async () => {
  const harness = createBrowserHarness(true)
  const result = await (browserTools as any).browser_get_network_response_body.execute(
    {
      requestId: 'ok-1',
      maxChars: 5,
    },
    harness.ctx
  )

  assert.deepEqual(harness.networkResponseBodyReads, [
    {
      requestId: 'ok-1',
      maxChars: 5,
    },
  ])
  assert.deepEqual(result, {
    url: 'https://example.com',
    requestId: 'ok-1',
    body: '{"ok"',
    base64Encoded: false,
    bodyLength: 11,
    returnedChars: 5,
    bodyTruncated: true,
    capturedAt: 1,
  })
})

test('browser_get_network_request reads captured request and response details', async () => {
  const harness = createBrowserHarness(true)
  const result = await (browserTools as any).browser_get_network_request.execute(
    {
      requestId: 'api-1',
      includeResponseBody: true,
      maxBodyChars: 5,
    },
    harness.ctx
  )

  assert.deepEqual(harness.networkRequestDetailReads, [
    {
      requestId: 'api-1',
      includeResponseBody: true,
      maxBodyChars: 5,
    },
  ])
  assert.equal(result.url, 'https://example.com')
  assert.equal(result.requestId, 'api-1')
  assert.deepEqual(result.request, {
    method: 'POST',
    url: 'https://example.com/api/profile',
    headers: {
      'Content-Type': 'application/json',
    },
    postData: '{"name":"Ada"}',
    resourceType: 'Fetch',
    timestamp: 10,
    wallTime: 1_700_000_000.5,
  })
  assert.equal(result.response.status, 201)
  assert.equal(result.response.encodedDataLength, 456)
  assert.equal(result.durationMs, 200)
  assert.equal(result.responseBody.body, '{"ok"')
  assert.equal(result.responseBody.returnedChars, 5)
})

test('browser_list_console_events filters console diagnostics and forwards read options', async () => {
  const entries: BrowserPageDiagnosticEntry[] = [
    {
      kind: 'console',
      level: 'info',
      message: 'ready',
      url: 'https://example.com/app',
      line: 10,
      column: 2,
      code: null,
      capturedAt: 1,
    },
    {
      kind: 'console',
      level: 'error',
      message: 'Uncaught TypeError: missing',
      url: 'https://example.com/app',
      line: 42,
      column: 8,
      code: null,
      capturedAt: 2,
      details: {
        source: 'javascript',
      },
    },
    {
      kind: 'load-error',
      level: 'error',
      message: 'main frame failed',
      url: 'https://example.com/app',
      line: null,
      column: null,
      code: -3,
      capturedAt: 3,
    },
    {
      kind: 'network',
      level: 'warning',
      message: 'GET 404 https://example.com/api/missing',
      url: 'https://example.com/api/missing',
      line: null,
      column: null,
      code: 404,
      capturedAt: 4,
      details: {
        status: 404,
        resourceType: 'Fetch',
      },
    },
  ]
  const harness = createBrowserHarness(true, {
    diagnostics: {
      url: 'https://example.com',
      title: 'Example',
      entries,
      summary: {
        total: entries.length,
        byLevel: { error: 2, info: 1, warning: 1 },
        byKind: { console: 2, 'load-error': 1, network: 1 },
        byOrigin: { 'https://example.com': 4 },
        byStatus: { '404': 1 },
        byResourceType: { Fetch: 1 },
      },
      capturedAt: 20,
    },
  })

  const result = await browserTools.browser_list_console_events.execute(
    {
      limit: 30,
      clear: true,
      errorsOnly: true,
    },
    harness.ctx
  )

  assert.deepEqual(harness.pageDiagnosticReads, [{ limit: 30, clear: true }])
  assert.equal((result as { diagnosticTotal: number }).diagnosticTotal, 4)
  assert.equal((result as { consoleTotal: number }).consoleTotal, 2)
  assert.deepEqual(
    (result as { entries: Array<{ message: string }> }).entries.map((entry) => entry.message),
    ['Uncaught TypeError: missing']
  )
  assert.deepEqual((result as { summary: unknown }).summary, {
    total: 1,
    byLevel: { error: 1 },
    byKind: { console: 1 },
    byOrigin: { 'https://example.com': 1 },
    byStatus: {},
    byResourceType: {},
  })
})

test('browser_list_page_errors filters uncaught page exception diagnostics', async () => {
  const entries: BrowserPageDiagnosticEntry[] = [
    {
      kind: 'console',
      level: 'error',
      message: 'console failed',
      url: 'https://example.com/app',
      line: 10,
      column: 2,
      code: null,
      capturedAt: 1,
    },
    {
      kind: 'page-error',
      level: 'error',
      message: 'TypeError: missing value',
      url: 'https://example.com/app.js',
      line: 41,
      column: 7,
      code: null,
      capturedAt: 2,
      details: {
        text: 'Uncaught',
        exceptionType: 'object',
      },
    },
    {
      kind: 'network',
      level: 'warning',
      message: 'GET 404 https://example.com/api/missing',
      url: 'https://example.com/api/missing',
      line: null,
      column: null,
      code: 404,
      capturedAt: 3,
    },
  ] as BrowserPageDiagnosticEntry[]
  const harness = createBrowserHarness(true, {
    diagnostics: {
      url: 'https://example.com',
      title: 'Example',
      entries,
      summary: {
        total: entries.length,
        byLevel: { error: 2, warning: 1 },
        byKind: { console: 1, 'page-error': 1, network: 1 },
        byOrigin: { 'https://example.com': 3 },
        byStatus: { '404': 1 },
        byResourceType: {},
      },
      capturedAt: 30,
    },
  })

  const result = await browserTools.browser_list_page_errors.execute(
    {
      limit: 10,
      clear: true,
    },
    harness.ctx
  )

  assert.deepEqual(harness.pageDiagnosticReads, [{ limit: 10, clear: true }])
  assert.equal((result as { diagnosticTotal: number }).diagnosticTotal, 3)
  assert.equal((result as { pageErrorTotal: number }).pageErrorTotal, 1)
  assert.deepEqual(
    (result as { entries: Array<{ message: string }> }).entries.map((entry) => entry.message),
    ['TypeError: missing value']
  )
  assert.deepEqual((result as { summary: unknown }).summary, {
    total: 1,
    byLevel: { error: 1 },
    byKind: { 'page-error': 1 },
    byOrigin: { 'https://example.com': 1 },
    byStatus: {},
    byResourceType: {},
  })
})

test('browser generic interaction tools expose keyboard, mouse, coordinates, waits, storage, viewport, and evaluation', async () => {
  const harness = createBrowserHarness(true)

  for (const legacyName of [
    'browser_perform_target_action',
    'browser_navigate_page',
    'browser_scroll_page',
    'browser_type_text',
    'browser_press_key',
    'browser_move_mouse',
    'browser_click_coordinates',
    'browser_wait_for_selector',
    'browser_set_viewport',
    'browser_set_page_zoom',
  ]) {
    assert.equal(
      (browserTools as Record<string, unknown>)[legacyName],
      undefined,
      `${legacyName} should be folded into browser_act`
    )
  }
  assert.equal(
    browserTools.browser_act.schema.safeParse({ action: 'type', text: '' }).success,
    false
  )
  assert.equal(
    browserTools.browser_evaluate_script.schema.safeParse({ script: 'document.title' }).success,
    true
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'wait',
      durationMs: 250,
      loadState: 'domcontentloaded',
      timeoutMs: 1000,
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'wait',
      loadState: 'networkidle',
      timeoutMs: 1000,
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'wait_for_url',
      urlPattern: '*/settings*',
      timeoutMs: 1000,
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'wait_for_function',
      expression: 'document.readyState === "complete"',
      timeoutMs: 1000,
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'wait_for_text',
      text: 'Loaded profile',
      timeoutMs: 1000,
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({ action: 'wait' }).success,
    false
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'wait_for_selector',
      selector: '#spinner',
      state: 'hidden',
      timeoutMs: 1000,
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'drag',
      source: { css: '[data-testid="card"]' },
      target: { css: '[data-testid="drop-zone"]' },
      steps: 4,
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({ action: 'configure_network' }).success,
    false
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'configure_network',
      mockResponses: [],
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'configure_network',
      offline: true,
      extraHTTPHeaders: {
        'X-Test-Run': 'browser-agent',
      },
      blockedURLPatterns: ['*://*/analytics/*'],
      blockedResourceTypes: ['script'],
      mockResponses: [
        {
          urlPattern: '*://*/api/users',
          status: 200,
          contentType: 'application/json',
          body: '{"users":[]}',
          headers: {
            'X-Mocked': 'yes',
          },
        },
      ],
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({ action: 'configure_emulation' }).success,
    false
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'configure_emulation',
      geolocation: {
        latitude: 31.2304,
        longitude: 121.4737,
        accuracy: 12,
      },
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'configure_emulation',
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      timezoneId: 'Asia/Shanghai',
      locale: 'zh-CN',
      geolocation: {
        latitude: 31.2304,
        longitude: 121.4737,
        accuracy: 12,
      },
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'configure_emulation',
      cpuThrottlingRate: 4,
      networkThrottling: 'slow-3g',
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'configure_emulation',
      cpuThrottlingRate: 0.5,
    }).success,
    false
  )

  const typed = await browserTools.browser_act.execute(
    {
      action: 'type',
      text: 'hello',
    },
    harness.ctx
  )
  const pressed = await browserTools.browser_act.execute(
    {
      action: 'press_key',
      key: 'Enter',
      modifiers: ['shift'],
      repeat: 2,
    },
    harness.ctx
  )
  const moved = await browserTools.browser_act.execute(
    {
      action: 'move_mouse',
      x: 80,
      y: 160,
    },
    harness.ctx
  )
  const clicked = await browserTools.browser_act.execute(
    {
      action: 'click_coordinates',
      x: 120,
      y: 240,
      button: 'left',
      waitForNavigation: false,
    },
    harness.ctx
  )
  const dragged = await browserTools.browser_act.execute(
    {
      action: 'drag',
      source: { css: '[data-testid="card"]' },
      target: { css: '[data-testid="drop-zone"]' },
      steps: 4,
    },
    harness.ctx
  )
  const waited = await browserTools.browser_act.execute(
    {
      action: 'wait_for_selector',
      selector: '#ready',
      visible: true,
      timeoutMs: 1000,
    },
    harness.ctx
  )
  const pageWait = await browserTools.browser_act.execute(
    {
      action: 'wait',
      durationMs: 250,
      loadState: 'domcontentloaded',
      timeoutMs: 1000,
    },
    harness.ctx
  )
  const networkIdleWait = await browserTools.browser_act.execute(
    {
      action: 'wait',
      loadState: 'networkidle',
      timeoutMs: 1000,
    },
    harness.ctx
  )
  const urlWait = await browserTools.browser_act.execute(
    {
      action: 'wait_for_url',
      urlPattern: '*/settings*',
      timeoutMs: 1000,
    },
    harness.ctx
  )
  const functionWait = await browserTools.browser_act.execute(
    {
      action: 'wait_for_function',
      expression: 'document.readyState === "complete"',
      timeoutMs: 1000,
    },
    harness.ctx
  )
  const textWait = await browserTools.browser_act.execute(
    {
      action: 'wait_for_text',
      text: 'Loaded profile',
      timeoutMs: 1000,
    },
    harness.ctx
  )
  const hiddenWait = await browserTools.browser_act.execute(
    {
      action: 'wait_for_selector',
      selector: '#spinner',
      state: 'hidden',
      timeoutMs: 1000,
    },
    harness.ctx
  )
  const viewport = await browserTools.browser_act.execute(
    {
      action: 'set_viewport',
      width: 390,
      height: 844,
    },
    harness.ctx
  )
  const zoom = await browserTools.browser_act.execute(
    {
      action: 'set_page_zoom',
      zoomAction: 'set',
      zoomFactor: 1.25,
    },
    harness.ctx
  )
  const network = await browserTools.browser_act.execute(
    {
      action: 'configure_network',
      offline: true,
      extraHTTPHeaders: {
        'X-Test-Run': 'browser-agent',
      },
      blockedURLPatterns: ['*://*/analytics/*'],
      blockedResourceTypes: ['script'],
      mockResponses: [
        {
          urlPattern: '*://*/api/users',
          status: 200,
          contentType: 'application/json',
          body: '{"users":[]}',
          headers: {
            'X-Mocked': 'yes',
          },
        },
      ],
    },
    harness.ctx
  )
  const emulation = await browserTools.browser_act.execute(
    {
      action: 'configure_emulation',
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      timezoneId: 'Asia/Shanghai',
      locale: 'zh-CN',
      geolocation: {
        latitude: 31.2304,
        longitude: 121.4737,
        accuracy: 12,
      },
    },
    harness.ctx
  )
  const storage = await browserTools.browser_read_page_storage.execute(
    {
      includeCookies: true,
      cookieScope: 'all',
      limit: 20,
    },
    harness.ctx
  )
  const evaluated = await browserTools.browser_evaluate_script.execute(
    {
      script: 'document.title',
      mode: 'expression',
      timeoutMs: 1000,
    },
    harness.ctx
  )

  assert.equal((typed as { textLength: number }).textLength, 5)
  assert.deepEqual(harness.textInputs, ['hello'])
  assert.equal((pressed as { repeat: number }).repeat, 2)
  assert.equal(harness.keyPresses[0]?.key, 'Enter')
  assert.equal((moved as { x: number; y: number }).x, 80)
  assert.equal((moved as { x: number; y: number }).y, 160)
  assert.deepEqual(harness.mouseMoves, [{ x: 80, y: 160 }])
  assert.equal((clicked as { x: number; y: number }).x, 120)
  assert.equal((clicked as { x: number; y: number }).y, 240)
  assert.equal(harness.coordinateClicks[0]?.x, 120)
  assert.equal(harness.coordinateClicks[0]?.y, 240)
  assert.equal(harness.coordinateClicks[0]?.button, 'left')
  assert.equal(harness.coordinateClicks[0]?.waitForNavigation, false)
  assert.equal((dragged as { matched: boolean }).matched, true)
  assert.deepEqual(harness.dragActions, [
    {
      source: {
        ref: null,
        css: '[data-testid="card"]',
        role: null,
        text: null,
        name: null,
        attributes: {},
      },
      target: {
        ref: null,
        css: '[data-testid="drop-zone"]',
        role: null,
        text: null,
        name: null,
        attributes: {},
      },
      steps: 4,
    },
  ])
  assert.equal((waited as { matched: boolean }).matched, true)
  assert.deepEqual(harness.waitedSelectors, [
    {
      selector: '#ready',
      visible: true,
      timeoutMs: 1000,
    },
    {
      selector: '#spinner',
      state: 'hidden',
      timeoutMs: 1000,
    },
  ])
  assert.equal((hiddenWait as { matched: boolean }).matched, true)
  assert.equal((pageWait as { timedOut: boolean }).timedOut, false)
  assert.equal((networkIdleWait as { timedOut: boolean }).timedOut, false)
  assert.equal((urlWait as { timedOut: boolean }).timedOut, false)
  assert.equal((functionWait as { timedOut: boolean }).timedOut, false)
  assert.equal((textWait as { timedOut: boolean }).timedOut, false)
  assert.deepEqual(harness.pageWaits, [
    {
      durationMs: 250,
      loadState: 'domcontentloaded',
      timeoutMs: 1000,
    },
    {
      loadState: 'networkidle',
      timeoutMs: 1000,
    },
    {
      urlPattern: '*/settings*',
      timeoutMs: 1000,
    },
    {
      functionExpression: 'document.readyState === "complete"',
      timeoutMs: 1000,
    },
    {
      text: 'Loaded profile',
      timeoutMs: 1000,
    },
  ])
  assert.deepEqual(viewport, {
    url: 'https://example.com',
    width: 390,
    height: 844,
    capturedAt: 1,
  })
  assert.deepEqual(zoom, {
    url: 'https://example.com',
    zoomFactor: 1.25,
    previousZoomFactor: 1,
    capturedAt: 1,
  })
  assert.deepEqual(harness.pageZoomChanges, [
    {
      action: 'set',
      step: undefined,
      zoomFactor: 1.25,
    },
  ])
  assert.deepEqual(network, {
    url: 'https://example.com',
    offline: true,
    extraHTTPHeaders: {
      'X-Test-Run': 'browser-agent',
    },
    blockedURLPatterns: ['*://*/analytics/*'],
    blockedResourceTypes: ['script'],
    mockResponses: [
      {
        urlPattern: '*://*/api/users',
        status: 200,
        contentType: 'application/json',
        body: '{"users":[]}',
        headers: {
          'X-Mocked': 'yes',
        },
      },
    ],
    capturedAt: 1,
  })
  assert.deepEqual(harness.networkControls, [
    {
      offline: true,
      extraHTTPHeaders: {
        'X-Test-Run': 'browser-agent',
      },
      blockedURLPatterns: ['*://*/analytics/*'],
      blockedResourceTypes: ['script'],
      mockResponses: [
        {
          urlPattern: '*://*/api/users',
          status: 200,
          contentType: 'application/json',
          body: '{"users":[]}',
          headers: {
            'X-Mocked': 'yes',
          },
        },
      ],
    },
  ])
  assert.deepEqual(emulation, {
    url: 'https://example.com',
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    timezoneId: 'Asia/Shanghai',
    locale: 'zh-CN',
    geolocation: {
      latitude: 31.2304,
      longitude: 121.4737,
      accuracy: 12,
    },
    cpuThrottlingRate: 1,
    networkThrottling: 'none',
    capturedAt: 1,
  })
  assert.deepEqual(harness.emulationControls, [
    {
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      timezoneId: 'Asia/Shanghai',
      locale: 'zh-CN',
      geolocation: {
        latitude: 31.2304,
        longitude: 121.4737,
        accuracy: 12,
      },
      cpuThrottlingRate: undefined,
      networkThrottling: undefined,
    },
  ])
  assert.equal((storage as { cookies?: Array<{ name: string }> }).cookies?.[0]?.name, 'seen')
  assert.equal(harness.storageReads[0]?.cookieScope, 'all')
  assert.equal((evaluated as { ok: boolean }).ok, true)
  assert.equal(harness.evaluatedScripts[0]?.script, 'document.title')
  assert.equal(harness.evaluatedScripts[0]?.mode, 'expression')
  assert.equal(harness.evaluatedScripts[0]?.timeoutMs, 1000)
})

test('browser event tools wait for pending download events', async () => {
  const harness = createBrowserHarness(true)
  setTimeout(() => {
    harness.pendingEvents.push({
      id: 'pending-download-1',
      kind: 'download',
      createdAt: Date.now(),
      details: {
        filename: 'report.pdf',
        url: 'https://example.com/report.pdf',
      },
    })
  }, 20)

  const result = await browserTools.browser_wait_for_pending_event.execute(
    {
      kind: 'download',
      timeoutMs: 1000,
    },
    harness.ctx
  )

  assert.equal((result as { matched: boolean }).matched, true)
  assert.equal((result as { event?: { id: string } }).event?.id, 'pending-download-1')
})

test('browser tool surfaces accept compact preset and guided inputs', () => {
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'target',
      targetAction: 'fill',
      target: { css: 'input[name="email"]' },
      value: 'person@example.com',
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_act.schema.safeParse({
      action: 'navigate',
      url: 'https://example.com/settings',
    }).success,
    true
  )

  const elements = browserTools.browser_query_elements.surfaces?.guided?.schema.safeParse({
    selector: 'button',
  })
  assert.equal(elements?.success, true)
  if (!elements?.success) throw new Error('expected guided element query to parse')
  assert.deepEqual(
    browserTools.browser_query_elements.surfaces?.guided?.normalize?.(
      elements.data,
      null as any
    ),
    {
      selector: 'button',
      limit: 20,
    }
  )

  const diagnostics = browserTools.browser_get_page_diagnostics.surfaces?.preset?.schema.safeParse({})
  assert.equal(diagnostics?.success, true)
  if (!diagnostics?.success) throw new Error('expected preset diagnostics to parse')
  assert.deepEqual(
    browserTools.browser_get_page_diagnostics.surfaces?.preset?.normalize?.(
      diagnostics.data,
      null as any
    ),
    {
      limit: 50,
    }
  )

  const networkEvents = browserTools.browser_list_network_events.surfaces?.guided?.schema.safeParse({
    status: 401,
    resourceType: 'Fetch',
    failedOnly: true,
  })
  assert.equal(networkEvents?.success, true)
  if (!networkEvents?.success) throw new Error('expected guided network events to parse')
  assert.deepEqual(
    browserTools.browser_list_network_events.surfaces?.guided?.normalize?.(
      networkEvents.data,
      null as any
    ),
    {
      status: 401,
      resourceType: 'Fetch',
      failedOnly: true,
      limit: 50,
    }
  )

  const consoleEvents = browserTools.browser_list_console_events.surfaces?.guided?.schema.safeParse({
    level: 'error',
    errorsOnly: true,
  })
  assert.equal(consoleEvents?.success, true)
  if (!consoleEvents?.success) throw new Error('expected guided console events to parse')
  assert.deepEqual(
    browserTools.browser_list_console_events.surfaces?.guided?.normalize?.(
      consoleEvents.data,
      null as any
    ),
    {
      level: 'error',
      errorsOnly: true,
      limit: 50,
    }
  )

  const pageErrors = browserTools.browser_list_page_errors.surfaces?.guided?.schema.safeParse({
    clear: true,
  })
  assert.equal(pageErrors?.success, true)
  if (!pageErrors?.success) throw new Error('expected guided page errors to parse')
  assert.deepEqual(
    browserTools.browser_list_page_errors.surfaces?.guided?.normalize?.(
      pageErrors.data,
      null as any
    ),
    {
      clear: true,
      limit: 50,
    }
  )

  const storage = browserTools.browser_read_page_storage.surfaces?.guided?.schema.safeParse({
    includeCookies: true,
    storageScope: 'all-origins',
    cookieScope: 'all',
  })
  assert.equal(storage?.success, true)
  if (!storage?.success) throw new Error('expected guided storage read to parse')
  assert.deepEqual(
    browserTools.browser_read_page_storage.surfaces?.guided?.normalize?.(
      storage.data,
      null as any
    ),
    {
      includeCookies: true,
      storageScope: 'all-origins',
      cookieScope: 'all',
      limit: 50,
    }
  )

  const script = browserTools.browser_evaluate_script.surfaces?.guided?.schema.safeParse({
    preset: 'selector_text',
    selector: 'h1',
    maxChars: 120,
  })
  assert.equal(script?.success, true)
  if (!script?.success) throw new Error('expected guided script preset to parse')
  const normalizedScript = browserTools.browser_evaluate_script.surfaces?.guided?.normalize?.(
    script.data,
    null as any
  )
  assert.equal(normalizedScript?.mode, 'function-body')
  assert.match(normalizedScript?.script ?? '', /querySelectorAll/)
  assert.equal(
    browserTools.browser_evaluate_script.surfaces?.guided?.schema.safeParse({
      preset: 'selector_attribute',
      selector: 'a',
    }).success,
    false
  )
})

test('browser recipe runner skips run artifact when execution switches site origin', async () => {
  const harness = createBrowserHarness(true)
  harness.files.set(
    'recipes/external-link.json',
    `${JSON.stringify({
      version: 1,
      url: 'https://example.com',
      title: 'Example',
      summary: 'External link recipe',
      sourceSnapshotPath: null,
      sectionHeadings: [],
      primaryLinks: [],
      suggestedSteps: [
        {
          id: 'follow-external',
          kind: 'follow_link',
          title: 'Follow external link',
          href: 'https://external.example/path',
          text: 'External',
          target: {
            css: 'a[href="https://external.example/path"]',
            role: 'link',
            text: 'External',
            name: null,
            attributes: {
              href: 'https://external.example/path',
            },
          },
          instruction: 'Follow external link.',
        },
      ],
      generatedAt: 1,
    }, null, 2)}\n`
  )

  const result = await browserTools.browser_recipe.execute(
    {
      action: 'run_skeleton',
      path: 'recipes/external-link.json',
    },
    harness.ctx
  )

  assert.equal((result as { executedStepCount: number }).executedStepCount, 1)
  assert.equal((result as { runArtifact: null }).runArtifact, null)
  assert.equal(
    (result as { runSaveSkippedReason: string }).runSaveSkippedReason,
    'recipe 执行后已切换到不同网站，未把运行记录写入新的站点工区。'
  )
  assert.equal([...harness.files.keys()].some((path) => path.startsWith('runs/')), false)
})

test('browser recipe tools reject saved artifacts from another site origin', async () => {
  const harness = createBrowserHarness(true)
  harness.files.set(
    'pages/foreign.json',
    `${JSON.stringify({
      url: 'https://foreign.example/login',
      title: 'Foreign',
      metaDescription: null,
      text: '',
      textTruncated: false,
      headings: [],
      links: [],
      actions: [],
      formFields: [],
      capturedAt: 1,
    })}\n`
  )
  harness.files.set(
    'recipes/foreign.json',
    `${JSON.stringify({
      version: 1,
      url: 'https://foreign.example/login',
      title: 'Foreign',
      summary: 'Foreign recipe',
      sourceSnapshotPath: 'pages/foreign.json',
      sectionHeadings: [],
      primaryLinks: [],
      inputs: [],
      suggestedSteps: [
        {
          id: 'click-foreign',
          kind: 'click_action',
          title: 'Click foreign',
          text: 'Continue',
          target: {
            css: 'button',
            role: 'button',
            text: 'Continue',
            name: null,
            attributes: {},
          },
          instruction: 'Click foreign button.',
        },
      ],
      generatedAt: 1,
    })}\n`
  )

  await assert.rejects(
    browserTools.browser_recipe.execute(
      {
        action: 'generate_skeleton_from_snapshot',
        path: 'pages/foreign.json',
      },
      harness.ctx
    ),
    /页面快照 不属于当前网站/
  )
  await assert.rejects(
    browserTools.browser_recipe.execute(
      {
        action: 'run_skeleton',
        path: 'recipes/foreign.json',
      },
      harness.ctx
    ),
    /recipe 不属于当前网站/
  )
  assert.deepEqual(harness.targetActions, [])
})

test('browser artifact tools save structured page and recipe outputs into standard directories', async () => {
  const harness = createBrowserHarness(true)

  const pageSnapshot = await browserTools.browser_files.execute(
    {
      action: 'save_page_snapshot',
      includeHtml: true,
    },
    harness.ctx
  )
  const recipeArtifact = await browserTools.browser_files.execute(
    {
      action: 'write_artifact',
      kind: 'recipe',
      format: 'json',
      name: 'login-flow',
      content: '{"steps":[]}',
    },
    harness.ctx
  )
  const generatedSkeleton = await browserTools.browser_recipe.execute(
    {
      action: 'generate_skeleton',
      maxTextChars: 120,
    },
    harness.ctx
  )
  const regeneratedSkeleton = await browserTools.browser_recipe.execute(
    {
      action: 'generate_skeleton_from_snapshot',
      path: 'pages/example.json',
      name: 'from-snapshot',
    },
    harness.ctx
  )
  const artifacts = await browserTools.browser_files.execute(
    {
      action: 'list_artifacts',
      limit: 20,
    },
    harness.ctx
  )
  const manifest = await browserTools.get_browser_workspace_manifest.execute({}, harness.ctx)

  assert.equal(
    (pageSnapshot as { artifact: { relativePath: string } }).artifact.relativePath,
    'pages/example.json'
  )
  assert.equal(
    (recipeArtifact as { relativePath: string }).relativePath,
    'recipes/login-flow.json'
  )
  assert.equal(
    (generatedSkeleton as { artifact: { relativePath: string } }).artifact.relativePath,
    'recipes/example-skeleton.json'
  )
  assert.equal(
    (generatedSkeleton as { sourceSnapshot: { artifact: { relativePath: string } } }).sourceSnapshot.artifact.relativePath,
    'pages/example.json'
  )
  assert.equal(
    (generatedSkeleton as { skeleton: { sourceSnapshotPath: Nullable<string> } }).skeleton.sourceSnapshotPath,
    'pages/example.json'
  )
  assert.equal(
    (regeneratedSkeleton as { artifact: { relativePath: string } }).artifact.relativePath,
    'recipes/from-snapshot.json'
  )
  assert.equal(
    (regeneratedSkeleton as { skeleton: { sourceSnapshotPath: Nullable<string> } }).skeleton.sourceSnapshotPath,
    'pages/example.json'
  )
  assert.equal(
    (generatedSkeleton as { skeleton: { suggestedSteps: Array<{ id: string }>; summary: string } }).skeleton.summary.includes('主要动作 1 个'),
    true
  )
  assert.equal(
    (generatedSkeleton as { skeleton: { suggestedSteps: Array<{ id: string }> } }).skeleton.suggestedSteps.some((step) => step.id === 'click-primary-action'),
    true
  )
  assert.equal(
    (generatedSkeleton as { skeleton: { suggestedSteps: Array<{ id: string }> } }).skeleton.suggestedSteps.some((step) => step.id === 'fill-primary-field'),
    true
  )
  const suggestedSteps = (generatedSkeleton as {
    skeleton: {
      inputs: Array<{ name: string; label: string; type: string; required: boolean }>
      suggestedSteps: Array<{
        id: string
        kind: string
        target?: LooseOptional<{ css: Nullable<string> }>
        input?: { name: string; label: string; type: string; required: boolean }
      }>
    }
  }).skeleton.suggestedSteps
  const skeletonInputs = (generatedSkeleton as {
    skeleton: {
      inputs: Array<{ name: string; label: string; type: string; required: boolean }>
    }
  }).skeleton.inputs
  const clickStep = suggestedSteps.find((step) => step.id === 'click-primary-action')
  const fillStep = suggestedSteps.find((step) => step.id === 'fill-primary-field')
  const passwordStep = suggestedSteps.find((step) => step.id === 'fill-field-password')
  const backupEmailStep = suggestedSteps.find((step) => step.id === 'fill-field-email-2')
  assert.deepEqual(skeletonInputs, [
    {
      name: 'email',
      label: 'Email',
      type: 'email',
      required: true,
    },
    {
      name: 'password',
      label: 'Password',
      type: 'password',
      required: true,
    },
    {
      name: 'email_2',
      label: 'Backup Email',
      type: 'email',
      required: false,
    },
    {
      name: 'remember',
      label: 'Remember me',
      type: 'checkbox',
      required: false,
    },
    {
      name: 'country',
      label: 'Country',
      type: 'select',
      required: false,
    },
  ])
  assert.equal(clickStep?.kind, 'click_action')
  assert.equal(clickStep?.target?.css, 'button[data-testid="sign-in"]')
  assert.equal(fillStep?.kind, 'fill_field')
  assert.deepEqual(fillStep?.input, {
    name: 'email',
    label: 'Email',
    type: 'email',
    required: true,
  })
  assert.equal(fillStep?.target?.css, 'input[name="email"]')
  assert.deepEqual(passwordStep?.input, {
    name: 'password',
    label: 'Password',
    type: 'password',
    required: true,
  })
  assert.equal(passwordStep?.target?.css, 'input[name="password"]')
  assert.deepEqual(backupEmailStep?.input, {
    name: 'email_2',
    label: 'Backup Email',
    type: 'email',
    required: false,
  })
  assert.equal(backupEmailStep?.target?.css, 'input[data-testid="backup-email"]')
  assert.equal(
    (manifest as { directories: { page: string; recipe: string } }).directories.page,
    'pages'
  )
  assert.equal(
    (manifest as { directories: { page: string; recipe: string } }).directories.recipe,
    'recipes'
  )
  assert.deepEqual(
    (artifacts as Array<{ path: string }>).map((entry) => entry.path).sort(),
    [
      '/tmp/browser-workspace/pages/example.json',
      '/tmp/browser-workspace/recipes/example-skeleton.json',
      '/tmp/browser-workspace/recipes/from-snapshot.json',
      '/tmp/browser-workspace/recipes/login-flow.json',
    ]
  )
})

test('browser_list_media_sources returns page media URLs', async () => {
  const harness = createBrowserHarness()
  const result = await browserTools.browser_list_media_sources.execute({ limit: 10 }, harness.ctx)

  assert.equal(harness.listedMediaSources.length, 1)
  assert.equal(harness.listedMediaSources[0]?.limit, 10)
  assert.equal((result as { items: Array<{ fetchable: boolean }> }).items[0]?.fetchable, true)
})

test('browser_fetch_resource downloads into browser workspace path', async () => {
  const harness = createBrowserHarness()
  const result = await browserTools.browser_fetch_resource.execute(
    {
      url: 'https://example.com/hero.jpg',
      savePath: 'downloads/hero.jpg',
    },
    harness.ctx
  )

  assert.deepEqual(harness.fetchedResources[0], {
    url: 'https://example.com/hero.jpg',
    savePath: 'downloads/hero.jpg',
  })
  assert.equal((result as { relativePath: string; status: number }).relativePath, 'downloads/hero.jpg')
  assert.equal((result as { relativePath: string; status: number }).status, 200)
})

test('media_sources evaluate preset builds media enumeration script', () => {
  const parsed = browserTools.browser_evaluate_script.surfaces?.preset?.schema.safeParse({
    preset: 'media_sources',
    limit: 5,
  })
  if (!parsed?.success) throw new Error('expected media_sources preset to parse')

  const normalized = browserTools.browser_evaluate_script.surfaces?.preset?.normalize?.(
    parsed.data,
    {} as any
  )
  if (!normalized) throw new Error('expected media_sources preset normalize')

  assert.equal(normalized.mode, 'function-body')
  assert.match(normalized.script, /querySelectorAll\("img"\)/)
  assert.match(normalized.script, /items\.slice\(0, 5\)/)
})

test('agent-browser style get and is evaluate presets build element state scripts', () => {
  const cases = [
    { preset: 'selector_value', expected: /value\.slice\(0, 120\)/ },
    { preset: 'selector_enabled', expected: /aria-disabled/ },
    { preset: 'selector_checked', expected: /aria-checked/ },
    { preset: 'selector_box', expected: /getBoundingClientRect/ },
    { preset: 'selector_styles', expected: /getComputedStyle/ },
  ] as const

  for (const entry of cases) {
    const parsed = browserTools.browser_evaluate_script.surfaces?.preset?.schema.safeParse({
      preset: entry.preset,
      selector: 'input[name="email"]',
      maxChars: 120,
    })
    if (!parsed?.success) throw new Error(`expected ${entry.preset} preset to parse`)

    const normalized = browserTools.browser_evaluate_script.surfaces?.preset?.normalize?.(
      parsed.data,
      {} as any
    )
    if (!normalized) throw new Error(`expected ${entry.preset} preset normalize`)

    assert.equal(normalized.mode, 'function-body')
    assert.match(normalized.script, /querySelector/)
    assert.match(normalized.script, entry.expected)
  }
})

test('browser fetch tools are registered in collection', () => {
  assert.equal(typeof browserTools.browser_fetch_resource.execute, 'function')
  assert.equal(typeof browserTools.browser_list_media_sources.execute, 'function')
})

test('browser_performance validates actions and passes through to the browser api', async () => {
  const harness = createBrowserHarness(true)

  // schema：start 可裸传；analyze_insight 必须带 insightSetId + insightName
  assert.equal(
    browserTools.browser_performance.schema.safeParse({ action: 'start_trace' }).success,
    true
  )
  assert.equal(
    browserTools.browser_performance.schema.safeParse({
      action: 'start_trace',
      reload: false,
      autoStopMs: null,
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_performance.schema.safeParse({
      action: 'analyze_insight',
      insightSetId: 'NAV-1',
    }).success,
    false
  )
  assert.equal(
    browserTools.browser_performance.schema.safeParse({
      action: 'analyze_insight',
      insightSetId: 'NAV-1',
      insightName: 'LCPBreakdown',
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_performance.schema.safeParse({
      action: 'start_trace',
      autoStopMs: 100,
    }).success,
    false
  )

  const started = await browserTools.browser_performance.execute(
    { action: 'start_trace', reload: false, autoStopMs: null },
    harness.ctx
  )
  const stopped = await browserTools.browser_performance.execute(
    { action: 'stop_trace' },
    harness.ctx
  )
  const insight = await browserTools.browser_performance.execute(
    { action: 'analyze_insight', insightSetId: 'NAV-1', insightName: 'LCPBreakdown' },
    harness.ctx
  )

  assert.equal((started as { status: string }).status, 'completed')
  assert.equal((stopped as { insightSetIds: string[] }).insightSetIds[0], 'NAV-1')
  assert.equal((insight as { output: string }).output, 'insight detail')
  const heap = await browserTools.browser_performance.execute(
    { action: 'take_heapsnapshot', path: 'artifacts/memory/baseline.heapsnapshot' },
    harness.ctx
  )
  assert.equal(
    (heap as { relativePath: string }).relativePath,
    'artifacts/memory/baseline.heapsnapshot'
  )
  assert.deepEqual(harness.performanceCalls, [
    { kind: 'start', options: { reload: false, autoStopMs: null } },
    { kind: 'stop' },
    { kind: 'insight', options: { insightSetId: 'NAV-1', insightName: 'LCPBreakdown' } },
    { kind: 'heapsnapshot', options: { path: 'artifacts/memory/baseline.heapsnapshot' } },
  ])
})

test('browser_screencast validates actions and passes through to the browser api', async () => {
  const harness = createBrowserHarness(true)

  assert.equal(
    browserTools.browser_screencast.schema.safeParse({ action: 'start' }).success,
    true
  )
  assert.equal(
    browserTools.browser_screencast.schema.safeParse({
      action: 'start',
      maxWidth: 640,
      everyNthFrame: 3,
    }).success,
    true
  )
  assert.equal(
    browserTools.browser_screencast.schema.safeParse({
      action: 'start',
      maxWidth: 100,
    }).success,
    false
  )
  assert.equal(
    browserTools.browser_screencast.schema.safeParse({ action: 'stop', name: 'login-flow' }).success,
    true
  )

  const started = await browserTools.browser_screencast.execute(
    { action: 'start', maxWidth: 640 },
    harness.ctx
  )
  const stopped = await browserTools.browser_screencast.execute(
    { action: 'stop', name: 'login-flow' },
    harness.ctx
  )

  assert.equal((started as { status: string }).status, 'recording')
  assert.equal((stopped as { frameCount: number }).frameCount, 12)
  assert.match((stopped as { relativePath: string }).relativePath, /artifacts\/recordings\//)
  assert.deepEqual(harness.screencastCalls, [
    { kind: 'start', options: { maxWidth: 640, everyNthFrame: undefined } },
    { kind: 'stop', options: { name: 'login-flow' } },
  ])
})
