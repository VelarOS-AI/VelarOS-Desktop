// 用途：贡献回调与子树异常只降级自身，其他贡献保持交互并按实际身份恢复。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/shell/contributions/browser/index.html'
const boundaryModules = {
  '@/components/shell/RenderErrorBoundary': `export const renderErrorSelfHealPort = {
    onCaughtError: error => window.shellContributionProof.caught(error),
    isRecoverableExternally: () => false,
  }`,
}

test(
  'shell contribution callbacks fail inside their own boundary and reset independently',
  { timeout: 30_000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.shellContributionProof)
      await page.evaluate(() => window.shellContributionProof.mount())
      const healthy = page.getByRole('button', { name: 'Healthy 0', exact: true })
      await healthy.waitFor()
      assert.equal(await page.locator('#outer-failure').count(), 0)
      assert.equal(await page.locator('#dock').innerText(), '')
      assert.equal(await page.locator('#side-panel').innerText(), '')
      let snapshot = await page.evaluate(() => window.shellContributionProof.snapshot())
      assert.deepEqual(snapshot.caught.toSorted(), [
        'child render failed',
        'dock callback failed',
        'side callback failed',
      ])
      await healthy.click()
      await page.getByRole('button', { name: 'Healthy 1', exact: true }).waitFor()
      await page.evaluate(() => window.shellContributionProof.rerender())
      snapshot = await page.evaluate(() => window.shellContributionProof.snapshot())
      assert.equal(
        snapshot.caught.length,
        3,
        'same contribution identity does not retry failed rendering'
      )
      await page.evaluate(() => window.shellContributionProof.replaceBroken())
      await page.getByText('Recovered dock', { exact: true }).waitFor()
      await page.getByText('Recovered side', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Healthy 1', exact: true }).click()
      await page.getByRole('button', { name: 'Healthy 2', exact: true }).waitFor()
      assert.equal(await page.locator('#outer-failure').count(), 0)
      snapshot = await page.evaluate(() => window.shellContributionProof.snapshot())
      assert.equal(snapshot.caught.length, 3)
      assert.deepEqual(snapshot.unhandled, [])
      assert.deepEqual(errors, [])
      await page.evaluate(() => window.shellContributionProof.unmount())
    })
  }
)
