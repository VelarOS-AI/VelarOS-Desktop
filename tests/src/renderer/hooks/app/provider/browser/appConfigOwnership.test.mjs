// 用途：真实 React 下，配置只认 Main 回执，排队更新、草稿和失败恢复具有各自明确所有权。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/hooks/app/provider/browser/index.html'
const boundaryModules = {
  '@/ipc': `
    import { installedFeature } from '/tests/src/renderer/fixtures/desktopFeature.ts'
    const ports = () => window.configProofPorts;
    export const rendererIpcAvailable = !new URL(location.href).searchParams.has('unavailable');
    export const rendererHostPlatform = 'linux';
    export const resolveDroppedFilePath = () => '';
    export const rendererIpc = { settings: {
      getSystemConfig: () => ports().request('system', 'get'),
      setSystemConfig: value => ports().request('system', 'set', value),
      getBrowserConfig: () => ports().request('browser', 'get'),
      setBrowserConfig: value => ports().request('browser', 'set', value),
      getChatConfig: () => ports().request('chat', 'get'),
      setChatConfig: value => ports().request('chat', 'set', value),
      onConfigChangedExternally: listener => ports().subscribe(listener),
      validateProviderRuntime: async request => ports().validate(request),
      listProviderModels: request => ports().request('provider-models', 'get', request),
      getWebSearchSettings: () => ports().request('search', 'get'),
      updateWebSearchSettings: update => ports().request('search', 'set', update),
      listFeatures: async () => ({ ok: true, data: [installedFeature('memory')] }),
      listCapabilityPermissions: async () => ({ ok: true, data: [] }),
      onFeaturesChanged: () => () => {},
      listMemoryEntries: async request => ports().memory.listEntries(request),
      removeMemoryEntry: async request => ports().memory.remove(request),
    }, people: {
      listPeople: async () => ports().people.catalog(),
      onPeopleChanged: () => () => {},
    }, app: { account: {
      onCloudAccountSnapshotChanged: () => () => {},
      onCloudAccountSessionInvalidated: () => () => {},
    } } };
  `,
  '@/contexts/GlobalMessageContext':
    'export function useGlobalMessage() { return window.configProofPorts.message }',
  '@/i18n/core/I18nContext': `import { useRendererPreferences } from '@/hooks/app/provider/AppConfigProvider'; export function useI18n() { const preferences = useRendererPreferences(); return { locale: preferences.locale, setLocale: preferences.setLocale, t: window.configProofPorts.translate } }`,
  '@/runtime/account/CloudAccountContext':
    'export function useCloudAccount() { return window.configProofPorts.account }; export function useCloudManagedModelConfigs() { return window.configProofPorts.managedModels }',
  '@/hooks/chat/config/useChatConfig':
    'export function useChatConfig() { return window.configProofPorts.chatConfig }',
}

async function open(page, url, options = {}) {
  await page.goto(url)
  await page.waitForFunction(() => !!window.configProof)
  await page.evaluate((options) => window.configProof.mount(options), options)
}
async function snapshot(page) {
  return page.evaluate(() => window.configProof.snapshot())
}
async function state(page) {
  return page.evaluate(() => window.configProof.state())
}
async function call(page, domain, method, number = 0) {
  await page.waitForFunction(
    ({ domain, method, number }) =>
      window.configProof.snapshot().calls.filter((c) => c.domain === domain && c.method === method)
        .length > number,
    { domain, method, number }
  )
  return page.evaluate(
    ({ domain, method, number }) =>
      window.configProof.snapshot().calls.filter((c) => c.domain === domain && c.method === method)[
        number
      ],
    { domain, method, number }
  )
}
async function respond(page, ipcCall, outcome = {}) {
  await page.evaluate(({ id, outcome }) => window.configProof.respond(id, outcome), {
    id: ipcCall.id,
    outcome,
  })
}
async function completed(page, label) {
  await page.waitForFunction(
    (label) => window.configProof.snapshot().operations[label]?.status === 'fulfilled',
    label
  )
  return (await snapshot(page)).operations[label]
}
async function hydrate(page) {
  await respond(page, await call(page, 'system', 'get'))
  await respond(page, await call(page, 'browser', 'get'))
  await page.waitForFunction(
    () => window.configProof.state().system.ready && window.configProof.state().browser.ready
  )
}

test('custom search uses the model key layout and reflects verification and switch receipts', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, url, { showWebSearch: true })
    await hydrate(page)
    const browser = { provider: 'browser', tavilyConfigured: false, custom: null }
    await respond(page, await call(page, 'search', 'get'), { value: browser })

    const model = page.locator('#model-settings')
    const selector = model.locator('#web-search-provider')
    await selector.click()
    await page.getByRole('option', { name: 'settings.webSearchCustom' }).click()
    await model.getByRole('textbox', { name: 'settings.webSearchName' }).fill('FreeLLMAPI')
    const endpoint = 'https://example.com/freellm/v1/search'
    await model.getByRole('textbox', { name: 'settings.webSearchEndpoint' }).fill(endpoint)

    const row = model
      .locator('[data-slot=settings-card]')
      .filter({ has: page.locator('#web-search-provider') })
      .locator('[data-slot=settings-row]')
      .filter({ has: page.locator('input[type=password]') })
    const key = row.locator('input[type=password]')
    const verify = row.getByRole('button', { name: 'settings.webSearchSave' })
    assert.equal(await row.getAttribute('data-control'), 'md')
    assert.equal(await page.locator('#browser-settings input[type=password]').count(), 0)
    assert.equal(await verify.isDisabled(), true)

    await key.fill(' rejected-key ')
    await verify.click()
    const failed = await call(page, 'search', 'set')
    assert.deepEqual(failed.value, {
      action: 'save',
      provider: 'custom',
      name: 'FreeLLMAPI',
      endpoint,
      apiKey: 'rejected-key',
    })
    assert.equal(
      await row
        .getByRole('button', { name: 'settings.providerValidationCheckingAction' })
        .isDisabled(),
      true
    )
    await respond(page, failed, { failure: 'Gateway rejected the key' })
    await model.getByRole('alert').waitFor()
    assert.equal(await key.inputValue(), ' rejected-key ')

    await key.fill('accepted-key')
    await verify.click()
    const custom = { name: 'FreeLLMAPI', endpoint }
    await respond(page, await call(page, 'search', 'set', 1), {
      value: { ...browser, provider: 'custom', custom },
    })
    const remove = row.getByRole('button', { name: 'settings.webSearchRemove' })
    await remove.waitFor()
    assert.equal(await key.inputValue(), '')
    assert.equal(await key.getAttribute('placeholder'), 'settings.providerValidationVerified')

    await selector.click()
    await page.getByRole('option', { name: 'settings.webSearchBrowser' }).click()
    await model.getByRole('button', { name: 'settings.webSearchActivate' }).click()
    const switchProvider = await call(page, 'search', 'set', 2)
    assert.deepEqual(switchProvider.value, { action: 'select', provider: 'browser' })
    await respond(page, switchProvider, { value: { ...browser, custom } })
    await model
      .getByRole('button', { name: 'settings.webSearchActivate' })
      .waitFor({ state: 'hidden' })
    assert.deepEqual(errors, [])
  })
})

test('configuration updates serialize intentions and recover Main truth before the next write', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, url)
    await page.evaluate(() => {
      window.configProof.patch('early-system', 'memory', { enabled: false })
      window.configProof.patch('early-browser', 'browser', { searchEngine: 'bing' })
    })
    assert.equal((await completed(page, 'early-system')).ok, false)
    assert.equal((await completed(page, 'early-browser')).ok, false)
    assert.equal(
      (await snapshot(page)).calls.some((c) => c.method === 'set'),
      false
    )
    assert.equal((await state(page)).system.memory, null)
    await hydrate(page)

    // 三种成功/失败组合都从最后确认值计算 B；没有未落盘的 A 可回滚到。
    let writeNumber = 0
    let getNumber = 1
    for (const [aSucceeds, bSucceeds] of [
      [false, false],
      [true, false],
      [false, true],
    ]) {
      const before = await state(page)
      const aEnabled = !before.system.memory.enabled
      await page.evaluate((enabled) => {
        window.configProof.patch('a', 'memory', { enabled })
        window.configProof.patch('b', 'advancedRuntime', { toolProtocol: 'text' })
      }, aEnabled)
      const a = await call(page, 'system', 'set', writeNumber++)
      assert.equal(
        (await snapshot(page)).calls.filter((c) => c.domain === 'system' && c.method === 'set')
          .length,
        writeNumber
      )
      assert.deepEqual((await state(page)).system.memory, before.system.memory)
      await respond(page, a, aSucceeds ? {} : { failure: 'A failed' })
      if (!aSucceeds) await respond(page, await call(page, 'system', 'get', getNumber++))
      assert.equal((await completed(page, 'a')).ok, aSucceeds)
      const b = await call(page, 'system', 'set', writeNumber++)
      assert.equal(b.value.memory.enabled, aSucceeds ? aEnabled : before.system.memory.enabled)
      await respond(page, b, bSucceeds ? {} : { failure: 'B failed' })
      if (!bSucceeds) await respond(page, await call(page, 'system', 'get', getNumber++))
      assert.equal((await completed(page, 'b')).ok, bSucceeds)
      const after = await state(page)
      assert.equal(after.system.memory.enabled, aSucceeds ? aEnabled : before.system.memory.enabled)
      assert.equal(
        after.system.advanced.toolProtocol,
        bSucceeds ? 'text' : before.system.advanced.toolProtocol
      )
    }

    await page.evaluate(() => {
      window.configProof.provider('normalized', { enabled: true })
      window.configProof.patch('after-normalized', 'memory', { enabled: true })
    })
    const normalizedWrite = await call(page, 'system', 'set', writeNumber++)
    const actual = structuredClone(normalizedWrite.value)
    actual.providerRuntimeConfigs.find(
      (runtime) => runtime.provider === 'openai-compatible-gateway'
    ).enabled = false
    await respond(page, normalizedWrite, { value: actual })
    const next = await call(page, 'system', 'set', writeNumber++)
    assert.equal(
      next.value.providerRuntimeConfigs.find(
        (runtime) => runtime.provider === 'openai-compatible-gateway'
      ).enabled,
      false
    )
    await respond(page, next)
    await completed(page, 'after-normalized')

    // 发布后返回失败也要重读；后继不能拿失败前快照覆盖已落盘的字段。
    await page.evaluate(() => {
      window.configProof.patch('committed-error', 'memory', { enabled: false })
      window.configProof.patch('after-commit', 'advancedRuntime', { toolProtocol: 'tools' })
    })
    await respond(page, await call(page, 'system', 'set', writeNumber++), {
      failure: 'post-commit failure',
      commit: true,
    })
    await respond(page, await call(page, 'system', 'get', getNumber++))
    const afterCommit = await call(page, 'system', 'set', writeNumber++)
    assert.equal(afterCommit.value.memory.enabled, false)
    await respond(page, afterCommit)
    await completed(page, 'after-commit')

    await page.evaluate(() => {
      window.configProof.patch('unknown-write', 'memory', { enabled: true })
      window.configProof.patch('blocked', 'advancedRuntime', { toolProtocol: 'auto' })
    })
    await respond(page, await call(page, 'system', 'set', writeNumber++), {
      failure: 'write outcome unknown',
    })
    await respond(page, await call(page, 'system', 'get', getNumber++), {
      reject: 'cannot reread Main',
    })
    assert.equal((await completed(page, 'blocked')).ok, false)
    assert.equal((await state(page)).system.ready, false)
    assert.equal(
      (await snapshot(page)).calls.filter((c) => c.domain === 'system' && c.method === 'set')
        .length,
      writeNumber
    )
    await page.evaluate(() => window.configProof.refresh('retry'))
    await respond(page, await call(page, 'system', 'get', getNumber++))
    await completed(page, 'retry')
    assert.equal((await state(page)).system.ready, true)
    assert.deepEqual(errors, [])
  })
})

test('external reads share the write queue while independent domains and ended scopes stay isolated', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, url, { strict: true })
    await hydrate(page)
    assert.equal((await snapshot(page)).listenerCount, 2)
    const external = (await snapshot(page)).backend.system
    external.advancedRuntime.toolProtocol = 'tools'
    await page.evaluate((value) => {
      window.configProof.external('chat', value)
      window.configProof.patch('after-external', 'memory', { enabled: false })
      window.configProof.patch('independent-browser', 'browser', { searchEngine: 'bing' })
    }, external)
    const refresh = await call(page, 'system', 'get', 1)
    const browser = await call(page, 'browser', 'set')
    assert.equal(
      (await snapshot(page)).calls.filter((c) => c.domain === 'system' && c.method === 'set')
        .length,
      0
    )
    await respond(page, browser)
    assert.equal((await completed(page, 'independent-browser')).ok, true)
    await respond(page, refresh)
    const afterExternal = await call(page, 'system', 'set')
    assert.equal(afterExternal.value.advancedRuntime.toolProtocol, 'tools')
    await respond(page, afterExternal)
    await completed(page, 'after-external')

    await page.evaluate(() => {
      window.configProof.patch('issued', 'memory', { enabled: true })
      window.configProof.patch('queued', 'advancedRuntime', { toolProtocol: 'auto' })
    })
    const issued = await call(page, 'system', 'set', 1)
    await page.evaluate(() => window.configProof.unmount())
    assert.equal((await snapshot(page)).listenerCount, 0)
    await page.evaluate(() => window.configProof.mount())
    const newRead = await call(page, 'system', 'get', 2)
    const newBrowser = await call(page, 'browser', 'get', 1)
    const newTruth = structuredClone((await snapshot(page)).backend.system)
    newTruth.memory.enabled = false
    await respond(page, newRead, { value: newTruth })
    await respond(page, newBrowser)
    await respond(page, issued)
    assert.equal((await completed(page, 'issued')).ok, true)
    assert.equal((await completed(page, 'queued')).ok, false)
    assert.equal((await state(page)).system.memory.enabled, false)
    assert.equal(
      (await snapshot(page)).calls.filter((c) => c.domain === 'system' && c.method === 'set')
        .length,
      2
    )

    // 尚未完成的初次读取不能在另一个挂载作用域发布。
    await page.evaluate(() => {
      window.configProof.unmount()
      window.configProof.mount()
    })
    const oldRead = await call(page, 'system', 'get', 3)
    const oldBrowser = await call(page, 'browser', 'get', 2)
    await page.evaluate(() => {
      window.configProof.unmount()
      window.configProof.mount()
    })
    const currentRead = await call(page, 'system', 'get', 4)
    const currentBrowser = await call(page, 'browser', 'get', 3)
    await respond(page, currentRead, { value: newTruth })
    await respond(page, currentBrowser)
    await respond(page, oldRead, { reject: 'old mount rejected' })
    await respond(page, oldBrowser)
    await page.waitForFunction(() => window.configProof.state().system.ready)
    assert.equal((await state(page)).system.issue, null)
    assert.deepEqual(errors, [])
  })
})

test('missing IPC and failed hydration are visible, retryable and never expose writable defaults', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, `${url}?unavailable`)
    await page.waitForFunction(() => !window.configProof.state().system.loading)
    await page.evaluate(() => window.configProof.patch('absent', 'memory', { enabled: false }))
    assert.equal((await completed(page, 'absent')).ok, false)
    assert.equal((await state(page)).system.ready, false)
    assert.equal((await snapshot(page)).calls.length, 0)
    await page.goto(url)
    await page.waitForFunction(() => !!window.configProof)
    await page.evaluate(() => window.configProof.mount({ showViews: true }))
    await respond(page, await call(page, 'system', 'get'), {
      failure: 'settings permission denied',
    })
    await respond(page, await call(page, 'browser', 'get'), {
      reject: 'browser settings read rejected',
    })
    await page.waitForFunction(
      () =>
        !window.configProof.state().system.loading && !window.configProof.state().browser.loading
    )
    assert.equal((await state(page)).system.memory, null)
    assert.match(await page.locator('#system-status').innerText(), /settings permission denied/u)
    assert.match(
      await page.locator('#browser-settings').innerText(),
      /browser settings read rejected/u
    )
    assert.equal(await page.locator('#memory-toggle').isDisabled(), true)
    assert.equal(await page.locator('#provider-inputs input[type=password]').isDisabled(), true)
    assert.equal(await page.locator('#browser-settings').getByRole('combobox').isDisabled(), true)
    await page.locator('#language').click()
    await page.locator('#primary').click()
    assert.equal((await state(page)).locale, 'en-US')
    assert.equal((await state(page)).primaryColor, '#ff0000')
    assert.equal(JSON.parse(await page.locator('#memory-state').textContent()).count, 0)
    assert.equal(await page.locator('#remove-memory').isDisabled(), true)

    await page.locator('#system-status button').click()
    await page.locator('#browser-settings').getByRole('button', { name: 'common.refresh' }).click()
    await respond(page, await call(page, 'system', 'get', 1))
    await respond(page, await call(page, 'browser', 'get', 1))
    await page.waitForFunction(
      () => window.configProof.state().system.ready && window.configProof.state().browser.ready
    )
    assert.equal((await state(page)).system.issue, null)
    assert.equal((await state(page)).browser.issue, null)
    await page.waitForFunction(
      () => JSON.parse(document.querySelector('#memory-state').textContent).count === 1
    )
    await page.locator('#remove-memory').click()
    await page.waitForFunction(
      () => JSON.parse(document.querySelector('#memory-state').textContent).count === 0
    )
    assert.deepEqual(errors, [])
  })
})

test('model inputs allow clearing and typing through external refreshes, saving only on blur', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, url, { showViews: true })
    await hydrate(page)
    const key = page.locator('#provider-inputs input[type=password]')
    const baseURL = page.locator('#provider-inputs input[type=url]')
    await key.fill('')
    await key.pressSequentially('replacement-key')
    assert.equal((await snapshot(page)).calls.filter((c) => c.method === 'set').length, 0)
    await key.fill('')
    await baseURL.fill('')
    await respond(page, await call(page, 'system', 'set'))
    assert.equal(await key.inputValue(), '')
    assert.equal(await baseURL.inputValue(), '')
    await baseURL.blur()
    await respond(page, await call(page, 'system', 'set', 1))
    await page.waitForFunction(() => !window.configProof.state().system.saving)
    assert.equal(await baseURL.inputValue(), '')
    await key.pressSequentially('new-key')
    await page.evaluate(() => window.configProof.external('system'))
    await respond(page, await call(page, 'system', 'get', 1))
    await page.waitForFunction(() => !window.configProof.state().system.loading)
    assert.equal(await key.inputValue(), 'new-key')
    assert.equal(await key.evaluate((input) => input === document.activeElement), true)
    assert.equal((await snapshot(page)).calls.filter((c) => c.method === 'set').length, 2)
    assert.deepEqual((await snapshot(page)).validations, [])
    await key.blur()
    await respond(page, await call(page, 'system', 'set', 2))
    await page.waitForFunction(() => !window.configProof.state().system.saving)
    await key.fill('temporary-key')
    await key.blur()
    const pending = await call(page, 'system', 'set', 3)
    await key.fill('new-key')
    await key.blur()
    await respond(page, pending)
    const reverted = await call(page, 'system', 'set', 4)
    assert.equal(
      reverted.value.providerRuntimeConfigs.find(
        (runtime) => runtime.provider === 'openai-compatible-gateway'
      ).apiKey,
      'new-key'
    )
    await respond(page, reverted)
    await page.waitForFunction(() => !window.configProof.state().system.saving)
    assert.equal(await key.inputValue(), 'new-key')
    assert.deepEqual(errors, [])
  })
})

test('real field inputs preserve queued drafts, one save error notice and independent OS permission truth', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, url, { showViews: true })
    await page.evaluate(() => {
      window.configProof.configure({
        productAnalyticsEnabled: true,
        productAnalyticsNoticeRequired: true,
        productAnalyticsNoticeResolved: false,
      })
      window.configProof.notifyPermission()
    })
    await hydrate(page)
    const key = page.locator('#provider-inputs input[type=password]')
    const baseURL = page.locator('#provider-inputs input[type=url]')
    await key.fill('A')
    assert.equal((await snapshot(page)).calls.filter((c) => c.method === 'set').length, 0)
    assert.deepEqual((await snapshot(page)).validations, [])
    assert.equal(await key.evaluate((input) => input === document.activeElement), true)
    await key.blur()
    const first = await call(page, 'system', 'set')
    assert.doesNotMatch(await page.locator('#system-status').innerText(), /common.saving/u)
    await baseURL.fill('https://new.example/v1')
    await key.fill('B')
    await key.blur()
    await key.fill('A')
    const normalized = structuredClone(first.value)
    normalized.providerRuntimeConfigs.find(
      (runtime) => runtime.provider === 'openai-compatible-gateway'
    ).apiKey = 'main-normalized-first'
    await respond(page, first, { value: normalized })
    const second = await call(page, 'system', 'set', 1)
    assert.equal(await key.inputValue(), 'A')
    assert.equal(await baseURL.inputValue(), 'https://new.example/v1')
    const secondProvider = second.value.providerRuntimeConfigs.find(
      (runtime) => runtime.provider === 'openai-compatible-gateway'
    )
    assert.equal(secondProvider.apiKey, 'main-normalized-first')
    assert.equal(secondProvider.baseURL, 'https://new.example/v1')
    await respond(page, second)
    const third = await call(page, 'system', 'set', 2)
    assert.equal(
      third.value.providerRuntimeConfigs.find(
        (runtime) => runtime.provider === 'openai-compatible-gateway'
      ).baseURL,
      'https://new.example/v1'
    )
    await respond(page, third)
    assert.equal(await key.inputValue(), 'A')
    assert.equal(await key.evaluate((input) => input === document.activeElement), true)
    await key.blur()
    const fourth = await call(page, 'system', 'set', 3)
    const lastNormalized = structuredClone(fourth.value)
    lastNormalized.providerRuntimeConfigs.find(
      (runtime) => runtime.provider === 'openai-compatible-gateway'
    ).apiKey = 'main-normalized-last'
    await respond(page, fourth, { value: lastNormalized })
    await page.waitForFunction(
      () =>
        document.querySelector('#provider-inputs input[type=password]').value ===
        'main-normalized-last'
    )

    await baseURL.fill('https://rejected.example/v1')
    await baseURL.blur()
    await respond(page, await call(page, 'system', 'set', 4), { failure: 'field write failed' })
    await respond(page, await call(page, 'system', 'get', 1))
    await page.waitForFunction(
      () => window.configProof.state().system.issue === 'field write failed'
    )
    await page.waitForFunction(
      () =>
        window.configProof
          .snapshot()
          .notices.filter((notice) => notice.title === 'settings.configSaveFailed').length === 1
    )
    assert.equal(
      (await snapshot(page)).notices.filter(
        (notice) => notice.title === 'settings.configSaveFailed'
      ).length,
      1
    )
    assert.equal(await baseURL.inputValue(), 'https://rejected.example/v1')
    assert.deepEqual((await snapshot(page)).validations, [])
    await page
      .locator('#provider-inputs')
      .getByRole('button', { name: 'settings.providerValidationAction' })
      .click()
    await page.waitForFunction(() => window.configProof.snapshot().validations.length === 1)
    assert.equal((await snapshot(page)).validations[0].baseURL, 'https://rejected.example/v1')

    await page.locator('#decline').click()
    await respond(page, await call(page, 'system', 'set', 5), {
      failure: 'analytics write failed',
    })
    await respond(page, await call(page, 'system', 'get', 2))
    await page.waitForFunction(() => {
      const state = JSON.parse(document.querySelector('#analytics-state').textContent)
      return state.open && !state.pending
    })
    await page.locator('#decline').click()
    await respond(page, await call(page, 'system', 'set', 6))
    await page.waitForFunction(
      () => !JSON.parse(document.querySelector('#analytics-state').textContent).open
    )

    await page.locator('#notification').click()
    await respond(page, await call(page, 'system', 'set', 7), {
      failure: 'notification persistence failed',
    })
    await respond(page, await call(page, 'system', 'get', 3))
    await page.waitForFunction(
      () => window.configProof.state().system.issue === 'notification persistence failed'
    )
    assert.equal(JSON.parse(await page.locator('#notification-state').textContent()).granted, true)
    assert.equal((await state(page)).system.advanced.systemNotificationsPermissionStatus, 'unknown')

    // 保存失败不否认真实 OS grant；下一次显式开启可把事实与意图一起写入。
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.waitForFunction(() => !document.querySelector('#notification-enable').disabled)
    await page.locator('#notification-enable').click()
    const enable = await call(page, 'system', 'set', 8)
    assert.equal(enable.value.advancedRuntime.systemNotificationsEnabled, true)
    assert.equal(enable.value.advancedRuntime.systemNotificationsPermissionStatus, 'granted')
    await respond(page, enable)
    await page.waitForFunction(
      () => window.configProof.state().system.advanced.systemNotificationsEnabled
    )

    // OS 在当前 render 后撤销授权时也要重读，不沿用画面里的 granted。
    await page.evaluate(() => window.configProof.notifyPermission('denied'))
    await page.locator('#notification-enable').click()
    const denied = await call(page, 'system', 'set', 9)
    assert.equal(denied.value.advancedRuntime.systemNotificationsPermissionStatus, 'denied')
    const normalizedDenied = structuredClone(denied.value)
    normalizedDenied.advancedRuntime.systemNotificationsEnabled = false
    await respond(page, denied, { value: normalizedDenied })
    await page.waitForFunction(
      () => !window.configProof.state().system.advanced.systemNotificationsEnabled
    )
    assert.equal(await page.locator('#notification-enable').isDisabled(), true)
    await page.evaluate(() => {
      window.configProof.notifyPermission('granted')
      window.dispatchEvent(new Event('focus'))
    })
    await page.waitForFunction(() => !document.querySelector('#notification-enable').disabled)
    await page.evaluate(() => window.configProof.failPermissionRead())
    await page.locator('#notification-enable').click()
    await page.waitForFunction(() =>
      window.configProof
        .snapshot()
        .notices.some((notice) => notice.description === 'OS permission read failed')
    )
    assert.equal(
      (await snapshot(page)).calls.filter(
        (ipcCall) => ipcCall.domain === 'system' && ipcCall.method === 'set'
      ).length,
      10
    )
    assert.deepEqual(errors, [])
  })
})

test('managed provider selection waits for its runtime write and cannot apply an ended selection', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.goto(url)
    await page.waitForFunction(() => !!window.configProof)
    await page.evaluate(() => {
      window.configProofPorts.managedModels = [
        {
          enabled: true,
          access: 'admin-authorized',
          providerId: 'velar-dev',
          displayName: 'Velar Dev',
          managed: true,
          protocol: 'openai-chat-completions',
          endpointPath: '/v1/velar-dev',
          defaultModel: 'gpt-5.6-sol',
          models: [{ id: 'gpt-5.6-sol', label: 'Fixture model', status: 'available' }],
        },
      ]
      window.configProof.mount({ showViews: true })
    })
    await hydrate(page)
    await page.evaluate(() => window.configProof.selectProvider('velar-dev'))
    const failed = await call(page, 'system', 'set')
    assert.equal((await snapshot(page)).chatWrites.length, 0)
    await respond(page, failed, { failure: 'managed runtime write failed' })
    await respond(page, await call(page, 'system', 'get', 1))
    await page.waitForFunction(
      () => window.configProof.state().system.issue === 'managed runtime write failed'
    )
    assert.equal((await snapshot(page)).chatWrites.length, 0)

    await page.evaluate(() => window.configProof.selectProvider('velar-dev'))
    await respond(page, await call(page, 'system', 'set', 1))
    await page.waitForFunction(() => window.configProof.snapshot().chatWrites.length === 1)
    assert.deepEqual((await snapshot(page)).chatWrites, [
      { provider: 'velar-dev', model: 'gpt-5.6-sol' },
    ])

    await page.evaluate(() => window.configProof.selectProvider('velar-dev'))
    const oldSelection = await call(page, 'system', 'set', 2)
    await page.evaluate(() => window.configProof.selectProvider('openai-compatible-gateway'))
    await page.waitForFunction(() => window.configProof.snapshot().chatWrites.length === 2)
    await respond(page, oldSelection)
    await page.waitForFunction(() => !window.configProof.state().system.saving)
    assert.equal((await snapshot(page)).chatWrites.length, 2)
    assert.equal((await snapshot(page)).chatWrites[1].provider, 'openai-compatible-gateway')

    await page.evaluate(() => window.configProof.selectProvider('velar-dev'))
    const unmounted = await call(page, 'system', 'set', 3)
    await page.evaluate(() => window.configProof.unmount())
    await respond(page, unmounted)
    // A new mount publishes a real React frame after the old continuation has settled.
    await page.evaluate(() => window.configProof.mount())
    await respond(page, await call(page, 'system', 'get', 2))
    await respond(page, await call(page, 'browser', 'get', 1))
    await page.waitForFunction(() => window.configProof.state().system.ready)
    assert.equal((await snapshot(page)).chatWrites.length, 2)
    assert.deepEqual(errors, [])
  })
})

test('debug routing sync follows semantic selection once and stops after the Main receipt', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, url, { debugSync: true })
    await hydrate(page)
    await respond(page, await call(page, 'chat', 'get'), {
      value: { provider: 'openrouter', model: 'openai/gpt-5.5' },
    })
    await page.waitForFunction(
      () => JSON.parse(document.querySelector('#debug-sync-state').textContent).model
    )
    await page.locator('#select-free-model').click()
    await respond(page, await call(page, 'chat', 'set'))
    const sync = await call(page, 'system', 'set')
    assert.equal(sync.value.openRouter.useFreeModelsForDebug, true)
    await page.locator('#rerender-debug').click({ clickCount: 3 })
    await page.evaluate(() =>
      window.configProof.patch('browser-render', 'browser', { searchEngine: 'bing' })
    )
    await respond(page, await call(page, 'browser', 'set'))
    await completed(page, 'browser-render')
    await page.evaluate(() => window.configProof.patch('after-sync', 'memory', { enabled: false }))
    await respond(page, sync)
    const next = await call(page, 'system', 'set', 1)
    assert.equal(next.value.memory.enabled, false)
    assert.equal(next.value.openRouter.useFreeModelsForDebug, true)
    await respond(page, next)
    await completed(page, 'after-sync')

    // 读取 Main 的新对象也不会因引用变化重新写同一个布尔值。
    await page.evaluate(() => window.configProof.external('system'))
    await respond(page, await call(page, 'system', 'get', 1))
    await page.waitForFunction(() => !window.configProof.state().system.loading)
    assert.equal(
      (await snapshot(page)).calls.filter(
        (ipcCall) => ipcCall.domain === 'system' && ipcCall.method === 'set'
      ).length,
      2
    )
    assert.equal(
      (await snapshot(page)).calls.filter(
        (ipcCall) => ipcCall.domain === 'chat' && ipcCall.method === 'set'
      ).length,
      1
    )
    assert.deepEqual(errors, [])
  })
})

test('the shared composer opens model settings when no model is selectable', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.goto(url)
    await page.waitForFunction(() => !!window.configProof)
    const previous = (await snapshot(page)).backend.system
    const disabled = previous.providerRuntimeConfigs.map((provider) => ({
      ...provider,
      enabled: false,
    }))
    await page.evaluate((config) => window.configProof.external('system', config), {
      ...previous,
      providerRuntimeConfigs: disabled,
    })
    await page.evaluate(() => window.configProof.mount({ showModelSetup: true }))
    const action = page.getByRole('button', { name: 'chat.configureModel' })
    assert.equal(await action.count(), 0)
    await hydrate(page)
    const trigger = page.locator('[data-tour-id="chat-model-run-controls"]')
    assert.equal(await action.getAttribute('data-open'), null)
    assert.equal(await action.locator('svg').count(), 1)
    await action.click()
    assert.deepEqual((await snapshot(page)).navigations, ['composer-model-settings'])

    const provider = disabled.find((entry) => entry.provider === 'openai-compatible-gateway')
    assert.ok(provider)
    await page.evaluate((config) => window.configProof.external('system', config), {
      ...previous,
      providerRuntimeConfigs: [{ ...provider, enabled: true }],
    })
    await respond(page, await call(page, 'system', 'get', 1))
    const empty = await call(page, 'provider-models', 'get')
    await action.waitFor({ state: 'hidden' })
    await respond(page, empty, {
      value: { provider: provider.provider, source: 'remote', models: [] },
    })
    await action.click()
    assert.deepEqual((await snapshot(page)).navigations, [
      'composer-model-settings',
      'composer-model-settings',
    ])

    await page.evaluate((config) => window.configProof.external('system', config), {
      ...previous,
      providerRuntimeConfigs: [{ ...provider, enabled: true, baseURL: 'https://new.example/v1' }],
    })
    await respond(page, await call(page, 'system', 'get', 2))
    await respond(page, await call(page, 'provider-models', 'get', 1), {
      value: {
        provider: provider.provider,
        source: 'remote',
        models: [{ id: 'fixture-model', label: 'Fixture model' }],
      },
    })
    await trigger.filter({ hasText: 'Fixture model' }).click()
    await page.locator('[data-tour-id="chat-model-run-menu"]').waitFor()
    assert.equal((await snapshot(page)).navigations.length, 2)
    assert.deepEqual(errors, [])
  })
})

test('closing the analytics notice saves it across renderer restarts without granting consent', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    const options = { showAnalyticsDialog: true }
    await open(page, url, options)
    await page.evaluate(() =>
      window.configProof.configure({ productAnalyticsNoticeRequired: true })
    )
    await hydrate(page)
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    assert.equal(await dialog.evaluate((node) => getComputedStyle(node).width), '400px')
    await page.setViewportSize({ width: 360, height: 640 })
    assert.ok(
      await dialog.evaluate((node) => parseFloat(getComputedStyle(node).width) < innerWidth)
    )

    await dialog.getByRole('button', { name: 'Close dialog' }).click()
    await dialog.waitFor({ state: 'hidden' })
    const write = await call(page, 'system', 'set')
    const consent = write.value.advancedRuntime
    assert.equal(consent.productAnalyticsEnabled, false)
    assert.equal(consent.productAnalyticsNoticeRequired, false)
    assert.equal(consent.productAnalyticsNoticeResolved, true)
    assert.equal(consent.productAnalyticsConsentDecision, 'unresolved')
    assert.equal(consent.productAnalyticsConsentReceiptRecorded, false)
    await respond(page, write)

    await page.evaluate((options) => window.configProof.mount(options), options)
    await respond(page, await call(page, 'system', 'get', 1))
    await respond(page, await call(page, 'browser', 'get', 1))
    await page.waitForFunction(() => window.configProof.state().system.ready)
    assert.equal(await dialog.count(), 0)
    assert.deepEqual(errors, [])
  })
})

test('analytics notice can close during a failed save without granting consent', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, url, { showAnalyticsDialog: true })
    await page.evaluate(() =>
      window.configProof.configure({
        productAnalyticsEnabled: true,
        productAnalyticsNoticeRequired: true,
        productAnalyticsNoticeResolved: false,
        productAnalyticsConsentDecision: 'unresolved',
        productAnalyticsConsentReceiptRecorded: false,
      })
    )
    await hydrate(page)
    const dialog = page.getByRole('dialog')
    await dialog
      .getByRole('button', { name: 'settings.productAnalyticsNoticeDecline', exact: true })
      .click()
    const saving = await call(page, 'system', 'set')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await respond(page, saving, { failure: 'consent write failed' })
    await respond(page, await call(page, 'system', 'get', 1))
    await page.waitForFunction(
      () => window.configProof.state().system.issue === 'consent write failed'
    )
    assert.equal(await dialog.count(), 0)
    const consent = (await snapshot(page)).backend.system.advancedRuntime
    assert.equal(consent.productAnalyticsNoticeResolved, false)
    assert.equal(consent.productAnalyticsConsentDecision, 'unresolved')
    assert.equal(consent.productAnalyticsConsentReceiptRecorded, false)
    assert.deepEqual(errors, [])
  })
})

test('named gateway connections start empty and keep independent address and key drafts', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, url, { showViews: true })
    await hydrate(page)
    const card = page.locator('#provider-inputs')
    const field = card.getByLabel('settings.connectionName')
    await field.fill('Gateway A')
    await field.blur()
    const rename = await call(page, 'system', 'set')
    const original = rename.value.providerRuntimeConfigs.find(
      (row) => row.provider === 'openai-compatible-gateway'
    )
    assert.equal(original.displayName, 'Gateway A')
    await respond(page, rename)
    await card.getByRole('button', { name: 'settings.addConnection' }).click()
    const add = await call(page, 'system', 'set', 1)
    const second = add.value.providerRuntimeConfigs.at(-1)
    assert.match(second.provider, /^openai-compatible-gateway:/u)
    assert.equal(second.apiKey, '')
    assert.equal(second.baseURL, '')
    await respond(page, add)
    await page.waitForFunction(() => window.configProof.snapshot().chatWrites.length === 1)
    await card.getByRole('button', { name: 'settings.removeConnection' }).waitFor()
    assert.equal(await field.inputValue(), '')
    assert.equal(await card.locator('input[type=password]').inputValue(), '')
    await field.fill('Gateway B')
    await field.blur()
    await respond(page, await call(page, 'system', 'set', 2))
    const address = card.locator('input[type=url]')
    await address.fill('https://b.invalid/v1')
    await address.blur()
    await respond(page, await call(page, 'system', 'set', 3))
    const key = card.locator('input[type=password]')
    await key.fill('key-b')
    await key.blur()
    const save = await call(page, 'system', 'set', 4)
    assert.deepEqual(
      save.value.providerRuntimeConfigs.find((row) => row.provider === original.provider),
      original
    )
    assert.deepEqual(save.value.providerRuntimeConfigs.at(-1), {
      ...second,
      displayName: 'Gateway B',
      baseURL: 'https://b.invalid/v1',
      apiKey: 'key-b',
    })
    await respond(page, save)
    await card.getByRole('button', { name: 'settings.removeConnection' }).click()
    const remove = await call(page, 'system', 'set', 5)
    assert.deepEqual(remove.value.providerRuntimeConfigs, rename.value.providerRuntimeConfigs)
    await respond(page, remove)
    assert.deepEqual(errors, [])
  })
})
