// 验证侧栏重启按钮在安装交接前就反馈，且不会随 IPC 提前结束等待。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

test('restart spins immediately, blocks duplicate clicks and recovers on errors', async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/components/shell/sidebar-update-browser/index.html',
      boundaryModules: {
        '@/runtime/account/CloudAccountContext':
          'export const useCloudAccount = () => ({state:{status:"loading"}})',
        './CloudSignInDialog': 'export const CloudSignInDialog = () => null',
        '@/i18n/core/I18nContext': 'export const useI18n = () => ({locale:"en-US", t:key => key})',
        '@/contexts/GlobalMessageContext':
          'export const useGlobalMessage = () => ({error: notice => window.updateProof.notices.push(notice.title)})',
        '@/ipc': 'export const rendererIpc = { get app() { return window.updateProof.app } }',
      },
    },
    async ({ page, url, errors }) => {
      await page.goto(url)
      const ready = page.getByRole('button', { name: 'sidebar.updateRestartNow', exact: true })
      const busy = page.locator('button[data-phase="restarting"][aria-busy="true"]')
      await ready.click()
      await busy.waitFor()
      assert.ok(await busy.isDisabled())
      assert.notEqual(
        await busy.locator('svg').evaluate((svg) => getComputedStyle(svg).animationName),
        'none'
      )
      await busy.evaluate((button) => button.click())
      assert.equal(await page.evaluate(() => window.updateProof.calls), 1)
      await page.evaluate(() => window.updateProof.fail())
      await ready.click()
      await page.evaluate(() => {
        window.updateProof.publish('restarting')
        window.updateProof.accept()
      })
      assert.ok(await busy.isDisabled())
      await page.evaluate(() => window.updateProof.publish('error'))
      assert.ok(
        await page
          .getByRole('button', { name: 'sidebar.updateRetryLabel', exact: true })
          .isEnabled()
      )
      assert.deepEqual(await page.evaluate(() => window.updateProof.notices), [
        'sidebar.updateRestartFailedTitle',
      ])
      assert.deepEqual(errors, [])
    }
  )
})
