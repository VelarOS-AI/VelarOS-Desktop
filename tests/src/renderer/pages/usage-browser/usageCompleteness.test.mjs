// 用途：三处实际页面与模型行区分未计价/部分费用/已知零，迟到补账从真实账本更新展示。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/pages/usage-browser/index.html'
const boundaryModules = {
  '@/runtime/account/CloudAccountContext': `
    export function useCloudAccount() { return window.usageProof.account }
  `,
  '@/contexts/GlobalMessageContext': `
    export function useGlobalMessage() { return window.usageProof.message }
  `,
  '@/hooks/account/useAgentFeedback': `
    export function useAgentFeedback() { return { disabled: true, opening: false,
      open: () => window.usageProof.unexpected('agentFeedback.open') } }
  `,
  '@/hooks/app/useDesktopUpdate': `
    export function useDesktopUpdateState() {
      return { phase: 'idle', channel: 'stable', currentVersion: 'test', targetVersion: null };
    }
    export const checkDesktopUpdates = () => window.usageProof.unexpected('checkDesktopUpdates');
    export const downloadDesktopUpdate = () => window.usageProof.unexpected('downloadDesktopUpdate');
  `,
  '@/ipc': `
    export const rendererIpcAvailable = true;
    export const rendererIpc = { app: { account: {
      getPublicModelCostCatalog: () => window.usageProof.requestCatalog(),
    } } };
  `,
}

test(
  'usage consumers distinguish unknown and partial costs from real zero bills',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.usageProof)
      const proof = (method, value) =>
        page.evaluate(({ method, value }) => window.usageProof[method](value), { method, value })
      const tokens = page.locator('[data-consumer="tokens"]')
      const profile = page.locator('[data-consumer="profile"]')
      const launch = page.locator('[data-consumer="launch"]')
      const consumers = [tokens, profile, launch]
      const waitCosts = async (text) => {
        for (const consumer of consumers)
          await consumer.getByText(text, { exact: true }).first().waitFor()
      }
      const noMissingUsage = async () => {
        for (const consumer of consumers) assert.equal(await consumer.getByRole('note').count(), 0)
      }
      const missingUsage = async (text) => {
        for (const consumer of consumers) {
          assert.equal(await consumer.getByRole('note').count(), 1)
          assert.equal(await consumer.getByRole('note').textContent(), text)
        }
      }
      const row = (label) =>
        tokens.locator('li').filter({ has: page.getByText(label, { exact: true }) })

      await proof('mount')
      await page.waitForFunction(() => window.usageProof.snapshot().catalogRequests.length === 1)
      assert.equal(await launch.locator('section').getAttribute('aria-busy'), 'true')
      assert.equal((await launch.getByText('…', { exact: true }).count()) > 0, true)
      await profile.getByText('Loading account information…', { exact: true }).waitFor()
      await tokens.getByText('Loading account information…', { exact: true }).waitFor()
      await noMissingUsage()
      await proof('completeCatalog')
      await proof('hydrate')
      await waitCosts('$0.00')
      assert.equal(await launch.locator('section').getAttribute('aria-busy'), 'false')

      await proof('setScenario', 'unpriced')
      await waitCosts('Cost unknown')
      await row('No Price Model').getByText('Cost unknown', { exact: true }).waitFor()
      await noMissingUsage()
      assert.equal(await profile.getByText('$0.00', { exact: true }).count(), 0)
      assert.equal(await launch.getByText('$0.00', { exact: true }).count(), 0)

      await proof('setScenario', 'missing')
      await waitCosts('Cost unknown')
      await missingUsage('Requests with missing usage: 1. Totals are incomplete.')
      await row('GPT 5.5').getByText('Cost unknown', { exact: true }).waitFor()

      await proof('setScenario', 'partial')
      await waitCosts('Partial cost: $2.00')
      await row('GPT 5.5').getByText('Partial cost: $2.00', { exact: true }).waitFor()
      await missingUsage('Requests with missing usage: 1. Totals are incomplete.')
      for (const consumer of consumers)
        assert.equal((await consumer.textContent()).includes('≥'), false)

      await proof('completeLateUsage')
      await waitCosts('$6.00')
      await row('GPT 5.5').getByText('$6.00', { exact: true }).waitFor()
      await noMissingUsage()
      assert.equal(
        (await proof('snapshot')).records.length,
        2,
        'late usage corrects its request instead of adding a new bill'
      )

      await proof('setScenario', 'known-zero')
      await waitCosts('$0.00')
      await row('GPT 5.5').getByText('$0.00', { exact: true }).waitFor()
      await noMissingUsage()
      await proof('setScenario', 'missing-zero')
      await waitCosts('$0.00')
      await missingUsage('Requests with missing usage: 1. Totals are incomplete.')
      await proof('setScenario', 'empty')
      await waitCosts('$0.00')
      await noMissingUsage()

      await proof('setLocale', 'zh-CN')
      await proof('setScenario', 'partial')
      await waitCosts('部分费用：$2.00')
      await missingUsage('1 次请求缺少用量，统计不完整。')
      await proof('setScenario', 'unpriced')
      await waitCosts('费用未知')
      await row('No Price Model').getByText('费用未知', { exact: true }).waitFor()
      await noMissingUsage()
      const state = await proof('snapshot')
      assert.deepEqual(state.notices, [])
      assert.deepEqual(state.unexpectedCalls, [])
      assert.deepEqual(state.unhandled, [])
      await proof('unmount')
      assert.deepEqual(errors, [])
    })
  }
)
