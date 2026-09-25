import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'

import {
  BrowserService,
  type BrowserRuntimeCallbacks,
} from '@main/application/services/BrowserService'
import { AppError } from '@velaros-ai/core/error'
import type { ElectronBrowserRuntimeApi } from '@velaros-ai/velaros/browser'
import type {
  BrowserNavigationHistoryRestore,
  BrowserTurnContextSnapshot,
  BrowserUserScriptLastRun,
} from '@velaros-ai/velaros/browser/contracts'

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
    get: (_target, method: RuntimeMethod) => {
      return (...args: unknown[]) => {
        calls.push({ method, args })
        return answers[method]?.(...args)
      }
    },
  })
  let callbacks!: BrowserRuntimeCallbacks
  const service = new BrowserService({
    createRuntime: (given) => {
      callbacks = given
      return runtime
    },
    siteWorkspacePath: (url) => join(root, 'sites', new URL(url).hostname),
    userScriptsPath: join(root, 'user-scripts'),
    searchEngine: () => 'bing',
  })
  const siteChanges: Array<{ sessionId: string; history?: BrowserNavigationHistoryRestore }> = []
  service.onSiteChanged((sessionId, history) => siteChanges.push({ sessionId, history }))
  t.after(async () => {
    service.close()
    await rm(root, { recursive: true, force: true })
  })
  const called = (method: RuntimeMethod) => calls.filter((call) => call.method === method)
  return { root, service, callbacks: () => callbacks, calls, called, answers, siteChanges }
}

async function waitFor(check: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 2_000
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('等待超时')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

test('entering a site records it with its site workspace and tells the listeners', async (t) => {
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

test('the page leads: navigation moves the site, closing the page clears it once', async (t) => {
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

test("the model's port opens sites through the page and reads the current site on every call", async (t) => {
  const f = await fixture(t)
  const signal = new AbortController().signal
  const port = f.service.conversation('s1').port(signal)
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

test('every frame tells the model which page the session is on', async (t) => {
  const f = await fixture(t)
  const browser = f.service.conversation('s1')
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

test('artifacts are grouped by the directory Platform writes them to', async (t) => {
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
  for (const file of files) {
    await mkdir(dirname(join(site.workspaceRoot, file)), { recursive: true })
    await writeFile(join(site.workspaceRoot, file), 'x')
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
  assert.equal((await f.service.listArtifacts('s1', 2)).artifacts.length, 2)
  assert.equal((await f.service.readWorkspaceFile('s1', 'downloads/report.csv')).content, 'x')
  await assert.rejects(f.service.readWorkspaceFile('s1', '../outside.txt'))
})

test('scripts the model writes start disabled; the interface keeps its switch and page-ready injects', async (t) => {
  const f = await fixture(t)
  f.service.enterSite('s1', 'https://example.com')
  const draft = { name: '标记', code: 'console.info(1)', match: ['https://example.com/*'] }

  const fromModel = await f.service
    .conversation('s1')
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
