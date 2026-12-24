// 用途：验证个人页的账户导航失败反馈和手动更新检查结果。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/pages/profile-browser/index.html'
const boundaryModules = {
  '@/ipc': `import { createFeatureCatalog } from '/tests/src/renderer/fixtures/featureCatalog.js'
import { accountIpc } from '/tests/src/renderer/runtime/account/browser/accountIpc.js'
    const initial = { revision: 0, phase: 'idle', channel: 'stable', currentVersion: '1.0.0' }
    const reply = state => ({ ok: true, data: { ...initial, ...state } })
    export const rendererIpcAvailable = true
    export const rendererIpc = {settings: createFeatureCatalog(['@velaros-ai/skill-problem-feedback']), app: {
      account: accountIpc,
      getUpdateState: async () => reply(),
      onUpdateStateChanged: listener => {
        const publish = event => listener(reply(event.detail).data)
        window.addEventListener('update-state', publish)
        return () => window.removeEventListener('update-state', publish)
      },
      checkForUpdates: () => new Promise(resolve => {
        window.addEventListener('check-result', event => resolve(reply(event.detail)), { once: true })
      }),
    } }`,
  '@/i18n/core/I18nContext': `export function useI18n() { return { t: key => key, locale: 'en-US' } }`,
  '@/contexts/GlobalMessageContext': `const message = { error: value => window.profileProof.toasts.push(value) }
    export function useGlobalMessage() { return message }`,
  '@/hooks/chat/runtime/hooks/useChat': `export function useChatAppShell() { return { actions: {} } }`,
  '@/hooks/chat/runtime/models/chatStore': `const state = { chat: { sessions: [] }, diskSessionHydrated: true }
    export function useChatStore(selector) { return selector(state) }`,
  '@/runtime/ModelPricingContext': `export function useModelPricing() { return { catalog: null } }`,
  '@/components/FeedbackDialog': `export function FeedbackDialog() { return null }`,
  '@/components/shell/sidebar/CloudSignInDialog': `export function CloudSignInDialog() { return null }`,
}

test('Profile observes both account navigation failures without changing Context rejection', {
  timeout: 60_000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.goto(url)
    await page.waitForFunction(() =>
      window.profileProof?.requests().some((request) => request.method === 'snapshot')
    )
    await page.evaluate(() => {
      const request = window.profileProof.requests().find((entry) => entry.method === 'snapshot')
      window.profileProof.succeed(request.id, window.profileProof.snapshotValue)
    })
    await page.waitForFunction(() =>
      window.profileProof.requests().some((request) => request.method === 'rewards')
    )
    await page.evaluate(() => {
      const request = window.profileProof.requests().find((entry) => entry.method === 'rewards')
      window.profileProof.succeed(request.id, window.profileProof.rewardsValue)
    })
    for (const [target, label, code] of [
      ['manageDevices', 'account.profileManageDevices', 'NETWORK'],
      ['credits', 'account.profileViewCreditsOnWebsite', 'AUTH'],
    ]) {
      await page.getByRole('button', { name: label, exact: true }).click()
      await page.waitForFunction(
        (expected) =>
          window.profileProof
            .requests()
            .some((request) => request.method === 'account-page' && request.input === expected),
        target
      )
      await page.evaluate(
        ({ target, code }) => {
          const request = window.profileProof
            .requests()
            .find((entry) => entry.method === 'account-page' && entry.input === target)
          window.profileProof.fail(request.id, code)
        },
        { target, code }
      )
      await page.waitForFunction(
        (expected) => window.profileProof.toasts.some((toast) => toast.description === expected),
        code
      )
    }
    const proof = await page.evaluate(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
      return { toasts: window.profileProof.toasts, unhandled: window.profileProof.unhandled }
    })
    assert.deepEqual(proof.toasts, [
      { title: 'browser.navigationFailed', description: 'NETWORK' },
      { title: 'browser.navigationFailed', description: 'AUTH' },
    ])
    assert.deepEqual(proof.unhandled, [])
    assert.deepEqual(errors, [])
  })
})

test('Profile replaces Check for updates with status text in both account states', {
  timeout: 60_000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    for (const signedIn of [false, true]) {
      await page.goto(url)
      await page.waitForFunction(() =>
        window.profileProof?.requests().some((request) => request.method === 'snapshot')
      )
      await page.evaluate((ready) => {
        const request = window.profileProof.requests().find((entry) => entry.method === 'snapshot')
        if (ready) window.profileProof.succeed(request.id, window.profileProof.snapshotValue)
        else window.profileProof.fail(request.id, 'AUTH')
      }, signedIn)
      await page
        .getByRole('button', {
          name: signedIn ? 'account.profileManageDevices' : 'account.menuSignIn',
        })
        .waitFor()
      // 未登录也渲染完整个人页：本月用量与反馈入口不依赖账号。
      await page.getByRole('heading', { name: 'account.profileThisMonth' }).waitFor()
      await page.getByRole('button', { name: 'account.menuFeedback' }).waitFor()
      if (!signedIn) {
        await page.getByRole('heading', { name: 'account.signedOutLabel' }).waitFor()
        assert.equal(
          await page.getByRole('button', { name: 'account.profileManageDevices' }).count(),
          0
        )
      }

      const check = page.getByRole('button', { name: 'account.profileCheckForUpdates' })
      const checking = page.getByRole('button', { name: 'account.profileUpdateCheckingAction' })
      const current = page.getByRole('status').filter({ hasText: 'account.profileUpdateCurrent' })
      assert.equal(await current.count(), 0)
      await check.click()
      assert.equal(await checking.isDisabled(), true)
      await page.evaluate(() => {
        const detail = { revision: 2, phase: 'idle' }
        window.dispatchEvent(new CustomEvent('update-state', { detail }))
        window.dispatchEvent(new CustomEvent('check-result', { detail }))
      })
      await current.waitFor()
      assert.equal(await check.count(), 0)
    }
    assert.deepEqual(errors, [])
  })
})
