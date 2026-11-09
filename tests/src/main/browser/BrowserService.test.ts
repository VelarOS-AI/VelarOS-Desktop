import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'

import type { DesktopBrowserPageCaptureFreezeEvent } from '@velaros/ipc'
import type { WebContents } from 'electron'

import type { ElectronBrowserRuntimeApi } from '@velaros-ai/capabilities/browser'
import type {
  BrowserNavigationHistoryRestore,
  BrowserPagePreviewFrame,
  BrowserTurnContextSnapshot,
  BrowserUserScriptLastRun,
} from '@velaros-ai/capabilities/browser/contracts'
import { AppError } from '@velaros-ai/velaros/core/error'

import { linkPreviewsToBackgroundPages } from '@main/application/services/BrowserBackgroundPreviews'
import { BrowserPreviewService } from '@main/application/services/BrowserPreviewService'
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
    closed: [] as string[],
    closedAll: 0,
    listeners: new Set<(sessionId: string, open: boolean) => void>(),
  }
  const service = new BrowserService({
    createRuntime: (given) => {
      callbacks = given
      return runtime
    },
    siteWorkspacePath: (url) => join(root, 'sites', new URL(url).hostname),
    userScriptsPath: join(root, 'user-scripts'),
    searchEngine: () => 'bing',
    backgroundPages: {
      open: (sessionId) => {
        pages.opened.push(sessionId)
        const contents = pages.contents.get(sessionId) ?? ({} as WebContents)
        const wasOpen = pages.contents.has(sessionId)
        pages.contents.set(sessionId, contents)
        if (!wasOpen) for (const listener of pages.listeners) listener(sessionId, true)
        return contents
      },
      close: (sessionId) => {
        pages.closed.push(sessionId)
        if (pages.contents.delete(sessionId))
          for (const listener of pages.listeners) listener(sessionId, false)
      },
      closeAll: () => {
        pages.closedAll += 1
        for (const sessionId of pages.contents.keys())
          for (const listener of pages.listeners) listener(sessionId, false)
        pages.contents.clear()
      },
      onChanged: (listener) => {
        pages.listeners.add(listener)
        return () => pages.listeners.delete(listener)
      },
    },
  })
  const siteChanges: Array<{ sessionId: string; history?: BrowserNavigationHistoryRestore }> = []
  service.onSiteChanged((sessionId, history) => siteChanges.push({ sessionId, history }))
  const previewCalls: string[] = []
  const unlinkPreviews = linkPreviewsToBackgroundPages({
    browser: service,
    sessionTitle: async () => '浏览器任务',
    windows: {
      show: async (sessionId) => {
        previewCalls.push(`show:${sessionId}`)
      },
      close: (sessionId) => {
        previewCalls.push(`close:${sessionId}`)
      },
    },
  })
  t.after(async () => {
    unlinkPreviews()
    service.close()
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
    previewCalls,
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
  const site = f.service.enterSite('s1', 'example.com')
  assert.equal(new URL(site.url).hostname, 'example.com')
  assert.equal(site.workspaceRoot, join(f.root, 'sites', 'example.com'))
  assert.deepEqual(f.service.getSite('s1'), site)
  assert.deepEqual(f.siteChanges, [{ sessionId: 's1', history: undefined }])

  // 不像网址的输入按设置里的搜索引擎搜
  assert.match(f.service.enterSite('s2', 'velaros 浏览器').url, /bing\.com/)
  assert.throws(
    () => f.service.enterSite('s3', '   '),
    (error) => error instanceof AppError && error.code === 'VALIDATION'
  )
  assert.equal(f.service.getSite('s3'), null)
})

void test('the page leads: navigation moves the site, closing the page clears it once', async (t) => {
  const f = await fixture(t)
  f.service.enterSite('s1', 'https://example.com')
  const history = { entries: [{ url: 'https://docs.example.org/' }], index: 0 }
  f.callbacks().onSessionSiteChange('s1', 'https://docs.example.org/', history)
  assert.deepEqual(f.service.getSite('s1'), {
    url: 'https://docs.example.org/',
    workspaceRoot: join(f.root, 'sites', 'docs.example.org'),
  })
  assert.deepEqual(f.siteChanges.at(-1), { sessionId: 's1', history })

  f.callbacks().onSessionClosed('s1')
  f.callbacks().onSessionClosed('s1')
  assert.equal(f.service.getSite('s1'), null)
  assert.equal(f.siteChanges.length, 3)

  f.service.enterSite('s1', 'https://example.com')
  await f.service.leaveSite('s1')
  assert.deepEqual(
    f.called('closeSession').map((call) => call.args),
    [['s1']]
  )
  assert.equal(f.service.getSite('s1'), null)
})

void test("the model's port opens sites through the page and reads the current site on every call", async (t) => {
  const f = await fixture(t)
  const signal = new AbortController().signal
  const port = f.service.conversation('s1', 'embedded').port(signal)
  assert.equal(port.isActive(), false)
  await assert.rejects(
    port.showPage(),
    (error) => error instanceof AppError && error.code === 'VALIDATION'
  )

  const site = await port.enterSite('https://example.com')
  assert.equal(port.isActive(), true)
  assert.deepEqual(port.getContext(), site)
  assert.deepEqual(f.called('openPage').at(-1)?.args, ['s1', site, signal])

  // 用户在页面上点到了别的站点：下一次调用落在新站点上
  f.callbacks().onSessionSiteChange('s1', 'https://docs.example.org/')
  await port.inspectPage({ maxTextChars: 100 })
  assert.deepEqual(f.called('inspectPage').at(-1)?.args, [
    's1',
    f.service.getSite('s1'),
    { maxTextChars: 100 },
    signal,
  ])

  await port.leaveSite()
  assert.equal(port.isActive(), false)
  assert.deepEqual(f.called('closeSession').at(-1)?.args, ['s1'])
})

void test('every frame tells the model which page the session is on', async (t) => {
  const f = await fixture(t)
  const browser = f.service.conversation('s1', 'embedded')
  assert.deepEqual(browser.environment(), { browser: '还没进站点' })

  f.service.enterSite('s1', 'https://example.com')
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

void test('artifacts are grouped by the directory Platform writes them to', async (t) => {
  const f = await fixture(t)
  const site = f.service.enterSite('s1', 'https://example.com')
  const files = [
    'artifacts/screenshots/browser-1.png',
    'artifacts/screenshots/model/browser-1-model.webp',
    'artifacts/exports/page-1.pdf',
    'artifacts/recordings/checkout.gif',
    'artifacts/performance/trace-1.json.gz',
    'artifacts/memory/heap-1.heapsnapshot',
    'downloads/report.csv',
    '.DS_Store',
  ]
  for (const [index, file] of files.entries()) {
    await mkdir(dirname(join(site.workspaceRoot, file)), { recursive: true })
    await writeFile(join(site.workspaceRoot, file), 'x')
    // 越往后写的越新
    const modified = new Date(Date.UTC(2026, 8, 27, 8, index))
    await utimes(join(site.workspaceRoot, file), modified, modified)
  }

  const overview = await f.service.listArtifacts('s1')
  assert.deepEqual(overview.browserContext, site)
  assert.deepEqual(
    overview.artifacts.map((artifact) => [artifact.kind, artifact.relativePath]).sort(),
    [
      ['diagnostic', 'artifacts/memory/heap-1.heapsnapshot'],
      ['diagnostic', 'artifacts/performance/trace-1.json.gz'],
      ['export', 'artifacts/exports/page-1.pdf'],
      ['file', 'downloads/report.csv'],
      ['recording', 'artifacts/recordings/checkout.gif'],
      ['screenshot', 'artifacts/screenshots/browser-1.png'],
    ]
  )
  // 新的在前，带大小与修改时间；到了上限截掉的是旧的
  assert.deepEqual(
    (await f.service.listArtifacts('s1', 2)).artifacts.map((artifact) => [
      artifact.relativePath,
      artifact.size,
      artifact.modifiedAt,
    ]),
    [
      ['downloads/report.csv', 1, Date.UTC(2026, 8, 27, 8, 6)],
      ['artifacts/memory/heap-1.heapsnapshot', 1, Date.UTC(2026, 8, 27, 8, 5)],
    ]
  )
  assert.equal((await f.service.readWorkspaceFile('s1', 'downloads/report.csv')).content, 'x')
  await assert.rejects(f.service.readWorkspaceFile('s1', '../outside.txt'))
})

void test('scripts the model writes start disabled; the interface keeps its switch and page-ready injects', async (t) => {
  const f = await fixture(t)
  f.service.enterSite('s1', 'https://example.com')
  const draft = { name: '标记', code: 'console.info(1)', match: ['https://example.com/*'] }

  const fromModel = await f.service
    .conversation('s1', 'embedded')
    .port(new AbortController().signal)
    .manageUserScripts({ action: 'create', script: { ...draft, enabled: true } })
  assert.equal(fromModel.script?.enabled, false)
  assert.equal(fromModel.script?.source, 'agent')

  const fromUser = await f.service.manageUserScripts('s1', {
    action: 'create',
    script: { ...draft, name: '启用的', enabled: true },
  })
  assert.equal(fromUser.script?.enabled, true)
  assert.equal(fromUser.script?.source, 'user')

  f.callbacks().onSessionPageReady('s1', 'https://example.com/a')
  await waitFor(() => f.called('runUserScript').length > 0)
  const [sessionId, page, candidate] = f.called('runUserScript')[0]!.args as [
    string,
    { url: string },
    { script: { id: string } },
  ]
  assert.equal(sessionId, 's1')
  assert.equal(page.url, 'https://example.com/a')
  assert.equal(candidate.script.id, fromUser.script?.id)
  assert.equal(f.called('runUserScript').length, 1)
  // 这次注入的结果记进脚本的上次运行
  await waitFor(async () => {
    const { overview } = await f.service.manageUserScripts('s1', { action: 'list' })
    return overview.scripts.some((script) => script.lastRun?.documentId === 'document-1')
  })
})

void test('a running session with no page on screen gets a background page at its site; it goes when the interface takes over, the run ends or the site is left', async (t) => {
  const f = await fixture(t)
  f.service.enterSite('s1', 'https://example.com/books')
  // 没有运行拿着浏览器（比如界面自己的操作）：不开，照旧等界面挂载
  assert.equal(await f.callbacks().provideBackgroundPage('s1'), null)

  f.service.conversation('s1', 'embedded')
  assert.deepEqual(await f.callbacks().provideBackgroundPage('s1'), {
    webContents: f.pages.contents.get('s1'),
    url: 'https://example.com/books',
  })
  // 运行着但还没进站点：没有地址可开
  f.service.conversation('s2', 'embedded')
  assert.equal(await f.callbacks().provideBackgroundPage('s2'), null)
  assert.deepEqual(f.pages.opened, ['s1'])

  // 界面的 webview 接管之后关掉
  await f.service.attachPage({ sessionId: 's1', webContentsId: 7 })
  assert.equal(f.called('presentPage').length, 1)
  assert.deepEqual(f.pages.closed, ['s1'])

  // 这一轮结束：关掉，之后不再开
  f.service.settleRun('s1')
  assert.deepEqual(f.pages.closed, ['s1', 's1'])
  assert.equal(await f.callbacks().provideBackgroundPage('s1'), null)

  // 离开站点、运行时关掉会话、应用退出也都关
  await f.service.leaveSite('s1')
  f.callbacks().onSessionClosed('s2')
  assert.deepEqual(f.pages.closed, ['s1', 's1', 's1', 's2'])
  f.service.close()
  assert.equal(f.pages.closedAll, 1)
})

void test('background preview subscriptions stop delivering after release', async (t) => {
  const f = await fixture(t)
  const changes: Array<[string, boolean]> = []
  const unsubscribe = f.service.onBackgroundPreviewChanged((sessionId, open) =>
    changes.push([sessionId, open])
  )
  for (const listener of f.pages.listeners) listener('s1', true)
  unsubscribe()
  for (const listener of f.pages.listeners) listener('s1', false)
  assert.deepEqual(changes, [['s1', true]])
})

void test('first navigation in a visible workspace never shows a preview while the webview is loading', async (t) => {
  const f = await fixture(t)
  // 工作区先显示空白首页，随后模型才进站；后台页必须仍能供正在等待的模型使用。
  f.service.setWorkspaceVisible('s1', 1, true)
  f.service.conversation('s1', 'embedded')
  f.service.enterSite('s1', 'https://example.com/books')
  const page = await f.callbacks().provideBackgroundPage('s1')
  assert.equal(page?.webContents, f.pages.contents.get('s1'))
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(
    f.previewCalls.some((call) => call.startsWith('show:')),
    false
  )

  // presentPage 尚未完成时也保持前台，不依赖网页加载速度或延迟计时器。
  const attaching = Promise.withResolvers<unknown>()
  f.answers.presentPage = () => attaching.promise
  const attached = f.service.attachPage({ sessionId: 's1', webContentsId: 7 })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(
    f.previewCalls.some((call) => call.startsWith('show:')),
    false
  )
  attaching.resolve(undefined)
  await attached
  assert.equal(
    f.previewCalls.some((call) => call.startsWith('show:')),
    false
  )
})

void test('switching away opens the background preview and returning closes it before the webview attaches', async (t) => {
  const f = await fixture(t)
  f.service.setWorkspaceVisible('s1', 1, true)
  f.service.conversation('s1', 'embedded')
  f.service.enterSite('s1', 'https://example.com')
  await f.callbacks().provideBackgroundPage('s1')
  f.service.setWorkspaceVisible('s1', 1, false)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(
    f.previewCalls.filter((call) => call.startsWith('show:')),
    ['show:s1']
  )
  f.service.setWorkspaceVisible('s1', 1, true)
  assert.equal(f.previewCalls.at(-1), 'close:s1')

  // 已开始异步查标题时切回，也不能迟到地弹窗。
  f.service.setWorkspaceVisible('s1', 1, false)
  f.service.setWorkspaceVisible('s1', 1, true)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(
    f.previewCalls.filter((call) => call.startsWith('show:')),
    ['show:s1']
  )
})

void test('visibility belongs to each window and session; closing the last viewer restores the preview', async (t) => {
  const f = await fixture(t)
  f.service.setWorkspaceVisible('s1', 1, true)
  f.service.setWorkspaceVisible('s1', 2, true)
  for (const sessionId of ['s1', 's2']) {
    f.service.conversation(sessionId, 'embedded')
    f.service.enterSite(sessionId, 'https://example.com')
    await f.callbacks().provideBackgroundPage(sessionId)
  }
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(
    f.previewCalls.filter((call) => call.startsWith('show:')),
    ['show:s2']
  )
  f.service.releaseWorkspaceVisibility(1)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(
    f.previewCalls.filter((call) => call.startsWith('show:')),
    ['show:s2']
  )
  f.service.releaseWorkspaceVisibility(2)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(
    f.previewCalls.filter((call) => call.startsWith('show:')),
    ['show:s2', 'show:s1']
  )
  f.service.settleRun('s1')
  assert.equal(f.previewCalls.at(-1), 'close:s1')
})

void test('external browser sessions connect or launch on demand, reuse their own tab and reopen it when closed', async (t) => {
  const f = await fixture(t)
  const signal = new AbortController().signal
  const browser = f.service.conversation('p1', 'external')
  assert.equal(browser.mode, 'external')
  // 没进站点时每帧不提浏览器
  assert.deepEqual(browser.environment(), {})

  const port = browser.port(signal)
  const site = await port.enterSite('https://example.com')
  // 宿主允许 Platform 连接现有浏览器或按需启动独立浏览器。
  assert.deepEqual(
    f.called('launchExternalBrowserPage').map((call) => call.args),
    [['p1', site, { url: site.url, spawnIfNoneRunning: true }, signal]]
  )
  assert.equal(f.called('openPage').length, 0)
  // 站点只给模型用：不通知界面，不算会话的工作区，也不开后台页面
  assert.deepEqual(f.siteChanges, [])
  assert.equal(f.service.getSite('p1'), null)
  assert.deepEqual(port.getContext(), site)
  assert.equal(await f.callbacks().provideBackgroundPage('p1'), null)
  assert.match(browser.environment().browser ?? '', /^外部浏览器 /)

  // 标签页还开着：操作直接做，换站点在原标签页里跳
  f.answers.hasExternalPage = () => true
  await port.inspectPage({ maxTextChars: 100 })
  await port.enterSite('https://docs.example.org')
  assert.equal(f.called('launchExternalBrowserPage').length, 1)
  assert.equal(f.called('openPage').length, 1)

  // 用户把 Chrome 关了：下一次操作先在原来的站点上重开
  f.answers.hasExternalPage = () => false
  await port.inspectPage({ maxTextChars: 100 })
  assert.equal(f.called('launchExternalBrowserPage').length, 2)
  assert.equal(f.called('inspectPage').length, 2)
  // 管脚本不碰页面，不为它重开
  await port.manageUserScripts({ action: 'list' })
  assert.equal(f.called('launchExternalBrowserPage').length, 2)

  await port.leaveSite()
  assert.deepEqual(f.called('closeSession').at(-1)?.args, ['p1'])
  assert.deepEqual(f.siteChanges, [])
})

void test('preview streams can observe external pages without binding a browser workspace', async (t) => {
  const f = await fixture(t)
  const port = f.service.conversation('project', 'external').port(new AbortController().signal)
  assert.equal(f.service.getPreviewSite('project'), null)
  const site = await port.enterSite('https://example.com/project')
  const preview = new BrowserPreviewService({
    createLease: () => ({ assertCurrent: () => undefined }),
    context: (sessionId) => f.service.getPreviewSite(sessionId),
    source: f.service.previewFrames,
  })
  try {
    await preview.start(
      {
        id: 100,
        isDestroyed: () => false,
        onDisconnected: () => () => undefined,
        send: () => undefined,
      },
      { sessionId: 'project' }
    )
    assert.equal(f.called('startPreviewFrameStream').length, 1)
    assert.deepEqual(f.called('startPreviewFrameStream')[0]?.args.slice(0, 2), ['project', site])
    assert.equal(f.service.getSite('project'), null)
    assert.equal(f.service.getPreviewSite('unrelated'), null)
    assert.deepEqual(f.siteChanges, [])
    await port.leaveSite()
    assert.equal(f.service.getPreviewSite('project'), null)
  } finally {
    await preview.close()
  }
  assert.deepEqual(f.called('stopPreviewFrameStream').at(-1)?.args, ['project'])
})

void test('external browser startup failures preserve the host error and leave the session unbound', async (t) => {
  const f = await fixture(t)
  const signal = new AbortController().signal
  const failure = new AppError('UNAVAILABLE', '浏览器启动失败')
  f.answers.launchExternalBrowserPage = () => Promise.reject(failure)
  const port = f.service.conversation('p1', 'external').port(signal)

  await assert.rejects(port.enterSite('https://example.com'), (error) => {
    assert.equal(error, failure)
    return true
  })
  // 没接上就不算进了站点
  assert.equal(port.isActive(), false)
  assert.equal(port.getContext(), null)

  // 别的失败原样抛出
  f.answers.launchExternalBrowserPage = () => Promise.reject(new AppError('TIMEOUT', 'slow'))
  await assert.rejects(port.enterSite('https://example.com'), { code: 'TIMEOUT' })
})
