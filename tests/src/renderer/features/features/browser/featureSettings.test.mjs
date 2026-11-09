// 用途：安装和取消的迟到失败使用当前语言，语言切换不重读目录，倒序目录回执不覆盖新结果。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/features/browser/index.html'
const boundaryModules = {
  '@/ipc': `export const rendererIpc = { settings: {
    listFeatures: () => window.featureSettingsProof.request('list'),
    onFeaturesChanged: listener => window.featureSettingsProof.subscribe(listener),
    installFeature: input => window.featureSettingsProof.request('install', input),
    cancelFeatureInstall: input => window.featureSettingsProof.request('cancel', input),
  } };`,
  '@/contexts/GlobalMessageContext':
    'export const useGlobalMessage = () => window.featureSettingsProof.message;',
}

test(
  'Feature request errors use the current language without replacing catalog ownership',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.featureSettingsProof)
      const proof = (method, value) =>
        page.evaluate(({ method, value }) => window.featureSettingsProof[method](value), {
          method,
          value,
        })
      const snapshot = () => proof('snapshot')
      const settle = () =>
        page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        )
      const complete = async (index, response) => {
        await page.evaluate(
          ({ index, response }) => window.featureSettingsProof.complete(index, response),
          { index, response }
        )
        await settle()
      }
      const next = async (method, action) => {
        const index = (await snapshot()).requests.length
        await action()
        await page.waitForFunction(
          ({ index, method }) =>
            window.featureSettingsProof
              .snapshot()
              .requests.slice(index)
              .some((request) => request.method === method),
          { index, method }
        )
        await settle()
        const requests = (await snapshot()).requests
        return {
          index: requests.findIndex((request, i) => i >= index && request.method === method),
        }
      }

      const initial = await next('list', () => proof('mount'))
      await complete(initial.index, { features: [] })
      const installing = await next('install', () => proof('install'))
      await proof('setLocale', 'en-US')
      await settle()
      const duringInstall = await snapshot()
      await complete(installing.index, { failure: true })
      let state = await snapshot()
      assert.deepEqual(state.notices, [
        {
          title: 'Feature operation failed',
          description: 'Configuration needed',
        },
      ])
      assert.deepEqual(state.outcomes, [false])
      assert.equal(state.busy, false)
      assert.equal(duringInstall.requests.filter((request) => request.method === 'list').length, 1)
      assert.equal(duringInstall.subscriptions, 1)
      assert.equal(duringInstall.releases, 0)

      const stillInstalling = await next('install', () => proof('install'))
      const requestId = (await snapshot()).installation
      assert.equal(typeof requestId, 'string')
      const cancelling = await next('cancel', () => proof('cancel'))
      assert.equal((await snapshot()).requests[cancelling.index].input, requestId)
      await proof('setLocale', 'zh-CN')
      await settle()
      const duringCancel = await snapshot()
      await complete(cancelling.index, { failure: true })
      state = await snapshot()
      assert.deepEqual(state.notices[1], { title: '能力操作失败', description: '需要配置' })
      assert.equal(
        state.installation,
        requestId,
        'failed cancellation does not finish installation'
      )
      assert.equal(state.busy, true)
      assert.equal(duringCancel.requests.filter((request) => request.method === 'list').length, 1)
      assert.equal(duringCancel.subscriptions, 1)
      assert.equal(duringCancel.releases, 0)

      const refreshed = await next('list', () => complete(stillInstalling.index, {}))
      await complete(refreshed.index, { features: ['installed'] })
      assert.deepEqual((await snapshot()).outcomes, [false, true])
      const older = await next('list', () => proof('changed'))
      const newer = await next('list', () => proof('changed'))
      await complete(newer.index, { features: ['newer'] })
      await complete(older.index, { features: ['older'] })
      state = await snapshot()
      assert.deepEqual(state.features, ['newer'])
      assert.equal(state.subscriptions, 1)
      assert.equal(state.activeSubscriptions, 1)
      await proof('unmount')
      state = await snapshot()
      assert.equal(state.releases, 1)
      assert.equal(state.activeSubscriptions, 0)
      assert.deepEqual(state.unhandled, [])
      assert.deepEqual(errors, [])
    })
  }
)
