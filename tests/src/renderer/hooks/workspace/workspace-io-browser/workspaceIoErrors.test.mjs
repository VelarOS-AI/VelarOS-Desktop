// 用途：真实 React 中验证 workspace 原因、读写事实与实际 UI 失败归属。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/hooks/workspace/workspace-io-browser/index.html'
const boundaryModules = {
  '@/ipc': `
    export const rendererIpcAvailable = true;
    export const rendererHostPlatform = 'linux';
    export const resolveDroppedFilePath = () => '';
    export const rendererIpc = new Proxy({}, { get: (_, namespace) => new Proxy({}, { get: (_, method) => (...args) => window.workspaceIoProof.ipc[namespace][method](...args) }) });
  `,
  '@/contexts/GlobalMessageContext':
    'export function useGlobalMessage() { return window.workspaceIoProof.message }',
  '@/i18n/core/I18nContext':
    'export function useI18n() { return { locale: "en-US", t: key => key } }',
  './chrome/BrowserHeaderControls':
    'export function BrowserHeaderControls(props) { return window.workspaceIoProof.Header(props) }',
  './workspace/BrowserWorkspaceStage':
    'export function BrowserWorkspaceStage({toolbarSlot}) { return toolbarSlot ?? null }',
  '@/components/chat/ChatWindow': 'export function ChatWindow({mainPane}) { return mainPane }',
  '@/features/agentSurface/hooks/useAgentSurfaceRuntimeContext':
    'export function useAgentSurfaceRuntimeContext() { return window.workspaceIoProof.useChatContext() }',
  './useExecutionWorkbenchSession':
    'export function useExecutionWorkbenchSession(props) { return window.workspaceIoProof.sessionVm(props) }',
  '@/features/agentSurface/hooks/useAgentSurfaceWorkspaceBrowser':
    'export function useAgentSurfaceWorkspaceBrowser() { throw new Error("Unexpected heavy browser slice") }',
  '@/features/chat/surfaces/ChatSessionPaneSurface':
    'export function ChatSessionPaneSurface(props) { return window.workspaceIoProof.Pane(props) }',
  '@/features/browser/ChatBrowserStageEntryPoint':
    'export function ChatBrowserStageEntryPoint(props) { return window.workspaceIoProof.PageBrowser(props) }',
  '@/features/chat/surfaces/ChatWorkspaceStageChrome':
    'import {createElement,Fragment} from "react"; export function ChatWorkspaceStageChrome({children,resourceModule}) { return createElement(Fragment,null,children({}),resourceModule?.active && resourceModule.content) }',
  '@/features/chat/surfaces/ChatCommandConsoleEntryPoint':
    'export function ChatCommandConsoleEntryPoint() { return null }',
  '@/features/chat/surfaces/ChatDebugSplitSurface':
    'export function ChatDebugSplitSurface({mainPane}) { return mainPane }',
}

function driver(page) {
  const call = (method, ...args) =>
    page.evaluate(({ method, args }) => window.workspaceIoProof[method](...args), { method, args })
  const snapshot = () => call('snapshot')
  const workspaceUrl = page.getByRole('status', { name: 'Workspace URL' })
  const ready = page.getByRole('status', { name: 'Overview ready' })
  const waitUrl = (url) =>
    page.waitForFunction(
      (url) => document.querySelector('[aria-label="Workspace URL"]').textContent === url,
      url
    )
  const waitReady = () =>
    page.waitForFunction(
      () => document.querySelector('[aria-label="Overview ready"]').textContent === 'ready'
    )
  const mount = async (options = {}) => {
    await call('mount', options)
    if (options.mode === 'page')
      await page.locator(`[data-page-ready="${options.member ?? 'A'}"]`).waitFor()
    else {
      await page.locator(`[data-workspace-member="${options.member ?? 'A'}"]`).waitFor()
      if (!options.holdLoads && !options.failInitialRead) await waitReady()
    }
  }
  const request = async (kind, action) => {
    const count = (await snapshot()).requests.length
    await action()
    await page.waitForFunction(
      (count) => window.workspaceIoProof.snapshot().requests.length > count,
      count
    )
    assert.equal((await snapshot()).requests[count].kind, kind)
    return count
  }
  const run = async (kind, url) => {
    let outcome
    const index = await request(kind, async () => {
      outcome = await call('run', kind, url)
    })
    return { request: index, outcome }
  }
  const settled = (index) =>
    page.waitForFunction(
      (index) => window.workspaceIoProof.snapshot().outcomes[index].settled,
      index
    )
  const change = async (member) => {
    await call('switch', member)
    await page.locator(`[data-workspace-member="${member}"]`).waitFor()
  }
  const clearErrors = async (errors) => {
    const state = await snapshot()
    assert.deepEqual(state.unexpected, [])
    assert.deepEqual(state.unhandled, [])
    assert.deepEqual(errors, [])
  }
  return {
    call,
    snapshot,
    workspaceUrl,
    ready,
    waitUrl,
    waitReady,
    mount,
    request,
    run,
    settled,
    change,
    clearErrors,
  }
}

test(
  'workspace reads show original Main failures and an obsolete hydration result cannot replace a newer Main fact',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.workspaceIoProof)
      const { call, snapshot, ready, waitUrl, waitReady, mount, request, change, clearErrors } =
        driver(page)
      await mount({ context: false, failInitialRead: true })
      await page.waitForFunction(() => window.workspaceIoProof.snapshot().notices.length === 1)
      assert.equal(await ready.textContent(), 'unknown')
      let state = await snapshot()
      assert.equal(state.notices[0].description, state.permissionDescription)
      assert.equal(state.notices[0].actionLabel, 'common.refresh')
      assert.ok(state.logs.some((log) => log.error === 'Initial Main overview denied'))
      await call('retry', 0)
      await waitReady()
      assert.deepEqual((await snapshot()).reads, ['A', 'A'])

      await call('holdLoads', true)
      const oldRead = await request('read', () => call('refresh'))
      await call('broadcast', 'A', 'https://main.example/newer-fact')
      await waitUrl('https://main.example/newer-fact')
      await call('complete', oldRead)
      assert.equal(
        await page.getByRole('status', { name: 'Workspace URL' }).textContent(),
        'https://main.example/newer-fact'
      )

      const oldFailure = await request('read', () => call('refresh'))
      const bRead = await request('read', () => change('B'))
      await call('complete', oldFailure, { reject: 'Late Main read from A' })
      await call('complete', bRead)
      await waitReady()
      state = await snapshot()
      assert.equal(state.notices.length, 1, '旧A读取失败不向B弹错误')
      assert.ok(state.logs.some((log) => log.error === 'Late Main read from A'))

      const unmountedRead = await request('read', () => call('refresh'))
      await call('unmount')
      await call('complete', unmountedRead, { reject: 'Read failed after real unmount' })
      await page.waitForFunction(() =>
        window.workspaceIoProof
          .snapshot()
          .logs.some((log) => log.error === 'Read failed after real unmount')
      )
      assert.equal((await snapshot()).notices.length, 1)
      await clearErrors(errors)
    })
  }
)

test(
  'workspace mutation ownership preserves original errors, real write receipts and current busy state across reordering and ABA',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.workspaceIoProof)
      const { call, snapshot, waitUrl, waitReady, mount, run, settled, change, clearErrors } =
        driver(page)
      await mount({ context: false })
      const denied = await run('enter')
      await call('complete', denied.request, { failure: 'Technical Main permission cause' })
      await settled(denied.outcome)
      let state = await snapshot()
      assert.equal(state.outcomes[denied.outcome].code, 'PERMISSION')
      assert.equal(state.outcomes[denied.outcome].message, 'Technical Main permission cause')
      assert.equal(state.outcomes[denied.outcome].context.evidence, 'original Main context')
      assert.deepEqual(state.notices, [], '底层动作拒绝交给真实UI owner，而非底层重复通知')

      const first = await run('enter', 'https://same.example/first')
      const second = await run('enter', 'https://same.example/second')
      await call('accept', first.request)
      await call('accept', second.request)
      await call('complete', second.request)
      await settled(second.outcome)
      await waitUrl('https://same.example/second')
      await call('complete', first.request)
      await settled(first.outcome)
      assert.equal((await snapshot()).outcomes[first.outcome].name, 'AbortError')
      assert.equal(
        await page.getByRole('status', { name: 'Workspace URL' }).textContent(),
        'https://same.example/second'
      )

      const oldA = await run('enter', 'https://same.example/old-a')
      await change('B')
      await waitReady()
      const currentB = await run('enter', 'https://same.example/current-b')
      await call('complete', oldA.request, { reject: 'A failed while B pending' })
      await settled(oldA.outcome)
      assert.equal(
        await page.locator('[data-workspace-member="B"]').getAttribute('data-workspace-busy'),
        'true'
      )
      await call('accept', currentB.request, true)
      await waitUrl('https://same.example/current-b')
      await call('complete', currentB.request)
      await settled(currentB.outcome)
      assert.equal(
        (await snapshot()).outcomes[currentB.outcome].result,
        'fulfilled',
        '自身广播废旧read，不得把已成功写回执取消'
      )
      assert.equal(
        await page.locator('[data-workspace-member="B"]').getAttribute('data-workspace-busy'),
        'false'
      )

      const oldB = await run('enter', 'https://same.example/aba-old')
      await call('accept', oldB.request)
      await change('A')
      await waitReady()
      await change('B')
      await waitReady()
      const newB = await run('enter', 'https://same.example/aba-new')
      await call('complete', oldB.request)
      await settled(oldB.outcome)
      assert.equal((await snapshot()).outcomes[oldB.outcome].name, 'AbortError')
      assert.equal(
        await page.locator('[data-workspace-member="B"]').getAttribute('data-workspace-busy'),
        'true'
      )
      await call('complete', newB.request)
      await settled(newB.outcome)
      await waitUrl('https://same.example/aba-new')

      await mount({ context: false })
      const committed = await run('enter', 'https://same.example/committed-a')
      await call('attempt', 'B')
      await page.waitForFunction(() => window.workspaceIoProof.snapshot().attempted === 'B')
      assert.equal(await page.locator('[data-workspace-member="A"]').count(), 1)
      await call('complete', committed.request)
      await settled(committed.outcome)
      await waitUrl('https://same.example/committed-a')
      assert.equal((await snapshot()).outcomes[committed.outcome].result, 'fulfilled')
      await call('abandon')
      const unmounted = await run('enter')
      await call('unmount')
      await call('complete', unmounted.request, { reject: 'Mutation failed after unmount' })
      await settled(unmounted.outcome)
      state = await snapshot()
      assert.equal(state.outcomes[unmounted.outcome].name, 'AbortError')
      assert.ok(state.logs.some((log) => log.error === 'Mutation failed after unmount'))
      assert.deepEqual(state.notices, [])
      await clearErrors(errors)
    })
  }
)

test(
  'actual browser cold entry, home and ChatPage void link callers display failure once without crossing member ownership',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.workspaceIoProof)
      const { call, snapshot, waitUrl, waitReady, mount, request, change, clearErrors } =
        driver(page)
      const click = (name) => page.getByRole('button', { name, exact: true }).click()
      await mount({ mode: 'surface', context: false })
      const cold = await request('enter', () => click('Cold enter'))
      await call('complete', cold, { failure: 'Cold Main entry denied' })
      await page.waitForFunction(() => window.workspaceIoProof.snapshot().notices.length === 1)
      assert.equal(
        (await snapshot()).notices[0].description,
        (await snapshot()).permissionDescription
      )
      const saved = await request('enter', () => click('Saved site'))
      await call('complete', saved, { reject: 'Saved site IPC rejected' })
      await page.waitForFunction(() => window.workspaceIoProof.snapshot().notices.length === 2)
      assert.equal((await snapshot()).notices[1].description, 'Saved site IPC rejected')
      const successfulEntry = await request('enter', () => click('Cold enter'))
      await call('complete', successfulEntry)
      await waitUrl('https://same.example/new')

      const navigation = await request('navigate', () => click('Address'))
      await call('complete', navigation, { failure: 'Existing stage navigation denied' })
      await page.waitForFunction(() => window.workspaceIoProof.snapshot().notices.length === 3)
      assert.equal(
        (await snapshot()).notices[2].title,
        'browser.navigationFailed',
        '已有stage owner只报告一次'
      )
      const homeFailure = await request('leave', () => click('Home'))
      await call('complete', homeFailure, { failure: 'Leave denied' })
      await page.waitForFunction(() => window.workspaceIoProof.snapshot().notices.length === 4)
      await waitUrl('https://same.example/new')
      const homeSuccess = await request('leave', () => click('Home'))
      await call('accept', homeSuccess, true)
      await call('complete', homeSuccess)
      await waitUrl('')

      await mount({ mode: 'surface' })
      const oldHome = await request('leave', () => click('Home'))
      await call('accept', oldHome)
      await change('B')
      await waitReady()
      await call('broadcast', 'A', 'https://same.example/reopened')
      await change('A')
      await waitReady()
      await call('complete', oldHome)
      await waitUrl('https://same.example/reopened')
      assert.deepEqual((await snapshot()).notices, [])
      await clearErrors(errors)

      await mount({ mode: 'page' })
      const aLink = await request('enter', () => click('Page web link'))
      await call('switch', 'B')
      await page.locator('[data-page-ready="B"]').waitFor()
      const bLink = await request('enter', () => click('Page web link'))
      await call('complete', aLink, { reject: 'Old A same-URL link failed' })
      await click('Page web link')
      assert.equal(
        (await snapshot()).requests.length,
        bLink + 1,
        'A的迟到finally不能清理B的同URL票据'
      )
      assert.deepEqual((await snapshot()).notices, [])
      await call('complete', bLink, { failure: 'Current B webpage link denied' })
      await page.waitForFunction(() => window.workspaceIoProof.snapshot().notices.length === 1)
      assert.equal(
        (await snapshot()).notices[0].description,
        (await snapshot()).permissionDescription
      )
      const bRetry = await request('enter', () => click('Page web link'))
      await call('complete', bRetry)
      await page.waitForFunction(
        () =>
          document.querySelector('[aria-label="Page browser URL"]').textContent ===
          'https://same.example/new'
      )
      await call('unmount')
      await clearErrors(errors)
    })
  }
)
