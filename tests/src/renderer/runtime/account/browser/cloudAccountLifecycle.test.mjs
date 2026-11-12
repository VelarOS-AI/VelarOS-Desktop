import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/runtime/account/browser/index.html'
const boundaryModules = {
  '@/ipc': `import { accountIpc } from '/tests/src/renderer/runtime/account/browser/accountIpc.js'
    export const rendererIpcAvailable = true
    export const rendererIpc = { app: { account: accountIpc } }`,
  '@/i18n/core/I18nContext': `export function useI18n() { return { t: key => key } }`,
}

test(
  'account requests keep ownership across real React renders, broadcasts and disposal',
  { timeout: 90_000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      const call = (method, ...args) =>
        page.evaluate(({ method, args }) => window.accountProof[method](...args), { method, args })
      const requests = async (method) =>
        (await call('requests')).filter((entry) => entry.method === method)
      const latest = async (method) => (await requests(method)).at(-1).id
      const state = async () => JSON.parse(await page.locator('#account-state').textContent())
      const waitStatus = async (status) =>
        page.waitForFunction(
          (expected) =>
            JSON.parse(document.querySelector('#account-state').textContent).status === expected,
          status
        )
      const snapshot = (id) => call('makeSnapshot', id)
      const waitOperation = async (label) =>
        page.waitForFunction(
          (name) => window.accountProof.operation(name).status !== 'pending',
          label
        )
      const load = async () => {
        await page.goto(url)
        await page.waitForFunction(() =>
          window.accountProof?.requests().some((entry) => entry.method === 'snapshot')
        )
        await call('succeed', await latest('pricing'), {
          currency: 'USD',
          version: 'public',
          updatedAt: '2026-11-01',
          expiresAt: '2026-12-01',
          entries: [],
        })
      }

      await load()
      await call('fail', await latest('snapshot'), 'STALE_SESSION')
      await waitStatus('signed-out')
      assert.equal(
        (await state()).status,
        'signed-out',
        '初始未确认读取撤销后保留可重试入口，不停在loading'
      )
      await call('start', 'delayed-read', 'refresh')
      const initial = await latest('snapshot')
      await call('start', 'login', 'signIn')
      const login = await latest('sign-in')
      await call('snapshot', await snapshot('main-truth'))
      await waitStatus('ready')
      await call('succeed', login, await snapshot('older-login-receipt'))
      await waitOperation('login')
      assert.equal(
        (await call('operation', 'login')).status,
        'fulfilled',
        '登录自身广播不撤销合法登录回执'
      )
      await call('fail', initial, 'STALE_SESSION')
      await page.waitForTimeout(30)
      assert.equal((await state()).snapshot.account.id, 'main-truth')
      assert.equal(await page.locator('#pricing').textContent(), 'public')

      await call('start', 'older-read', 'refresh')
      const olderRead = await latest('snapshot')
      await call('start', 'newer-read', 'refresh')
      const newerRead = await latest('snapshot')
      await call('succeed', newerRead, await snapshot('newer-read'))
      await waitOperation('newer-read')
      await call('fail', olderRead, 'NETWORK')
      await waitOperation('older-read')
      assert.equal((await state()).snapshot.account.id, 'newer-read')

      for (const [code, status, reason] of [
        ['NETWORK', 'local-only'],
        ['AUTH', 'signed-out'],
        ['DEVICE_REVOKED', 'signed-out', 'device-revoked'],
        ['SESSION_REPLACED', 'signed-out', 'session-replaced'],
      ]) {
        await call('start', code, 'refresh')
        await call('fail', await latest('snapshot'), code)
        await waitOperation(code)
        assert.equal((await state()).status, status)
        assert.equal((await state()).reason, reason)
      }

      await call('start', 'stale-ticket', 'requestSignIn')
      await call('fail', await latest('snapshot'), 'STALE_SESSION')
      await waitOperation('stale-ticket')
      assert.equal((await call('operation', 'stale-ticket')).value, false)
      assert.equal((await state()).reason, 'session-replaced')

      await call('start', 'ticket-a', 'requestSignIn')
      const ticketRead = await latest('snapshot')
      await call('start', 'ticket-b', 'requestSignIn')
      assert.equal(await call('samePromise', 'ticket-a', 'ticket-b'), true)
      assert.equal(await latest('snapshot'), ticketRead)
      await call('fail', ticketRead, 'AUTH')
      await page.getByRole('dialog').waitFor()
      await page.getByRole('button', { name: 'account.googleSignInSubmit', exact: true }).click()
      const pendingGoogle = await latest('google')
      await page.keyboard.press('Escape')
      await waitOperation('ticket-a')
      assert.equal((await call('operation', 'ticket-a')).value, false)
      assert.equal((await call('operation', 'ticket-b')).value, false)
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      await call('fail', pendingGoogle, 'NETWORK')

      await call('start', 'cancelled-ticket', 'requestSignIn')
      const cancelledRead = await latest('snapshot')
      await call('start', 'logout', 'signOut')
      await waitOperation('cancelled-ticket')
      await call('succeed', await latest('sign-out'))
      await waitOperation('logout')
      await call('start', 'current-ticket', 'requestSignIn')
      const currentRead = await latest('snapshot')
      await call('fail', cancelledRead, 'AUTH')
      await page.waitForTimeout(30)
      assert.equal((await call('operation', 'current-ticket')).status, 'pending')
      assert.equal(await page.getByRole('dialog').count(), 0, '旧读取不能打开新票据的对话框')
      await call('snapshot', await snapshot('fresh-event'))
      await waitOperation('current-ticket')
      assert.equal((await call('operation', 'current-ticket')).value, true)
      await call('fail', currentRead, 'AUTH')
      await page.waitForTimeout(30)
      assert.equal((await state()).snapshot.account.id, 'fresh-event')

      await call('start', 'old-logout', 'signOut')
      const oldLogout = await latest('sign-out')
      await call('start', 'new-login', 'signIn')
      const newLogin = await latest('sign-in')
      await call('snapshot', await snapshot('new-login'))
      await call('succeed', newLogin, await snapshot('new-login'))
      await waitOperation('new-login')
      await call('succeed', oldLogout)
      await waitOperation('old-logout')
      assert.equal((await state()).snapshot.account.id, 'new-login', '旧退出回执不能关闭新登录')

      await page.evaluate(() => {
        window.accountProof.invalidate('session-replaced')
        window.accountProof.start('same-turn-ticket', 'requestSignIn')
      })
      assert.equal(
        (await call('operation', 'same-turn-ticket')).status,
        'pending',
        '失效事件后的同轮调用不能读取旧render的ready'
      )
      await call('fail', await latest('snapshot'), 'STALE_SESSION')
      await waitOperation('same-turn-ticket')
      assert.equal((await call('operation', 'same-turn-ticket')).value, false)

      await call('start', 'invalidated-login', 'signIn')
      const invalidatedLogin = await latest('sign-in')
      await call('invalidate', 'device-revoked')
      await waitStatus('signed-out')
      await call('succeed', invalidatedLogin, await snapshot('late-login'))
      await waitOperation('invalidated-login')
      assert.equal((await call('operation', 'invalidated-login')).code, 'CANCELLED')
      assert.equal((await state()).reason, 'device-revoked')

      await call('invalidate', 'session-replaced')
      await waitStatus('signed-out')
      await call('start', 'unmounted-ticket', 'requestSignIn')
      const unmountedRead = await latest('snapshot')
      await call('unmount')
      await waitOperation('unmounted-ticket')
      assert.equal((await call('operation', 'unmounted-ticket')).value, false)
      assert.deepEqual(await call('subscriptions'), { snapshots: 0, invalidations: 0 })
      await call('succeed', unmountedRead, await snapshot('late-unmounted'))
      await page.waitForTimeout(30)
      assert.equal(await page.getByRole('dialog').count(), 0)

      const beforePreview = (await requests('snapshot')).length
      await call('mount', true)
      await waitStatus('ready')
      assert.equal((await state()).isPreview, true)
      assert.equal((await requests('snapshot')).length, beforePreview)
      assert.deepEqual(errors, [])
    })
  }
)

test('the real account heartbeat uses the same stale-read fence', { timeout: 60_000 }, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.clock.install()
    await page.goto(url)
    await page.waitForFunction(() =>
      window.accountProof?.requests().some((entry) => entry.method === 'snapshot')
    )
    await page.evaluate(() => {
      const first = window.accountProof.requests().find((entry) => entry.method === 'snapshot')
      window.accountProof.succeed(first.id, window.accountProof.makeSnapshot('heartbeat-account'))
    })
    await page.waitForFunction(
      () => JSON.parse(document.querySelector('#account-state').textContent).status === 'ready'
    )
    const initialRenders = await page.evaluate(() => window.accountProof.renders())
    await page.clock.fastForward(60_001)
    await page.waitForFunction(
      () =>
        window.accountProof.requests().filter((entry) => entry.method === 'snapshot').length === 2
    )
    await page.evaluate(() => {
      const pending = window.accountProof
        .requests()
        .filter((entry) => entry.method === 'snapshot')
        .at(-1)
      window.accountProof.succeed(pending.id, {
        ...window.accountProof.makeSnapshot('heartbeat-account'),
        updatedAt: '2026-11-11T00:01:00.000Z',
      })
    })
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    )
    assert.equal(
      await page.evaluate(() => window.accountProof.renders()),
      initialRenders,
      '后台心跳回执不能触发账号消费者重绘'
    )
    await page.evaluate(() => {
      window.accountProof.snapshot({
        ...window.accountProof.makeSnapshot('heartbeat-account'),
        updatedAt: '2026-11-11T00:02:00.000Z',
      })
    })
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    )
    assert.equal(
      await page.evaluate(() => window.accountProof.renders()),
      initialRenders,
      '无内容变化的广播不重新发布界面状态'
    )
    await page.evaluate(() => {
      const snapshot = window.accountProof.makeSnapshot('heartbeat-account')
      window.accountProof.snapshot({
        ...snapshot,
        account: { ...snapshot.account, displayName: '新名称' },
        features: { experimentalFeatures: true },
      })
    })
    await page.waitForFunction(
      () =>
        JSON.parse(document.querySelector('#account-state').textContent).snapshot.account
          .displayName === '新名称'
    )
    assert.equal(
      await page
        .locator('#account-state')
        .evaluate(
          (element) => JSON.parse(element.textContent).snapshot.features.experimentalFeatures
        ),
      true
    )
    assert((await page.evaluate(() => window.accountProof.renders())) > initialRenders)
    await page.clock.fastForward(60_001)
    await page.waitForFunction(
      () =>
        window.accountProof.requests().filter((entry) => entry.method === 'snapshot').length === 3
    )
    await page.evaluate(() => {
      const pending = window.accountProof
        .requests()
        .filter((entry) => entry.method === 'snapshot')
        .at(-1)
      window.accountProof.snapshot(window.accountProof.makeSnapshot('broadcast-account'))
      window.accountProof.fail(pending.id, 'STALE_SESSION')
    })
    await page.waitForTimeout(30)
    assert.equal(
      await page
        .locator('#account-state')
        .evaluate((element) => JSON.parse(element.textContent).snapshot.account.id),
      'broadcast-account'
    )
    await page.evaluate(() => window.accountProof.unmount())
    const count = await page.evaluate(() => window.accountProof.requests().length)
    await page.clock.fastForward(120_000)
    assert.equal(await page.evaluate(() => window.accountProof.requests().length), count)
    assert.deepEqual(errors, [])
  })
})
