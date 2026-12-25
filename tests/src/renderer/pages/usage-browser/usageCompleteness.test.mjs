// 用途：用量页、个人页与模型行直接展示可计算金额，区分未计价与已知零，迟到补账从真实账本更新展示。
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
  '@/hooks/chat/runtime/hooks/useChat': `export function useChatAppShell() { return { actions: {} } }`,
  '@/hooks/app/useDesktopUpdate': `
    export function useDesktopUpdateState() {
      return { phase: 'idle', channel: 'stable', currentVersion: 'test', targetVersion: null };
    }
    export const checkDesktopUpdates = () => window.usageProof.unexpected('checkDesktopUpdates');
    export const downloadDesktopUpdate = () => window.usageProof.unexpected('downloadDesktopUpdate');
  `,
  '@/ipc': `
    export const rendererIpcAvailable = true;
    export const rendererHostPlatform = 'linux';
    export const resolveDroppedFilePath = () => '';
    export const rendererIpc = {
      app: { account: { getPublicModelCostCatalog: () => window.usageProof.requestCatalog() } },
      settings: {
        onFeaturesChanged: () => () => {},
        listFeatures: async () => ({ ok: true, data: { profile: 'lite', features: [] } }),
      },
    };
  `,
}

test('usage shows calculated amounts without extra notices and distinguishes unpriced from zero', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.goto(url)
    await page.waitForFunction(() => !!window.usageProof)
    const proof = (method, value) =>
      page.evaluate(({ method, value }) => window.usageProof[method](value), { method, value })
    const tokens = page.locator('[data-consumer="tokens"]')
    const profile = page.locator('[data-consumer="profile"]')
    const consumers = [tokens, profile]
    const waitCosts = async (text) => {
      await tokens.locator('article').last().getByText(text, { exact: true }).waitFor()
      await profile
        .getByText(text, { exact: true })
        .and(profile.locator('strong'))
        .first()
        .waitFor()
    }
    const noMissingUsage = async () => {
      for (const consumer of consumers) {
        assert.equal(await consumer.getByRole('note').count(), 0)
        assert.doesNotMatch(
          await consumer.innerText(),
          /Known costs only|Partial cost|missing usage|仅计已知费用|部分费用|统计不完整/u
        )
      }
    }
    const row = (label) =>
      tokens.locator('li').filter({ has: page.getByText(label, { exact: true }) })

    await proof('mount')
    await page.waitForFunction(() => window.usageProof.snapshot().catalogRequests.length === 1)
    await profile.getByText('Loading account information…', { exact: true }).waitFor()
    await tokens.getByText('Loading account information…', { exact: true }).waitFor()
    await noMissingUsage()
    await proof('completeCatalog')
    await proof('hydrate')
    await waitCosts('$0.00')

    await proof('setScenario', 'unpriced')
    await waitCosts('—')
    await row('No Price Model').getByText('—', { exact: true }).waitFor()
    await noMissingUsage()
    assert.equal(await profile.getByText('$0.00', { exact: true }).count(), 0)

    await proof('setScenario', 'missing')
    await waitCosts('—')
    await noMissingUsage()
    await row('GPT 5.5').getByText('—', { exact: true }).waitFor()

    await proof('setScenario', 'partial')
    await waitCosts('$2.00')
    await row('GPT 5.5').getByText('$2.00', { exact: true }).waitFor()
    await noMissingUsage()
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
    await noMissingUsage()
    await proof('setScenario', 'empty')
    await waitCosts('$0.00')
    await noMissingUsage()

    await proof('setLocale', 'zh-CN')
    await proof('setScenario', 'partial')
    await waitCosts('$2.00')
    await noMissingUsage()
    await proof('setScenario', 'unpriced')
    await waitCosts('—')
    await row('No Price Model').getByText('—', { exact: true }).waitFor()
    await noMissingUsage()
    const state = await proof('snapshot')
    assert.deepEqual(state.notices, [])
    assert.deepEqual(state.unexpectedCalls, [])
    assert.deepEqual(state.unhandled, [])
    await proof('unmount')
    assert.deepEqual(errors, [])
  })
})

test('usage dates follow local midnight and wakeups while explicit historical ranges stay pinned', {
  timeout: 60000,
}, async () => {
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
    const picker = tokens.getByRole('button', { name: 'Choose usage range', exact: true })
    const waitCost = async (consumer, text) => {
      await consumer.getByText(text, { exact: true }).first().waitFor()
    }
    const waitAllCosts = async (text) => {
      for (const consumer of [tokens, profile]) await waitCost(consumer, text)
    }
    const waitRange = (text) =>
      page.waitForFunction(
        (text) =>
          document
            .querySelector('[data-consumer="tokens"] button[aria-label="Choose usage range"]')
            ?.textContent?.trim() === text,
        text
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
    await waitRange('Oct 1 – Oct 30')
    const switcher = tokens.getByRole('group', { name: 'Usage time range' })
    await switcher.evaluate((node) => {
      node.dataset.switcherIdentity = 'usage-period'
    })
    const bounds = await switcher.boundingBox()
    for (const name of ['Day', 'Week', 'Month']) {
      const tab = switcher.getByRole('button', { name, exact: true })
      await tab.click()
      assert.equal(await tab.getAttribute('aria-pressed'), 'true')
      assert.equal(await switcher.locator('[aria-pressed="true"]').count(), 1)
      assert.equal(await switcher.getAttribute('data-slot'), 'segmented-control')
      assert.equal(await switcher.getAttribute('data-switcher-identity'), 'usage-period')
      assert.deepEqual(await switcher.boundingBox(), bounds)
    }

    await page.clock.fastForward(10 * 60_000 + 1_000)
    await waitRange('Oct 1 – Oct 31')
    assert.equal((await proof('snapshot')).records.length, 2, 'a new day needs no ledger mutation')

    await page.clock.fastForward(24 * 60 * 60_000)
    await waitAllCosts('$0.00')
    await waitRange('Nov 1')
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
    await waitRange('Nov 1 – Nov 2')
    await proof('setDocumentHidden', true)
    await page.clock.setSystemTime(await localTime(11, 3))
    await proof('setDocumentHidden', true)
    assert.equal(
      (await picker.textContent()).trim(),
      'Nov 1 – Nov 2',
      'hidden visibility events do not publish a new day'
    )
    await proof('setDocumentHidden', false)
    await waitRange('Nov 1 – Nov 3')
    await page.clock.setSystemTime(await localTime(11, 3, 23, 50))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.clock.fastForward(10 * 60_000 + 1_000)
    await waitRange('Nov 1 – Nov 4')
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
    await waitRange('Oct 15')

    await page.clock.fastForward(13 * 60 * 60_000)
    await waitCost(profile, '$0.00')
    await waitCost(tokens, '$4.00')
    assert.equal((await picker.textContent()).trim(), 'Oct 15')
    await tokens.getByRole('button', { name: 'Month', exact: true }).click()
    await waitCost(tokens, '$6.00')
    assert.equal((await picker.textContent()).trim(), 'Oct 1 – Oct 31')
    await page.clock.setSystemTime(await localTime(12, 2))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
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
})
