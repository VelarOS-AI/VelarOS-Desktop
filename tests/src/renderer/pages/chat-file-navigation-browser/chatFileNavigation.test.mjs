// 用途：真实页面导航保留成员/请求归属，动作消费取消与不可用而不绕回系统打开。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/pages/chat-file-navigation-browser/index.html'
const boundaryModules = {
  '@/ipc': `
    export const rendererIpcAvailable = true;
    export const rendererHostPlatform = 'linux';
    export const resolveDroppedFilePath = () => '';
    export const rendererIpc = new Proxy({}, { get: (_, namespace) => new Proxy({}, { get: (_, method) => (...args) => window.fileNavigationProof.ipc[namespace][method](...args) }) });
  `,
  '@/features/agentSurface/hooks/useAgentSurfaceRuntimeContext':
    'export function useAgentSurfaceRuntimeContext() { return window.fileNavigationProof.useChatContext() }',
  './useExecutionWorkbenchSession':
    'export function useExecutionWorkbenchSession(props) { return window.fileNavigationProof.sessionVm(props) }',
  '@/features/agentSurface/hooks/useAgentSurfaceWorkspaceBrowser':
    'export function useAgentSurfaceWorkspaceBrowser() { throw new Error("Unexpected heavy browser slice") }',
  '@/features/chat/surfaces/ChatSessionPaneSurface':
    'export function ChatSessionPaneSurface(props) { return window.fileNavigationProof.Pane(props) }',
  '@/features/chat/surfaces/ChatWorkspaceStageChrome':
    'export function ChatWorkspaceStageChrome(props) { return window.fileNavigationProof.WorkspaceChrome(props) }',
  '@/features/browser/ChatBrowserStageEntryPoint':
    'export function ChatBrowserStageEntryPoint(props) { return window.fileNavigationProof.BrowserStage(props) }',
  '@/features/chat/surfaces/ChatCommandConsoleEntryPoint':
    'export function ChatCommandConsoleEntryPoint() { return null }',
  '@/features/chat/surfaces/ChatDebugSplitSurface':
    'export function ChatDebugSplitSurface({mainPane}) { return mainPane }',
  '@/components/chat/ChatWindow': 'export function ChatWindow({mainPane}) { return mainPane }',
  '@/contexts/GlobalMessageContext':
    'export function useGlobalMessage() { return window.fileNavigationProof.message }',
}

test(
  'pending host and system file actions report structured errors in the current locale',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.fileNavigationProof)
      const { call, snapshot, mount, open } = navigation(page)
      for (const host of ['held-host', 'held-os']) {
        for (const action of ['Body link', 'File action', 'Reveal action']) {
          await mount({ host })
          await call('setLocale', 'zh-CN')
          const request = await open('/work/A/localized.txt', action)
          assert.equal((await snapshot()).requests[request].input.sessionId, 'A')
          await call('setLocale', 'en-US')
          await call('completeLocalized', request)
          await page.waitForFunction(
            () => window.fileNavigationProof.snapshot().notices.length === 1
          )
          const state = await snapshot()
          assert.equal(state.notices[0].title, 'Failed to open file')
          assert.equal(
            state.notices[0].description,
            'The conversation is still starting. Try again shortly.'
          )
          assert.equal(state.os.length, host === 'held-os' ? 1 : 0)
          assert.deepEqual(state.unexpected, [])
          assert.deepEqual(state.unhandled, [])
        }
      }
      await call('unmount')
      assert.deepEqual(errors, [])
    })
  }
)

function navigation(page) {
  const call = (method, ...args) =>
    page.evaluate(({ method, args }) => window.fileNavigationProof[method](...args), {
      method,
      args,
    })
  const snapshot = () => call('snapshot')
  const shown = (member) => page.locator(`[data-current-member="${member}"]`)
  const mount = async (options) => {
    await call('mount', options)
    await page.locator(`[data-stage="${options?.member ?? 'A'}"][data-root-ready="true"]`).waitFor()
  }
  const select = async (member) => {
    await call('select', member)
    await shown(member).waitFor()
    await page.locator(`[data-stage="${member}"][data-root-ready="true"]`).waitFor()
  }
  const open = async (path, action = 'Body link') => {
    const count = (await snapshot()).requests.length
    await page.getByRole('textbox', { name: 'File path' }).fill(path)
    await page.getByRole('button', { name: action, exact: true }).click()
    await page.waitForFunction(
      (count) => window.fileNavigationProof.snapshot().requests.length > count,
      count
    )
    return count
  }
  return { call, snapshot, mount, select, open, shown }
}

test(
  'real ChatPage rejects obsolete file reads and preserves a committed request during abandoned rendering',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.fileNavigationProof)
      const { call, snapshot, mount, select, open, shown } = navigation(page)
      const opened = page.getByRole('status', { name: 'Opened file' })

      await mount({ member: 'BrowserA' })
      const browserRead = await open('/browser/BrowserA/old.txt', 'File action')
      await select('BrowserB')
      await call('complete', browserRead)
      assert.equal(await opened.textContent(), '')
      assert.deepEqual((await snapshot()).os, [])
      assert.deepEqual((await snapshot()).notices, [])

      const browserFailure = await open('/browser/BrowserB/current-failure.txt')
      await call('complete', browserFailure, { failure: 'Current browser file unavailable' })
      await page.waitForFunction(() => window.fileNavigationProof.snapshot().notices.length === 1)
      assert.deepEqual((await snapshot()).os, [], '当前Browser失败也不得交OS回退')

      await mount()
      const projectRead = await open('/work/B/obsolete.txt', 'Reveal action')
      await select('C')
      await call('complete', projectRead)
      assert.equal((await snapshot()).member, 'C')
      assert.equal(await opened.textContent(), '')
      assert.deepEqual((await snapshot()).os, [])
      assert.deepEqual((await snapshot()).notices, [])

      await mount()
      const first = await open('/work/A/first.txt')
      const second = await open('/work/A/second.txt')
      await call('complete', second)
      await page.waitForFunction(
        () =>
          document.querySelector('[aria-label="Opened file"]').textContent === '/work/A/second.txt'
      )
      await call('complete', first)
      assert.equal(await opened.textContent(), '/work/A/second.txt')

      const aba = await open('/work/A/aba.txt')
      await select('B')
      await select('A')
      await call('complete', aba, { reject: 'Old A read failed after A→B→A' })
      assert.equal(await opened.textContent(), '')
      assert.deepEqual((await snapshot()).notices, [])

      const directoryStart = await open('/work/A/folder')
      await call('complete', directoryStart, { failure: 'Not a file' })
      await page.waitForFunction(
        (index) => window.fileNavigationProof.snapshot().requests.length === index + 2,
        directoryStart
      )
      const directory = directoryStart + 1
      assert.equal((await snapshot()).requests[directory].kind, 'directory')
      await select('C')
      await call('complete', directory, { reject: 'Old directory read failed after member change' })
      assert.deepEqual((await snapshot()).os, [], '旧目录预读不得随后打开OS路径')

      await mount()
      const currentDirectory = await open('/work/A/current-folder')
      await call('complete', currentDirectory, { failure: 'Not a file' })
      await page.waitForFunction(
        (index) => window.fileNavigationProof.snapshot().requests.length === index + 2,
        currentDirectory
      )
      await call('complete', currentDirectory + 1)
      await page.waitForFunction(() => window.fileNavigationProof.snapshot().os.length === 1)
      assert.deepEqual((await snapshot()).os, [
        { method: 'openPath', id: 'A', path: '/work/A/current-folder', directoryOnly: true },
      ])
      assert.deepEqual((await snapshot()).notices, [])

      await mount()
      const committed = await open('/work/A/committed.txt')
      await call('attempt', 'B')
      await page.waitForFunction(
        () => window.fileNavigationProof.snapshot().attemptedCandidate === 'B'
      )
      assert.equal(await shown('A').count(), 1)
      await call('complete', committed)
      await page.waitForFunction(
        () =>
          document.querySelector('[aria-label="Opened file"]').textContent ===
          '/work/A/committed.txt'
      )
      await call('abandon')
      assert.equal(await opened.textContent(), '/work/A/committed.txt')

      const unmounted = await open('/work/A/unmounted.txt')
      await call('unmount')
      await call('complete', unmounted)
      assert.equal(await page.locator('[data-current-member]').count(), 0)
      const state = await snapshot()
      assert.deepEqual(state.notices, [])
      assert.deepEqual(state.os, [])
      assert.deepEqual(state.unexpected, [])
      assert.deepEqual(state.unhandled, [])
      assert.deepEqual(errors, [])
    })
  }
)

test(
  'file navigation previews another root without changing execution binding and preserves newer intents',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.fileNavigationProof)
      const { call, snapshot, mount, open, shown } = navigation(page)
      const opened = page.getByRole('status', { name: 'Opened file' })
      const stage = page.locator('[data-stage="A"]')
      await mount()
      const before = await snapshot()
      assert.equal(await stage.getAttribute('data-preview-root'), '/work/A')
      const read = await open('/work/B/target.txt')
      assert.deepEqual((await snapshot()).requests[read].input, {
        sessionId: 'A',
        projectRoot: '/work/B',
        path: '/work/B/target.txt',
        maxChars: 1,
      })
      await call('complete', read)
      await page.waitForFunction(
        () =>
          document.querySelector('[aria-label="Opened file"]').textContent === '/work/B/target.txt'
      )
      const state = await snapshot()
      assert.equal(await shown('A').count(), 1)
      assert.equal(await shown('B').count(), 0)
      assert.equal(await stage.getAttribute('data-preview-root'), '/work/B')
      assert.equal(await stage.getAttribute('data-preview-space'), 'project')
      assert.equal(state.member, 'A')
      assert.deepEqual(state.execution, before.execution)
      assert.equal(state.mainActiveProjectRoot, '/work/A')
      assert.deepEqual(state.writes, before.writes)
      assert.deepEqual(
        state.intents.map((intent) => intent.sessionId),
        ['A']
      )

      const oldIntent = state.intents.length - 1
      const newer = await open('/work/B/newer.txt')
      await call('complete', newer)
      await page.waitForFunction(
        () =>
          document.querySelector('[aria-label="Opened file"]').textContent === '/work/B/newer.txt'
      )
      await call('consume', oldIntent)
      assert.equal(await opened.textContent(), '/work/B/newer.txt', '旧舞台回执不得清理新意图')
      await call('consume', (await snapshot()).intents.length - 1)
      await page.waitForFunction(
        () => document.querySelector('[aria-label="Opened file"]').textContent === ''
      )
      assert.equal(await stage.getAttribute('data-preview-root'), '/work/B')

      const settled = await snapshot()
      assert.equal(settled.member, 'A')
      assert.deepEqual(settled.execution, before.execution)
      assert.equal(settled.mainActiveProjectRoot, '/work/A')
      assert.deepEqual(settled.writes, before.writes)
      await page.getByRole('button', { name: 'Web link', exact: true }).click()
      const browserStage = page.locator('[data-stage="A"][data-resource-view="browser"]')
      await browserStage.waitFor()
      assert.equal(
        await browserStage.getAttribute('data-page-url'),
        'https://preview.example/target'
      )
      const browsing = await snapshot()
      assert.equal(browsing.resourceView, 'browser')
      assert.deepEqual(browsing.execution, before.execution)
      assert.equal(browsing.mainActiveProjectRoot, '/work/A')
      assert.deepEqual(browsing.writes, before.writes)
      await page.getByRole('button', { name: 'Show files', exact: true }).click()
      await page.waitForFunction(
        () =>
          document.querySelector('[data-stage="A"]')?.getAttribute('data-preview-root') ===
          '/work/B'
      )
      const files = await snapshot()
      assert.equal(files.resourceView, 'files')
      assert.deepEqual(files.execution, before.execution)
      assert.equal(files.mainActiveProjectRoot, '/work/A')
      assert.deepEqual(files.writes, before.writes)
      assert.deepEqual((await snapshot()).os, [])
      assert.deepEqual((await snapshot()).notices, [])
      assert.deepEqual((await snapshot()).unexpected, [])
      assert.deepEqual((await snapshot()).unhandled, [])
      assert.deepEqual(errors, [])
    })
  }
)

test(
  'file ownership routes project and site artifacts independently of the visible resource view',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.fileNavigationProof)
      const { call, snapshot, mount, open } = navigation(page)
      await mount()
      const before = await snapshot()
      const opened = page.getByRole('status', { name: 'Opened file' })

      await page.getByRole('button', { name: 'Web link', exact: true }).click()
      await page.locator('[data-stage="A"][data-resource-view="browser"]').waitFor()
      const project = await open('/work/A/from-browser.txt')
      assert.equal((await snapshot()).requests[project].kind, 'project')
      await call('complete', project)
      await page.waitForFunction(
        () => window.fileNavigationProof.snapshot().resourceView === 'files'
      )
      assert.equal(await opened.textContent(), '/work/A/from-browser.txt')

      const artifact = await open('/browser/A/result.txt')
      assert.equal((await snapshot()).requests[artifact].kind, 'browser')
      await call('complete', artifact)
      await page.waitForFunction(
        () => window.fileNavigationProof.snapshot().resourceView === 'browser'
      )
      assert.equal(await opened.textContent(), '/browser/A/result.txt')

      const otherRoot = await open('/work/B/from-site.txt')
      assert.equal((await snapshot()).requests[otherRoot].kind, 'project')
      await call('complete', otherRoot)
      await page.locator('[data-stage="A"][data-preview-root="/work/B"]').waitFor()
      assert.equal(await opened.textContent(), '/work/B/from-site.txt')

      const rejected = await open('/browser/A/unavailable.txt')
      await call('complete', rejected, { failure: 'Site artifact unavailable' })
      await page.waitForFunction(() => window.fileNavigationProof.snapshot().notices.length > 0)
      const after = await snapshot()
      assert.equal(
        after.requests.length,
        rejected + 1,
        'A denied site read must not try another port'
      )
      assert.equal(after.resourceView, 'files')
      assert.deepEqual(after.execution, before.execution)
      assert.equal(after.mainActiveProjectRoot, '/work/A')
      assert.deepEqual(after.writes, before.writes)
      assert.deepEqual(after.os, [])
      assert.deepEqual(after.unexpected, [])
      assert.deepEqual(after.unhandled, [])
      assert.deepEqual(errors, [])
    })
  }
)

test(
  'all actual message file callers distinguish cancellation, unavailable, void handling and a missing host',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.fileNavigationProof)
      const { call, snapshot, mount } = navigation(page)
      for (const host of ['false', 'reject', 'cancel', 'void', 'absent']) {
        await mount({ host })
        for (const [index, action] of ['Body link', 'File action', 'Reveal action'].entries()) {
          await page.getByRole('button', { name: action, exact: true }).click()
          if (host === 'false' || host === 'reject')
            await page.waitForFunction(
              (count) => window.fileNavigationProof.snapshot().notices.length === count,
              index + 1
            )
        }
        const state = await snapshot()
        assert.equal(state.notices.length, host === 'false' || host === 'reject' ? 3 : 0, host)
        assert.deepEqual(
          state.os.map((io) => io.method),
          host === 'absent' ? ['openPath', 'openPath', 'revealPath'] : [],
          host
        )
        assert.deepEqual(state.unexpected, [], host)
        assert.deepEqual(state.unhandled, [], host)
      }
      await call('unmount')
      assert.deepEqual(errors, [])
    })
  }
)
