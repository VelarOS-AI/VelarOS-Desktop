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
  BrowserElementQueryOptions,
  BrowserEvaluateScriptOptions,
  BrowserFetchResourceOptions,
  BrowserHandleDialogOptions,
  BrowserHandleDownloadOptions,
  BrowserHandlePermissionOptions,
  BrowserInspectPageOptions,
  BrowserListMediaSourcesOptions,
  BrowserMoveMouseOptions,
  BrowserPageDiagnosticsOptions,
  BrowserPageNavigationOptions,
  BrowserPageScrollOptions,
  BrowserPageStorageOptions,
  BrowserPageZoomOptions,
  BrowserPressKeyOptions,
  BrowserTargetActionOptions,
  BrowserUploadFileOptions,
  BrowserViewportOptions,
  BrowserWaitForSelectorOptions,
} from '@velaros/core/types'

import type { ToolContext } from '../../../main/tools/ToolTypes'

function createBrowserHarness(active = true): {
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
  waitedSelectors: BrowserWaitForSelectorOptions[]
  viewportChanges: BrowserViewportOptions[]
  pageZoomChanges: BrowserPageZoomOptions[]
  storageReads: BrowserPageStorageOptions[]
  evaluatedScripts: BrowserEvaluateScriptOptions[]
  fetchedResources: BrowserFetchResourceOptions[]
  listedMediaSources: BrowserListMediaSourcesOptions[]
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
  const waitedSelectors: BrowserWaitForSelectorOptions[] = []
  const viewportChanges: BrowserViewportOptions[] = []
  const pageZoomChanges: BrowserPageZoomOptions[] = []
  const storageReads: BrowserPageStorageOptions[] = []
  const evaluatedScripts: BrowserEvaluateScriptOptions[] = []
  const fetchedResources: BrowserFetchResourceOptions[] = []
  const listedMediaSources: BrowserListMediaSourcesOptions[] = []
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
          url: browserContext?.url ?? null,
          title: 'Example',
          canGoBack: false,
          canGoForward: false,
        }
      },
      inspectPage: async (options?: BrowserInspectPageOptions) => ({
        url: browserContext?.url ?? 'https://example.com',
        title: 'Example',
        metaDescription: null,
        text: `max:${options?.maxTextChars ?? 'default'}`,
        textTruncated: false,
        headings: [],
        links: [],
        actions: [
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
        ],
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
        ],
        capturedAt: 1,
      }),
      captureScreenshot: async (options?: BrowserCaptureScreenshotOptions) => ({
        url: 'https://example.com',
        path: `/tmp/browser-workspace/${options?.path ?? 'shot.png'}`,
        relativePath: options?.path ?? 'shot.png',
        width: options?.width ?? 1365,
        height: options?.height ?? 768,
        bytes: 12,
        capturedAt: 1,
      }),
      performTargetAction: async (options: BrowserTargetActionOptions) => {
        targetActions.push(options)
        const href = options.target.attributes.href
        if (options.action === 'click' && href) {
          browserContext = {
            url: href,
            workspaceRoot: '/tmp/browser-workspace-external',
          }
        }

        return {
          action: options.action,
          url: browserContext?.url ?? 'https://example.com',
          matched: true,
          selector: options.target.css,
          text: options.target.text,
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
      getPageDiagnostics: async (options?: BrowserPageDiagnosticsOptions) => ({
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
        capturedAt: 1,
      }),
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
      waitForSelector: async (options: BrowserWaitForSelectorOptions) => {
        waitedSelectors.push(options)
        return {
          url: browserContext?.url ?? 'https://example.com',
          selector: options.selector,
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
      listPendingEvents: async () => ({
        pending: [],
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
    waitedSelectors,
    viewportChanges,
    pageZoomChanges,
    storageReads,
    evaluatedScripts,
    fetchedResources,
    listedMediaSources,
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
    ['click']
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
    ['click']
  )
  const recipeRun = await browserTools.browser_recipe.execute(
    {
      action: 'run_skeleton',
      path: 'recipes/example-skeleton.json',
      inputs: {
        email: 'person@example.com',
        password: 'secret-pass',
        remember: 'true',
        country: 'Canada',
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
  const runRecord = JSON.parse(harness.files.get(runArtifactPath) ?? '{}') as {
    snapshotArtifacts: {
      before: Nullable<{ relativePath: string }>
      after: Nullable<{ relativePath: string }>
    }
    snapshotSaveSkippedReason: Nullable<string>
    stepResults: Array<{ status: string }>
  }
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
  const actionCountBeforeRerun = harness.targetActions.length
  const rerunDryRun = await browserTools.browser_recipe.execute(
    {
      action: 'rerun_from_run',
      path: runArtifactPath,
      dryRun: true,
      inputs: {
        email: 'person@example.com',
        password: 'secret-pass',
        email_2: 'backup@example.com',
        remember: 'true',
        country: 'Canada',
      },
    },
    harness.ctx
  )
  assert.equal((rerunDryRun as { dryRun: boolean }).dryRun, true)
  assert.equal((rerunDryRun as { readyStepCount: number }).readyStepCount, 7)
  assert.equal(harness.targetActions.length, actionCountBeforeRerun)
  assert.deepEqual(
    harness.targetActions.map((action) => action.action),
    ['click', 'fill', 'fill', 'fill', 'fill', 'click']
  )
  assert.equal(harness.targetActions[1].value, 'person@example.com')
  assert.equal(harness.targetActions[1].target.css, 'input[name="email"]')
  assert.equal(harness.targetActions[2].value, 'secret-pass')
  assert.equal(harness.targetActions[2].target.css, 'input[name="password"]')
  assert.equal(harness.targetActions[3].value, 'true')
  assert.equal(harness.targetActions[3].target.role, 'checkbox')
  assert.equal(harness.targetActions[4].value, 'Canada')
  assert.equal(harness.targetActions[4].target.role, 'combobox')
  assert.equal(harness.targetActions[5].target.css, 'button[data-testid="sign-in"]')
})

test('browser page control tools expose navigation, scrolling, element query, and diagnostics', async () => {
  const harness = createBrowserHarness(true)

  assert.equal(
    browserTools.browser_act.schema.safeParse({ action: 'navigate', navigationAction: 'goto' }).success,
    false
  )
  assert.equal(
    browserTools.browser_query_elements.schema.safeParse({ selector: 'button' }).success,
    false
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
  const waited = await browserTools.browser_act.execute(
    {
      action: 'wait_for_selector',
      selector: '#ready',
      visible: true,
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
  const storage = await browserTools.browser_read_page_storage.execute(
    {
      includeCookies: true,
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
  assert.equal((waited as { matched: boolean }).matched, true)
  assert.deepEqual(harness.waitedSelectors, [
    {
      selector: '#ready',
      visible: true,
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
  assert.equal((storage as { cookies?: Array<{ name: string }> }).cookies?.[0]?.name, 'seen')
  assert.equal((evaluated as { ok: boolean }).ok, true)
  assert.equal(harness.evaluatedScripts[0]?.script, 'document.title')
  assert.equal(harness.evaluatedScripts[0]?.mode, 'expression')
  assert.equal(harness.evaluatedScripts[0]?.timeoutMs, 1000)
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

  const storage = browserTools.browser_read_page_storage.surfaces?.guided?.schema.safeParse({
    includeCookies: true,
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

test('browser fetch tools are registered in collection', () => {
  assert.equal(typeof browserTools.browser_fetch_resource.execute, 'function')
  assert.equal(typeof browserTools.browser_list_media_sources.execute, 'function')
})
