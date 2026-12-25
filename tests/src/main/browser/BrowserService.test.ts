import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'

import type { DesktopBrowserPageCaptureFreezeEvent } from '@velaros/ipc'
import type { WebContents } from 'electron'

import type { ElectronBrowserRuntimeApi } from '@velaros-ai/capabilities/browser'
import type {
  BrowserPagePreviewFrame,
  BrowserPageZoomOptions,
  BrowserTurnContextSnapshot,
  BrowserUserScriptLastRun,
} from '@velaros-ai/capabilities/browser/contracts'
import { AppError } from '@velaros-ai/velaros/core/error'

import {
  type BrowserRuntimeCallbacks,
  BrowserService,
} from '@main/application/services/BrowserService'

type RuntimeMethod = keyof ElectronBrowserRuntimeApi

/** 记下每一次运行时调用的假运行时；个别方法可以给回答。 */
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-browser-service-'))
  const calls: Array<{ method: RuntimeMethod; args: unknown[] }> = []
  const answers: Partial<Record<RuntimeMethod, (...args: unknown[]) => unknown>> = {
    getTurnContextSnapshot: () => null,
    hideSession: async () => undefined,
    runUserScript: (): BrowserUserScriptLastRun => ({
      status: 'success',
      url: 'https://example.com/a',
      documentId: 'document-1',
      scriptRevision: 1,
      startedAt: 1,
      finishedAt: 2,
    }),
  }
  const runtime = new Proxy({} as ElectronBrowserRuntimeApi, {
    get:
      (_target, method: RuntimeMethod) =>
      (...args: unknown[]) => {
        calls.push({ method, args })
        return answers[method]?.(...args)
      },
  })
  let callbacks!: BrowserRuntimeCallbacks
  // 假的后台页面：记下开关；开出来的页面按会话给同一个对象。
  const pages = {
    contents: new Map<string, WebContents>(),
    opened: [] as string[],
    shown: [] as string[],
    closed: [] as string[],
    closedAll: 0,
    hidden: new Set<(sessionId: string) => void>(),
    changed: new Set<(sessionId: string) => void>(),
    visible: new Set<string>(),
    zoom: new Map<string, number>(),
    loaded: new Map<string, string>(),
    zoomRequested: new Set<(sessionId: string, options: BrowserPageZoomOptions) => void>(),
  }
  const show = async (sessionId: string): Promise<void> => {
    await callbacks.provideBackgroundPage(sessionId)
    pages.shown.push(sessionId)
    pages.visible.add(sessionId)
  }
  const service: BrowserService = new BrowserService({
    isAvailable: () => true,
    createRuntime: (given) => {
      callbacks = given
      return runtime
    },
    siteWorkspacePath: (url) => join(root, 'sites', new URL(url).hostname),
    userScriptsPath: join(root, 'user-scripts'),
    searchEngine: () => 'bing',
    pages: {
      ensure: async (sessionId) => {
        pages.opened.push(sessionId)
        const contents =
          pages.contents.get(sessionId) ??
          ({
            getURL: () => pages.loaded.get(sessionId) ?? service.getSite(sessionId)?.url ?? '',
            getTitle: () => '页面',
            getZoomFactor: () => pages.zoom.get(sessionId) ?? 1,
            loadURL: async (url: string) => {
              pages.loaded.set(sessionId, url)
              callbacks.onSessionSiteChange(sessionId, url)
            },
            isLoading: () => false,
            navigationHistory: { canGoBack: () => false, canGoForward: () => false },
          } as WebContents)
        pages.contents.set(sessionId, contents)
        return contents
      },
      get: (sessionId) => {
        const webContents = pages.contents.get(sessionId)
        return webContents ? { webContents, visible: pages.visible.has(sessionId) } : null
      },
      show,
      toggle: async (sessionId) => {
        if (pages.visible.delete(sessionId)) {
          for (const listener of pages.hidden) listener(sessionId)
          return false
        }
        await show(sessionId)
        return true
      },
      showPanel: async () => {},
      close: async (sessionId) => {
        pages.closed.push(sessionId)
        pages.contents.delete(sessionId)
        pages.visible.delete(sessionId)
      },
      closeAll: async () => {
        pages.closedAll += 1
        pages.contents.clear()
      },
      onHidden: (listener) => {
        pages.hidden.add(listener)
        return () => pages.hidden.delete(listener)
      },
      onChanged: (listener) => {
        pages.changed.add(listener)
        return () => pages.changed.delete(listener)
      },
      onZoomRequested: (listener) => {
        pages.zoomRequested.add(listener)
        return () => pages.zoomRequested.delete(listener)
      },
    },
  })
  const siteChanges: Array<{ sessionId: string }> = []
  service.onSiteChanged((sessionId) => siteChanges.push({ sessionId }))
  t.after(async () => {
    await service.close()
    await rm(root, { recursive: true, force: true })
  })
  const called = (method: RuntimeMethod) => calls.filter((call) => call.method === method)
  return {
    root,
    service,
    callbacks: () => callbacks,
    calls,
    called,
    answers,
    siteChanges,
    pages,
  }
}

const FrozenFrame: BrowserPagePreviewFrame = {
  dataUrl: 'data:image/jpeg;base64,AAAA',
  width: 2880,
  height: 1800,
  url: 'https://example.com/',
  title: null,
  capturedAt: 1,
}

void test('a capture that moves the page on screen starts once the interface has covered it, and the release takes the cover off', async (t) => {
  const f = await fixture(t)
  await f.service.enterSite('s1', 'https://example.com')
  await f.service.showSessionWindow('s1')
  const events: DesktopBrowserPageCaptureFreezeEvent[] = []
  f.service.onPageCaptureFreeze((event) => events.push(event))
  const freeze = (frame: Nullable<BrowserPagePreviewFrame>) =>
    Promise.resolve(f.callbacks().onPageCaptureFreeze('s1', frame))

  let covered = false
  const freezing = freeze(FrozenFrame).then(() => {
    covered = true
  })
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(covered, false, '界面还没回执，截图不开始')
  assert.equal(events.length, 1)
  assert.equal(events[0]?.sessionId, 's1')
  assert.equal(events[0]?.frame, FrozenFrame)

  f.service.confirmPageCaptureFrozen('another-freeze')
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(covered, false, '别的定格的回执不算')
  f.service.confirmPageCaptureFrozen(events[0]!.freezeId)
  await freezing
  assert.equal(covered, true)

  await freeze(null)
  assert.equal(events.length, 2)
  assert.equal(events[1]?.frame, null)
})

void test('a freeze the interface never confirms is let through by its release; with nobody listening there is no wait', async (t) => {
  const f = await fixture(t)
  await f.service.enterSite('s1', 'https://example.com')
  await f.service.showSessionWindow('s1')
  const freeze = (frame: Nullable<BrowserPagePreviewFrame>) =>
    Promise.resolve(f.callbacks().onPageCaptureFreeze('s1', frame))

  await freeze(FrozenFrame)

  const unsubscribe = f.service.onPageCaptureFreeze(() => undefined)
  const stuck = freeze(FrozenFrame)
  await freeze(null)
  await stuck
  unsubscribe()
})

async function waitFor(check: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 2_000
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('等待超时')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

void test('entering a site records it with its site workspace and tells the listeners', async (t) => {
  const f = await fixture(t)
  const site = await f.service.enterSite('s1', 'example.com')
  assert.equal(new URL(site.url).hostname, 'example.com')
  assert.equal(site.workspaceRoot, join(f.root, 'sites', 'example.com'))
  assert.deepEqual(f.service.getSite('s1'), site)
  assert.deepEqual(f.siteChanges, [{ sessionId: 's1' }])

  // 不像网址的输入按设置里的搜索引擎搜
  assert.match((await f.service.enterSite('s2', 'velaros 浏览器')).url, /bing\.com/)
  await assert.rejects(
    () => f.service.enterSite('s3', '   '),
    (error) => error instanceof AppError && error.code === 'VALIDATION'
  )
  assert.equal(f.service.getSite('s3'), null)
})

void test('the page leads: navigation moves the site, closing the page clears it once', async (t) => {
  const f = await fixture(t)
  await f.service.enterSite('s1', 'https://example.com')
  const history = { entries: [{ url: 'https://docs.example.org/' }], index: 0 }
  f.callbacks().onSessionSiteChange('s1', 'https://docs.example.org/', history)
  assert.deepEqual(f.service.getSite('s1'), {
    url: 'https://docs.example.org/',
    workspaceRoot: join(f.root, 'sites', 'docs.example.org'),
  })
  assert.deepEqual(f.siteChanges.at(-1), { sessionId: 's1' })

  f.callbacks().onSessionClosed('s1')
  f.callbacks().onSessionClosed('s1')
  assert.equal(f.service.getSite('s1'), null)
  assert.equal(f.siteChanges.length, 3)

  await f.service.enterSite('s1', 'https://example.com')
  await f.service.leaveSite('s1')
  assert.deepEqual(
    f.called('closeSession').map((call) => call.args),
    [['s1']]
  )
  assert.equal(f.service.getSite('s1'), null)
})

void test("the model's port opens sites through the page and reads the current site on every call", async (t) => {
  const f = await fixture(t)
  const caller = new AbortController()
  const { signal } = caller
  const port = f.service.conversation('s1').port(signal)
  assert.equal(port.isActive(), false)
  await assert.rejects(
    port.showPage(),
    (error) => error instanceof AppError && error.code === 'VALIDATION'
  )

  const site = await port.enterSite('https://example.com')
  assert.deepEqual(f.pages.shown, ['s1'])
  assert.equal(port.isActive(), true)
  assert.deepEqual(port.getContext(), site)
  const openArgs = f.called('openPage').at(-1)!.args
  const activeSignal = openArgs[2]
  assert.ok(activeSignal instanceof AbortSignal)
  assert.deepEqual(openArgs.slice(0, 2), ['s1', site])

  // 用户在页面上点到了别的站点：下一次调用落在新站点上
  f.callbacks().onSessionSiteChange('s1', 'https://docs.example.org/')
  await port.inspectPage({ maxTextChars: 100 })
  assert.deepEqual(f.called('inspectPage').at(-1)?.args, [
    's1',
    f.service.getSite('s1'),
    { maxTextChars: 100 },
    activeSignal,
  ])

  await port.leaveSite()
  assert.equal(port.isActive(), false)
  assert.deepEqual(f.called('closeSession').at(-1)?.args, ['s1'])
  caller.abort()
  assert.equal(activeSignal.aborted, true)
})

void test('hiding an automatically shown browser keeps it hidden for the rest of the run', async (t) => {
  const f = await fixture(t)
  const { signal } = new AbortController()
  const browser = f.service.conversation('s1')
  await browser.port(signal).enterSite('https://example.com')
  const contents = f.pages.contents.get('s1')
  f.pages.visible.delete('s1')
  for (const listener of f.pages.hidden) listener('s1')

  await browser.port(signal).enterSite('https://example.com/another-page')
  await browser.port(signal).navigatePage({ action: 'reload' })
  assert.deepEqual(f.pages.shown, ['s1'])
  assert.equal(f.pages.contents.get('s1'), contents)

  const nextRun = f.service.conversation('s1')
  await nextRun.port(signal).getPageState()
  assert.deepEqual(f.pages.shown, ['s1'])
  await nextRun.port(signal).navigatePage({ action: 'reload' })
  assert.deepEqual(f.pages.shown, ['s1', 's1'])
  assert.equal(f.pages.contents.get('s1'), contents)

  const explicitRun = f.service.conversation('s1')
  await explicitRun.port(signal).showPage()
  f.pages.visible.delete('s1')
  for (const listener of f.pages.hidden) listener('s1')
  await explicitRun.port(signal).navigatePage({ action: 'reload' })
  assert.deepEqual(f.pages.shown, ['s1', 's1', 's1'])
})

void test('every frame tells the model which page the session is on', async (t) => {
  const f = await fixture(t)
  const browser = f.service.conversation('s1')
  assert.deepEqual(browser.environment(), { browser: '还没进站点' })

  await f.service.enterSite('s1', 'https://example.com')
  const snapshot: BrowserTurnContextSnapshot = {
    url: 'https://example.com/pricing',
    title: '价格',
    loadState: 'loaded',
    lastNavigationError: null,
    visible: true,
    viewport: null,
    pendingEvents: { dialog: 1, download: 0, permission: 0 },
    recentErrorCount: 0,
    capturedAt: 1,
  }
  f.answers.getTurnContextSnapshot = () => snapshot
  assert.deepEqual(browser.environment(), {
    browser: 'https://example.com/pricing「价格」；待处理：弹窗 1',
  })
})

void test('explicit external resources open lazily and release only their own pages', async (t) => {
  const f = await fixture(t)
  const external = new Set<string>()
  f.answers.hasExternalPage = (id) => external.has(String(id))
  f.answers.launchExternalBrowserPage = (id) => {
    external.add(String(id))
  }
  const signal = new AbortController().signal
  const main = f.service.conversation('main')
  const first = f.service.externalConversation('child-1')
  const second = f.service.externalConversation('child-2')
  const unused = f.service.externalConversation('unused')
  await unused.close!()
  assert.deepEqual(f.called('closeSession'), [])
  await main.port(signal).enterSite('https://example.com/main')
  await first.port(signal).enterSite('https://example.com/first')
  await second.port(signal).enterSite('https://example.com/second')
  await first.port(signal).enterSite('https://example.com/continued')
  assert.deepEqual(
    f.called('launchExternalBrowserPage').map((call) => call.args[0]),
    ['child-1', 'child-2']
  )
  assert.deepEqual(
    f.called('openPage').map((call) => call.args[0]),
    ['main', 'child-1']
  )
  const launchSignal = f.called('launchExternalBrowserPage')[0]!.args[3]
  assert.ok(launchSignal instanceof AbortSignal && !launchSignal.aborted)
  assert.deepEqual(f.pages.shown, ['main'])
  assert.equal(await f.callbacks().provideBackgroundPage('child-1'), null)
  await first.close!()
  assert.deepEqual(
    f.called('closeSession').map((call) => call.args[0]),
    ['child-1']
  )
  assert.equal(f.service.getSite('child-1'), null)
  assert.equal(f.service.getSite('main')!.url, 'https://example.com/main')
  assert.equal(f.service.getSite('child-2')!.url, 'https://example.com/second')
  await second.close!()
})

void test('model scripts start disabled, can be explicitly enabled, and inject when the page is ready', async (t) => {
  const f = await fixture(t)
  await f.service.enterSite('s1', 'https://example.com')
  const draft = { name: '标记', code: 'console.info(1)', match: ['https://example.com/*'] }

  const fromModel = await f.service
    .conversation('s1')
    .port(new AbortController().signal)
    .manageUserScripts({ action: 'create', script: { ...draft, enabled: true } })
  assert.equal(fromModel.script?.enabled, false)
  assert.equal(fromModel.script?.source, 'agent')

  const enabledScript = await f.service
    .conversation('s1')
    .port(new AbortController().signal)
    .manageUserScripts({
      action: 'set_enabled',
      id: fromModel.script!.id,
      enabled: true,
    })
  assert.equal(enabledScript.script?.enabled, true)

  f.callbacks().onSessionPageReady('s1', 'https://example.com/a')
  await waitFor(() => f.called('runUserScript').length > 0)
  const [sessionId, page, candidate] = f.called('runUserScript')[0]!.args as [
    string,
    { url: string },
    { script: { id: string } },
  ]
  assert.equal(sessionId, 's1')
  assert.equal(page.url, 'https://example.com/a')
  assert.equal(candidate.script.id, enabledScript.script?.id)
  assert.equal(f.called('runUserScript').length, 1)
  // 这次注入的结果记进脚本的上次运行
  await waitFor(async () => {
    const { overview } = await f.service
      .conversation('s1')
      .port(new AbortController().signal)
      .manageUserScripts({ action: 'list' })
    return overview.scripts.some((script) => script.lastRun?.documentId === 'document-1')
  })
})

void test('showing a redirected page uses its current site instead of repeating the original navigation', async (t) => {
  const f = await fixture(t)
  await f.service.enterSite('main', 'https://example.com')
  await f.service.showSessionWindow('main')
  f.answers.openPage = () =>
    f.callbacks().onSessionSiteChange('main', 'https://example.com/verified')
  await f.service.enterSite('main', 'https://example.com/redirect')
  assert.deepEqual(f.called('showPage').at(-1)?.args.slice(0, 2), [
    'main',
    f.service.getSite('main'),
  ])
  assert.equal(f.service.getSite('main')?.url, 'https://example.com/verified')
})

void test('native pages are retained between model runs and window visibility changes, and released on leave', async (t) => {
  const f = await fixture(t)
  await f.service.enterSite('main', 'https://example.com/books')
  const first = await f.callbacks().provideBackgroundPage('main')
  f.service.conversation('main')
  f.service.conversation('main')
  assert.equal((await f.callbacks().provideBackgroundPage('main'))?.webContents, first?.webContents)
  assert.equal((await f.service.toggleSessionWindow('main')).visible, true)
  const hidden = await f.service.toggleSessionWindow('main')
  assert.equal(hidden.visible, false)
  assert.equal(hidden.url, 'https://example.com/books')
  assert.equal(f.called('hideSession').at(-1)?.args[0], 'main')
  assert.equal((await f.service.toggleSessionWindow('main')).visible, true)
  assert.equal(f.pages.contents.get('main'), first?.webContents)
  assert.equal(f.pages.closed.length, 0)
  assert.equal(
    f.called('presentPage').length,
    0,
    'showing never reattaches or reloads the native page'
  )
  await f.service.leaveSite('main')
  assert.deepEqual(f.pages.closed, ['main'])
  assert.equal(f.service.getSessionState('main').site, null)
})

void test('opening the browser home navigates the same native page without releasing its window', async (t) => {
  const f = await fixture(t)
  await f.service.enterSite('main', 'https://example.com/books')
  await f.service.showSessionWindow('main')
  const contents = f.pages.contents.get('main')
  f.answers.getTurnContextSnapshot = (): BrowserTurnContextSnapshot => ({
    url: 'https://example.com/books',
    title: 'Failed page',
    loadState: 'error',
    lastNavigationError: {
      url: 'https://example.com/books',
      errorCode: -102,
      errorDescription: 'ERR_CONNECTION_REFUSED',
    },
    visible: true,
    viewport: null,
    pendingEvents: { dialog: 0, download: 0, permission: 0 },
    recentErrorCount: 1,
    capturedAt: 1,
  })
  const state = await f.service.openHome('main')
  assert.equal(f.pages.contents.get('main'), contents)
  assert.equal(state.site, null)
  assert.equal(state.url, '')
  assert.equal(state.title, '')
  assert.equal(state.error, null)
  assert.equal(state.visible, true)
  assert.equal(f.called('closeSession').length, 0)
  assert.deepEqual(f.pages.closed, [])
  f.callbacks().onSessionSiteChange('main', 'about:blank')
  assert.equal(f.service.getSite('main'), null)
  f.callbacks().onSessionPageReady('main', 'https://example.com/books')
  assert.equal(f.service.getSite('main')?.url, 'https://example.com/books')
  await f.service.conversation('main').port(new AbortController().signal).leaveSite()
  assert.deepEqual(f.pages.closed, ['main'])
})

void test('window controls use runtime viewport, real page zoom and the shared screenshot route', async (t) => {
  const f = await fixture(t)
  const site = await f.service.enterSite('main', 'https://example.com')
  await f.service.showSessionWindow('main')
  const viewport = { width: 1440, height: 900, mobile: false }
  const snapshot: BrowserTurnContextSnapshot = {
    url: site.url,
    title: '页面',
    loadState: 'loaded',
    lastNavigationError: null,
    visible: true,
    viewport,
    pendingEvents: { dialog: 0, download: 0, permission: 0 },
    recentErrorCount: 0,
    capturedAt: 1,
  }
  f.answers.getTurnContextSnapshot = () => snapshot
  await f.service.setViewport('main', viewport)
  assert.deepEqual(f.called('setViewport').at(-1)?.args.slice(0, 3), ['main', site, viewport])
  assert.deepEqual(f.service.getSessionState('main').viewport, viewport)
  f.answers.setPageZoom = (sessionId, _site, options) => {
    const factor = (options as BrowserPageZoomOptions).zoomFactor ?? 1
    f.pages.zoom.set(String(sessionId), factor)
    return { url: site.url, zoomFactor: factor, previousZoomFactor: 1, capturedAt: 1 }
  }
  for (const listener of f.pages.zoomRequested)
    listener('main', { action: 'set', zoomFactor: 1.25 })
  await waitFor(() => f.service.getSessionState('main').zoomFactor === 1.25)
  const screenshot = {
    width: 1440,
    height: 900,
    fullPage: false,
    waitForDomStable: false,
    waitForNetworkIdle: false,
  }
  await f.service.captureScreenshot('main', screenshot)
  assert.deepEqual(f.called('captureScreenshot').at(-1)?.args.slice(0, 3), [
    'main',
    site,
    screenshot,
  ])
  await f.service.close()
  assert.equal(f.pages.zoomRequested.size, 0)
})

void test('user script management preserves the user enabled choice in the shared script store', async (t) => {
  const f = await fixture(t)
  await f.service.enterSite('s1', 'https://example.com')
  const created = await f.service.manageUserScripts('s1', {
    action: 'create',
    script: {
      name: '用户脚本',
      code: 'console.info(1)',
      match: ['https://example.com/*'],
      enabled: true,
    },
  })
  assert.equal(created.script?.source, 'user')
  assert.equal(created.script?.enabled, true)
  const listed = await f.service.manageUserScripts('s1', { action: 'list' })
  assert.equal(listed.overview.scripts[0]?.id, created.script?.id)
})

void test('the artifact panel lists and reads real site files through the Platform file boundary', async (t) => {
  const f = await fixture(t)
  const site = await f.service.enterSite('s1', 'https://example.com')
  await mkdir(join(site.workspaceRoot, 'artifacts/screenshots/model'), { recursive: true })
  await writeFile(join(site.workspaceRoot, 'artifacts/screenshots/page.png'), 'image')
  await writeFile(join(site.workspaceRoot, 'artifacts/screenshots/model/copy.png'), 'model copy')
  await writeFile(join(site.workspaceRoot, 'notes.txt'), 'actual site text')
  await writeFile(join(site.workspaceRoot, '.hidden'), 'hidden')
  const overview = await f.service.listArtifacts('s1')
  assert.deepEqual(overview.artifacts.map((item) => item.relativePath).sort(), [
    'artifacts/screenshots/page.png',
    'notes.txt',
  ])
  assert.equal(overview.artifacts.find((item) => item.kind === 'screenshot')?.size, 5)
  assert.equal((await f.service.readWorkspaceFile('s1', 'notes.txt')).content, 'actual site text')
  await writeFile(join(f.root, 'outside.txt'), 'outside')
  await assert.rejects(f.service.readWorkspaceFile('s1', join(f.root, 'outside.txt')))
})

void test('hiding the browser window releases a pending capture handshake', async (t) => {
  const f = await fixture(t)
  await f.service.enterSite('s1', 'https://example.com')
  await f.service.showSessionWindow('s1')
  f.service.onPageCaptureFreeze(() => {})
  let released = false
  const freezing = Promise.resolve(f.callbacks().onPageCaptureFreeze('s1', FrozenFrame)).then(
    () => {
      released = true
    }
  )
  await Promise.resolve()
  assert.equal(released, false)
  for (const hidden of f.pages.hidden) hidden('s1')
  await freezing
  assert.equal(released, true)
})

void test('stopping the browser releases its capture and pages, cancels both control ports and discards late replies', async (t) => {
  const f = await fixture(t)
  const caller = new AbortController()
  const internal = f.service.conversation('s1')
  const external = f.service.externalConversation('external:s1')
  const port = internal.port(caller.signal)
  const outside = external.port(caller.signal)
  await port.enterSite('https://example.com')
  await outside.enterSite('https://example.com')
  f.service.onPageCaptureFreeze(() => {})
  const frozen = f.callbacks().onPageCaptureFreeze('s1', FrozenFrame)
  const result = Promise.withResolvers<void>()
  f.answers.inspectPage = () => result.promise
  const inspecting = port.inspectPage({})
  const signal = f.called('inspectPage').at(-1)!.args[3]
  assert.ok(signal instanceof AbortSignal)

  await f.service.close()
  await frozen
  assert.equal(signal.aborted, true)
  assert.equal(caller.signal.aborted, false)
  assert.equal(f.pages.contents.size, 0)
  assert.equal(f.pages.hidden.size + f.pages.changed.size + f.pages.zoomRequested.size, 0)
  assert.equal(f.called('dispose').length, 1)
  result.resolve()
  await assert.rejects(inspecting, { code: 'UNAVAILABLE' })
  f.callbacks().onSessionPageReady('s1', 'https://example.com/late')
  assert.equal(await f.callbacks().provideBackgroundPage('s1'), null)
  assert.deepEqual(internal.environment(), {})
  assert.deepEqual(external.environment(), {})
  await assert.rejects(outside.enterSite('https://example.com'), { code: 'UNAVAILABLE' })
  await assert.rejects(port.leaveSite(), { code: 'UNAVAILABLE' })
  await assert.rejects(f.service.openHome('new'), { code: 'UNAVAILABLE' })
  await external.close?.()
  assert.equal(f.called('launchExternalBrowserPage').length, 1)
  assert.equal(f.called('closeSession').length, 0)
})

void test('聊天链接在网络返回前显示，重复点击合并，隐藏后不抢焦点', async (t) => {
  const f = await fixture(t)
  const request = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  f.answers.openPage = async () => {
    started.resolve()
    await request.promise
  }
  const first = f.service.enterSite('chat', 'https://example.com', true)
  const repeated = f.service.enterSite('chat', 'https://example.com', true)
  await started.promise
  assert.deepEqual(f.pages.shown, ['chat'])
  assert.equal(f.called('openPage').length, 1)
  f.pages.visible.delete('chat')
  request.resolve()
  await Promise.all([first, repeated])
  assert.deepEqual(f.pages.shown, ['chat'])
  assert.equal(f.called('showPage').length, 0)
})
void test('首次加载失败能重试，普通后台导航不显示窗口', async (t) => {
  const f = await fixture(t)
  f.answers.openPage = async () => {
    throw new AppError('UNAVAILABLE', 'offline')
  }
  await assert.rejects(f.service.enterSite('chat', 'https://example.com', true), /offline/)
  assert.deepEqual(f.pages.shown, ['chat'])
  f.answers.openPage = async () => undefined
  await f.service.enterSite('chat', 'https://example.com', true)
  await f.service.enterSite('background', 'https://example.com')
  assert.equal(f.called('openPage').length, 3)
  assert.deepEqual(f.pages.shown, ['chat', 'chat'])
})
