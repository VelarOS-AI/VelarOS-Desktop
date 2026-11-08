// 用途：真实 React 中验证工作区选择归属和未完成文件监听的释放。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/hooks/workspace/browser/index.html'
const boundaryModules = {
  '@/ipc':
    'export const rendererIpc = { project: { onProjectFilesChanged: (...args) => window.workspaceLifecycle.ipc.project.onProjectFilesChanged(...args), setProjectFileWatch: (...args) => window.workspaceLifecycle.ipc.project.setProjectFileWatch(...args) } }',
  '@/hooks/workspace/useSessionWorkspace':
    'export function useSessionWorkspace(sessionId) { return window.workspaceLifecycle.workspace(sessionId) }',
  '@/i18n/core/I18nContext': 'export function useI18n() { return { t: key => key } }',
}

test(
  'workspace choices retain their member and watcher cleanup does not wait for registration',
  { timeout: 90000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.workspaceLifecycle?.render)
      const render = async (sessionId, space = 'browser', watch = false) => {
        await page.evaluate(
          ({ sessionId, space, watch }) =>
            window.workspaceLifecycle.render(sessionId, space, watch),
          { sessionId, space, watch }
        )
        await page.waitForFunction(
          (id) => window.workspaceLifecycle.current?.sessionId === id,
          sessionId
        )
      }
      const choose = (path) =>
        page.evaluate((path) => {
          void window.workspaceLifecycle.current.selectWorkspaceRootAndLeaveBrowserSite(path)
        }, path)
      const resolveLeave = (index) =>
        page.evaluate((index) => window.workspaceLifecycle.leaves[index].resolve(), index)
      const calls = () => page.evaluate(() => window.workspaceLifecycle.calls)

      await render('A')
      await choose('/old-a')
      await render('B')
      await resolveLeave(0)
      assert.deepEqual(await calls(), [], 'A的延续不能在B调用setActiveRoot')

      // 即使切回同一身份，已经结束的选择作用域也不能复活。
      await render('A')
      await choose('/old-round-trip')
      await render('B')
      await render('A')
      await resolveLeave(1)
      assert.deepEqual(await calls(), [])

      await choose('/first')
      await choose('/latest')
      await resolveLeave(3)
      await page.waitForFunction(() => window.workspaceLifecycle.calls.length === 1)
      await resolveLeave(2)
      assert.deepEqual(await calls(), [{ sessionId: 'A', path: '/latest' }])

      await choose('/after-unmount')
      await page.evaluate(() => window.workspaceLifecycle.unmount())
      await resolveLeave(4)
      assert.deepEqual(await calls(), [{ sessionId: 'A', path: '/latest' }])

      await render('watched', 'project', true)
      await page.waitForFunction(() => window.workspaceLifecycle.watches.length === 1)
      await page.evaluate(() => window.workspaceLifecycle.unmount())
      const requests = await page.evaluate(() =>
        window.workspaceLifecycle.watches.map((item) => item.request)
      )
      assert.equal(requests.length, 2, 'enable还没返回时cleanup就发送disable')
      assert.equal(requests[0].enabled, true)
      assert.deepEqual(requests[1], { ...requests[0], enabled: false })
      await page.evaluate(() =>
        window.workspaceLifecycle.watches.forEach((item) =>
          item.resolve({ ok: true, data: undefined })
        )
      )

      await page.evaluate(() => {
        window.workspaceLifecycle.browserSiteContext = null
      })
      await render('unbound-project', 'project')
      assert.equal(
        await page.evaluate(
          () => window.workspaceLifecycle.current.flyoutWorkspace.isSystemWorkspaceActive
        ),
        false
      )
      assert.notEqual(
        await page.evaluate(
          () => window.workspaceLifecycle.current.flyoutWorkspace.activeRootLabel
        ),
        'workspace.systemRoot'
      )
      await render('unbound-browser', 'browser')
      assert.equal(
        await page.evaluate(
          () => window.workspaceLifecycle.current.flyoutWorkspace.isSystemWorkspaceActive
        ),
        false
      )
      await render('system', 'system')
      assert.equal(
        await page.evaluate(
          () => window.workspaceLifecycle.current.flyoutWorkspace.isSystemWorkspaceActive
        ),
        true
      )
      assert.deepEqual(errors, [])
    })
  }
)
