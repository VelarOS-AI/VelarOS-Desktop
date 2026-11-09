// 用途：两个账户导航按钮接收真实 Context 的失败回执，向用户提示且不遗留拒绝。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/pages/profile-browser/index.html'
const boundaryModules = {
  '@/ipc': `import { accountIpc } from '/tests/src/renderer/runtime/account/browser/accountIpc.js'
    export const rendererIpcAvailable = true
    export const rendererIpc = { app: { account: accountIpc } }`,
  '@/i18n/core/I18nContext': `export function useI18n() { return { t: key => key, locale: 'en-US' } }`,
  '@/contexts/GlobalMessageContext': `const message = { error: value => window.profileProof.toasts.push(value) }
    export function useGlobalMessage() { return message }`,
  '@/hooks/chat/runtime/models/chatStore': `const state = { chat: { sessions: [] }, diskSessionHydrated: true }
    export function useChatStore(selector) { return selector(state) }`,
  '@/runtime/ModelPricingContext': `export function useModelPricing() { return { catalog: null } }`,
  '@/hooks/app/useDesktopUpdate': `export function useDesktopUpdateState() { return { phase: 'idle', channel: 'stable' } }
    export async function checkDesktopUpdates() { throw new Error('Unexpected update check') }
    export async function downloadDesktopUpdate() { throw new Error('Unexpected update download') }`,
  '@/components/FeedbackDialog': `export function FeedbackDialog() { return null }`,
  '@/components/shell/sidebar/CloudSignInDialog': `export function CloudSignInDialog() { return null }`,
}

test(
  'Profile observes both account navigation failures without changing Context rejection',
  { timeout: 60_000 },
  async () => {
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
  }
)
