// 用途：权限目录只由当前读取发布，旧失败和卸载回执不覆盖或提示，当前失败保留已知目录。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/hooks/settings/permissions-browser/index.html'
const boundaryModules = {
  '@/ipc': `export const rendererIpc = { settings: {
    listFeatures: async () => window.permissionOwnershipProof.listFeatures(),
    requestCapabilityPermission: async id => window.permissionOwnershipProof.grant(id),
    listCapabilityPermissions: () => window.permissionOwnershipProof.request(),
    onFeaturesChanged: listener => window.permissionOwnershipProof.subscribe(listener),
  } };`,
  '@/hooks/app/provider/AppConfigProvider': `export const useAppConfig = () => ({
    advancedRuntime: { isReady: true, isSaving: false, setConfig: async () => ({ok: true}) },
  });`,
  '@/contexts/GlobalMessageContext':
    'export const useGlobalMessage = () => window.permissionOwnershipProof.message;',
}

test('permission reads retain the latest catalog and retire responses when the view closes', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.goto(url)
    await page.waitForFunction(() => !!window.permissionOwnershipProof)
    const proof = (method) =>
      page.evaluate((method) => window.permissionOwnershipProof[method](), method)
    const snapshot = () => proof('snapshot')
    const settle = () =>
      page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      )
    const next = async (action) => {
      const index = (await snapshot()).requests.length
      await action()
      await page.waitForFunction(
        (index) => window.permissionOwnershipProof.snapshot().requests.length > index,
        index
      )
      return index
    }
    const complete = async (index, response) => {
      await page.evaluate(
        ({ index, response }) => window.permissionOwnershipProof.complete(index, response),
        { index, response }
      )
      await settle()
    }

    const older = await next(() => proof('mount'))
    const newer = await next(() => proof('changed'))
    await complete(newer, { status: 'granted' })
    await complete(older, { status: 'denied' })
    assert.deepEqual((await snapshot()).items, [{ id: 'screen-recording', granted: true }])

    const staleFailure = await next(() => proof('changed'))
    const current = await next(() => proof('changed'))
    await complete(current, { status: 'denied' })
    await complete(staleFailure, { failure: 'Obsolete permission read failed.' })
    let state = await snapshot()
    assert.deepEqual(state.items, [{ id: 'screen-recording', granted: false }])
    assert.deepEqual(state.notices, [])

    const failed = await next(() => proof('changed'))
    await complete(failed, { failure: 'Current permission read failed.' })
    state = await snapshot()
    assert.deepEqual(state.items, [{ id: 'screen-recording', granted: false }])
    assert.equal(state.notices.length, 1)

    const late = await next(() => proof('changed'))
    await proof('unmount')
    await complete(late, { failure: 'Permission view already closed.' })
    state = await snapshot()
    assert.equal(state.notices.length, 1)
    assert.equal(state.subscriptions, 0)
    assert.deepEqual(state.unhandled, [])
    assert.deepEqual(errors, [])
  })
})

test('权限卡按稳定能力 ID 显示译名，以系统权限 ID 发起授权', { timeout: 60000 }, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.goto(`${url}?cards`)
    await page.waitForFunction(() => !!window.permissionOwnershipProof)
    await page.evaluate(() => window.permissionOwnershipProof.mount())
    await page.evaluate(() => window.permissionOwnershipProof.complete(0, { status: 'denied' }))
    await page.getByText('Used by Studio, Studio, and external.unknown.').waitFor()
    await page.evaluate(() => window.permissionOwnershipProof.setLocale('zh-CN'))
    await page.getByText(/屏幕采集.*录制审阅.*external\.unknown/).waitFor()
    const state = await page.evaluate(() => window.permissionOwnershipProof.snapshot())
    assert.equal(state.catalogReads, 1)
    assert.equal(state.requests.length, 1)
    await page.getByRole('button', { name: '发起授权' }).first().click()
    assert.deepEqual(await page.evaluate(() => window.permissionOwnershipProof.snapshot().grants), [
      'screen-recording',
    ])
    assert.deepEqual(errors, [])
  })
})
