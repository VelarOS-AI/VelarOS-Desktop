// 用途：真实页面导航保留成员与请求归属，文件打开和系统定位分别报告结果。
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
  './hooks/useExecutionWorkbenchSession':
    'export function useExecutionWorkbenchSession(props) { return window.fileNavigationProof.sessionVm(props) }',
  '@/features/chat/surfaces/ChatSessionPaneSurface':
    'export function ChatSessionPaneSurface(props) { return window.fileNavigationProof.Pane(props) }',
  '@/features/chat/surfaces/ChatWorkspaceStageChrome':
    'export function ChatWorkspaceStageChrome(props) { return window.fileNavigationProof.WorkspaceChrome(props) }',
  '@/features/chat/surfaces/ChatCommandConsoleEntryPoint':
    'export function ChatCommandConsoleEntryPoint() { return null }',
  '@/features/chat/surfaces/ChatDebugSplitSurface':
    'export function ChatDebugSplitSurface({mainPane}) { return mainPane }',
  '@/components/chat/ChatWindow': 'export function ChatWindow({mainPane}) { return mainPane }',
  '@/contexts/GlobalMessageContext':
    'export function useGlobalMessage() { return window.fileNavigationProof.message }',
}

test('pending host and system file actions report structured errors in the current locale', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.goto(url)
    await page.waitForFunction(() => !!window.fileNavigationProof)
    const { call, snapshot, mount, open } = navigation(page)
    for (const host of ['held-host', 'held-os']) {
      const actions =
        host === 'held-host'
          ? ['Body link', 'File action']
          : ['Body link', 'File action', 'Reveal action']
      for (const action of actions) {
        await mount({ host })
        await call('setLocale', 'zh-CN')
        const request = await open('/work/A/localized.txt', action)
        assert.equal((await snapshot()).requests[request].input.sessionId, 'A')
        await call('setLocale', 'en-US')
        await call('completeLocalized', request)
        await page.waitForFunction(() => window.fileNavigationProof.snapshot().notices.length === 1)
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
})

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

test('message file open handles host results and reveal always uses the system', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.goto(url)
    await page.waitForFunction(() => !!window.fileNavigationProof)
    const { call, snapshot, mount } = navigation(page)
    await mount()
    await page.evaluate(() => {
      window.open = (...args) => {
        window.openedWebLink = args
        return null
      }
    })
    await page.getByRole('button', { name: 'Web link' }).click()
    assert.deepEqual(await page.evaluate(() => window.openedWebLink), [
      'https://preview.example/target',
      '_blank',
      'noopener,noreferrer',
    ])
    assert.deepEqual((await snapshot()).unexpected, [])
    for (const host of ['false', 'reject', 'cancel', 'void', 'absent']) {
      await mount({ host })
      for (const [index, action] of ['Body link', 'File action'].entries()) {
        await page.getByRole('button', { name: action, exact: true }).click()
        if (host === 'false' || host === 'reject')
          await page.waitForFunction(
            (count) => window.fileNavigationProof.snapshot().notices.length === count,
            index + 1
          )
      }
      await page.getByRole('button', { name: 'Reveal action', exact: true }).click()
      const state = await snapshot()
      assert.equal(state.notices.length, host === 'false' || host === 'reject' ? 2 : 0, host)
      assert.deepEqual(
        state.os.map((io) => io.method),
        host === 'absent' ? ['openPath', 'openPath', 'revealPath'] : ['revealPath'],
        host
      )
      assert.deepEqual(state.unexpected, [], host)
      assert.deepEqual(state.unhandled, [], host)
    }
    await call('unmount')
    assert.deepEqual(errors, [])
  })
})
