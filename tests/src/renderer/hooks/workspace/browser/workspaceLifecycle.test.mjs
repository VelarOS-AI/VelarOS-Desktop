// 用途：真实 React 中验证工作区菜单投影和未完成文件监听的释放。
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
  'workspace menus preserve space identity and watcher cleanup does not wait for registration',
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
          () => window.workspaceLifecycle.current.workspace.isSystemWorkspaceActive
        ),
        false
      )
      await render('unbound-browser', 'browser')
      assert.equal(
        await page.evaluate(
          () => window.workspaceLifecycle.current.workspace.isSystemWorkspaceActive
        ),
        false
      )
      await render('system', 'system')
      assert.equal(
        await page.evaluate(
          () => window.workspaceLifecycle.current.workspace.isSystemWorkspaceActive
        ),
        true
      )
      assert.deepEqual(errors, [])
    })
  }
)
