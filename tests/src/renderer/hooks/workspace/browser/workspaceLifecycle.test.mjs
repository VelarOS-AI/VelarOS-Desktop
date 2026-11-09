// 用途：真实 React 中验证未完成注册的文件监听仍立即释放。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/hooks/workspace/browser/index.html'
const boundaryModules = {
  '@/ipc':
    'export const rendererIpc = { project: { onProjectFilesChanged: (...args) => window.workspaceLifecycle.ipc.project.onProjectFilesChanged(...args), setProjectFileWatch: (...args) => window.workspaceLifecycle.ipc.project.setProjectFileWatch(...args) } }',
}

test('watcher cleanup does not wait for registration', { timeout: 90000 }, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.goto(url)
    await page.waitForFunction(() => !!window.workspaceLifecycle?.render)
    await page.evaluate(() => window.workspaceLifecycle.render('watched', true))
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

    assert.deepEqual(errors, [])
  })
})
