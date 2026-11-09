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

test(
  'usage dates follow local midnight and wakeups while explicit historical ranges stay pinned',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.usageProof)
      const proof = (method, value) =>
        page.evaluate(({ method, value }) => window.usageProof[method](value), { method, value })
      const localTime = (month, day, hour = 12, minute = 0) =>
        page.evaluate(
          ({ month, day, hour, minute }) => new Date(2026, month - 1, day, hour, minute).getTime(),
          { month, day, hour, minute }
        )
      const tokens = page.locator('[data-consumer="tokens"]')
      const profile = page.locator('[data-consumer="profile"]')
      const launch = page.locator('[data-consumer="launch"]')
      const picker = tokens.getByRole('button', { name: 'Choose usage range', exact: true })
      const days = launch.locator('tbody td[data-empty="false"]')
      const waitCost = async (consumer, text) => {
        await consumer.getByText(text, { exact: true }).first().waitFor()
      }
      const waitAllCosts = async (text) => {
        for (const consumer of [tokens, profile, launch]) await waitCost(consumer, text)
      }
      const waitDays = (count) =>
        page.waitForFunction(
          (count) =>
            document.querySelectorAll('[data-consumer="launch"] tbody td[data-empty="false"]')
              .length === count,
          count
        )
      const octoberRecords = [
        {
          requestId: 'october-15',
          timestamp: await localTime(10, 15),
          inputTokens: 2_000_000,
          totalTokens: 2_000_000,
        },
        {
          requestId: 'october-30',
          timestamp: await localTime(10, 30),
          inputTokens: 1_000_000,
          totalTokens: 1_000_000,
        },
      ]
      // Navigation/module loading completes before the real clock is controlled or React mounts.
      await page.clock.install({ time: await localTime(10, 30, 23, 50) })
      await proof('mount')
      await page.waitForFunction(() => window.usageProof.snapshot().catalogRequests.length === 1)
      await proof('completeCatalog')
      await proof('setRecords', octoberRecords)
      await proof('hydrate')
      await waitAllCosts('$6.00')
      await waitDays(30)
      assert.equal((await picker.textContent()).trim(), 'Oct 1 – Oct 30')

      await page.clock.fastForward(10 * 60_000 + 1_000)
      await waitDays(31)
      assert.equal((await picker.textContent()).trim(), 'Oct 1 – Oct 31')
      assert.equal(
        (await proof('snapshot')).records.length,
        2,
        'a new day needs no ledger mutation'
      )

      await page.clock.fastForward(24 * 60 * 60_000)
      await waitAllCosts('$0.00')
      await waitDays(1)
      assert.equal((await picker.textContent()).trim(), 'Nov 1')
      await proof('setRecords', [
        ...octoberRecords,
        {
          requestId: 'november-1',
          timestamp: await localTime(11, 1, 0),
          inputTokens: 4_000_000,
          totalTokens: 4_000_000,
        },
      ])
      await waitAllCosts('$8.00')

      // setSystemTime does not execute queued timers: real wake listeners must catch up.
      await page.clock.setSystemTime(await localTime(11, 2))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await waitDays(2)
      await proof('setDocumentHidden', true)
      await page.clock.setSystemTime(await localTime(11, 3))
      await proof('setDocumentHidden', true)
      assert.equal(await days.count(), 2, 'hidden visibility events do not publish a new day')
      await proof('setDocumentHidden', false)
      await waitDays(3)
      await page.clock.setSystemTime(await localTime(11, 3, 23, 50))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.clock.fastForward(10 * 60_000 + 1_000)
      await waitDays(4)
      await proof('unmount')
      assert.equal(await page.locator('[data-consumer]').count(), 0)

      await page.clock.setSystemTime(await localTime(10, 31))
      await proof('mount')
      await page.waitForFunction(() => window.usageProof.snapshot().catalogRequests.length === 2)
      await proof('completeCatalog', 1)
      await proof('setRecords', octoberRecords)
      await proof('hydrate')
      await waitAllCosts('$6.00')
      await picker.click()
      await page.getByRole('button', { name: /October 1st, 2026/ }).click()
      assert.equal(await picker.getAttribute('aria-expanded'), 'true')
      assert.equal(
        (await picker.textContent()).trim(),
        'Oct 1 – Oct 31',
        'a start date alone does not commit a range'
      )
      await page.getByRole('button', { name: /October 15.*2026/ }).click()
      await waitCost(tokens, '$4.00')
      assert.equal(await picker.getAttribute('aria-expanded'), 'false')
      assert.equal((await picker.textContent()).trim(), 'Oct 1 – Oct 15')
      await tokens.getByRole('button', { name: 'Day', exact: true }).click()
      assert.equal((await picker.textContent()).trim(), 'Oct 15')

      await page.clock.fastForward(13 * 60 * 60_000)
      await waitDays(1)
      await waitCost(profile, '$0.00')
      await waitCost(launch, '$0.00')
      await waitCost(tokens, '$4.00')
      assert.equal((await picker.textContent()).trim(), 'Oct 15')
      await tokens.getByRole('button', { name: 'Month', exact: true }).click()
      await waitCost(tokens, '$6.00')
      assert.equal((await picker.textContent()).trim(), 'Oct 1 – Oct 31')
      await page.clock.setSystemTime(await localTime(12, 2))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await waitDays(2)
      assert.equal((await picker.textContent()).trim(), 'Oct 1 – Oct 31')
      await waitCost(tokens, '$6.00')
      await proof('unmount')
      assert.equal(await page.locator('[data-consumer]').count(), 0)
      const readsAfterUnmount = (await proof('snapshot')).catalogRequests.length
      await page.clock.fastForward(24 * 60 * 60_000)
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await proof('setDocumentHidden', false)
      const state = await proof('snapshot')
      assert.equal(state.catalogRequests.length, readsAfterUnmount)
      assert.equal(await page.locator('[data-consumer]').count(), 0)
      assert.deepEqual(state.notices, [])
      assert.deepEqual(state.unexpectedCalls, [])
      assert.deepEqual(state.unhandled, [])
      assert.deepEqual(errors, [])
    })
  }
)
