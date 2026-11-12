// 用途：卸载确认归属于最新可卸载目录项；已提交的移除或外部变化关闭失效选择，读取失败保留选择。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/features/removal-browser/index.html'
const boundaryModules = {
  '@/ipc': `
    export const resolveDroppedFilePath = () => '';
    export const rendererIpc = { settings: {
      listFeatures: () => window.featureRemovalProof.request('list'),
      onFeaturesChanged: listener => window.featureRemovalProof.subscribe(listener),
      removeFeature: id => window.featureRemovalProof.request('remove', id),
    } };
  `,
  '@/contexts/GlobalMessageContext':
    'export const useGlobalMessage = () => window.featureRemovalProof.message;',
}

test(
  'removal selection follows committed catalog state without treating read failures as removal',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.featureRemovalProof)
      const proof = (method) =>
        page.evaluate((method) => window.featureRemovalProof[method](), method)
      const snapshot = () => proof('snapshot')
      const settle = () =>
        page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        )
      const complete = async (index, response) => {
        await page.evaluate(
          ({ index, response }) => window.featureRemovalProof.complete(index, response),
          { index, response }
        )
        await settle()
      }
      const next = async (method, action) => {
        const first = (await snapshot()).requests.length
        await action()
        await page.waitForFunction(
          ({ first, method }) =>
            window.featureRemovalProof
              .snapshot()
              .requests.slice(first)
              .some((request) => request.method === method),
          { first, method }
        )
        return (await snapshot()).requests.findIndex(
          (request, index) => index >= first && request.method === method
        )
      }
      const publish = async (response) => {
        const index = await next('list', () => proof('changed'))
        await complete(index, response)
      }
      const dialog = page.getByRole('dialog', { name: 'Uninstall', exact: true })
      const selectRemoval = async () => {
        await page.getByRole('button', { name: 'Uninstall', exact: true }).click()
        await dialog.waitFor({ state: 'visible' })
      }

      const initial = await next('list', () => proof('mount'))
      await complete(initial, { catalog: 'installed' })
      await selectRemoval()
      const removing = await next('remove', () =>
        dialog.getByRole('button', { name: 'Uninstall', exact: true }).click()
      )
      assert.equal((await snapshot()).requests[removing].input, 'review')
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(
        (await snapshot()).requests[removing].settled,
        false,
        'closing does not cancel an accepted uninstall request'
      )
      await publish({ catalog: 'absent' })
      await complete(removing, { failure: 'Fixture collection failed after committed removal.' })
      await dialog.waitFor({ state: 'hidden' })
      await page.getByText('No Features available', { exact: true }).waitFor()
      assert.equal((await snapshot()).notices.length, 1, 'GC failure remains visible')

      await publish({ catalog: 'installed' })
      await page.getByText('Review · 1.0.0', { exact: true }).waitFor()
      assert.equal(await dialog.count(), 0, 'the same id reappearing does not revive old consent')
      await selectRemoval()
      await publish({ catalog: 'absent' })
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(
        (await snapshot()).requests.filter((request) => request.method === 'remove').length,
        1
      )
      await publish({ catalog: 'installed' })
      assert.equal(await dialog.count(), 0, 'external removal also clears the selection')

      await selectRemoval()
      await publish({ failure: 'Fixture catalog read failed.' })
      assert.equal(
        await dialog.isVisible(),
        true,
        'a failed read retains the known installed target'
      )
      assert.equal((await snapshot()).notices.length, 2)
      await publish({ catalog: 'builtin' })
      await dialog.waitFor({ state: 'hidden' })
      await publish({ catalog: 'installed' })
      assert.equal(
        await dialog.count(),
        0,
        'becoming ineligible for removal clears latent selection'
      )
      await proof('unmount')
      assert.equal((await snapshot()).subscriptions, 0)
      assert.deepEqual((await snapshot()).unhandled, [])
      assert.deepEqual(errors, [])
    })
  }
)
