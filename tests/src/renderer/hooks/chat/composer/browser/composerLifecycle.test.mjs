// 用途：真实页面生命周期下，本地模型准入和目标提示取消不能被错误的登录或普通模式兜底改写。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/hooks/chat/composer/browser/index.html'
const boundaryModules = {
  '@/ipc':
    'export const rendererIpcAvailable = true; export const resolveDroppedFilePath = () => ""; export const rendererIpc = { settings: { listFeatures: (...args) => window.composerLifecycle.ipc.settings.listFeatures(...args), onFeaturesChanged: (...args) => window.composerLifecycle.ipc.settings.onFeaturesChanged(...args), listProviderModels: (...args) => window.composerLifecycle.ipc.settings.listProviderModels(...args) } }',
  '@/contexts/GlobalMessageContext':
    'export function useGlobalMessage() { return window.composerLifecycle.message }',
  '@/i18n/core/I18nContext':
    'export function useI18n() { return { locale: window.composerLifecycle.locale, t: window.composerLifecycle.translate } }',
  '@/runtime/account/CloudAccountContext':
    'export function useCloudAccount() { return window.composerLifecycle.account }; export function useCloudManagedModelConfigs() { return window.composerLifecycle.managedModels }',
  '@/hooks/app/provider/AppConfigProvider':
    'export function useAppConfig() { return window.composerLifecycle.appConfig }',
}

async function open(page, url) {
  await page.goto(url)
  await page.waitForFunction(() => !!window.composerLifecycle?.mount)
}
async function snapshot(page) {
  return page.evaluate(() => window.composerLifecycle.snapshot())
}
async function settled(page, label) {
  await page.waitForFunction(
    (label) => window.composerLifecycle.snapshot().operations[label]?.status === 'fulfilled',
    label
  )
}
async function hasCard(page) {
  await page.waitForFunction(() => JSON.parse(document.querySelector('#composer').textContent).card)
}

test('signed-out local API conversations share the existing admission path across every send route', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, url)
    await page.evaluate(() => {
      window.composerLifecycle.mount('local-manual')
      window.composerLifecycle.send('manual', 'local request')
    })
    await settled(page, 'manual')
    await page.evaluate(() => window.composerLifecycle.continue('goal', 'continue goal'))
    await settled(page, 'goal')
    await page.evaluate(() => window.composerLifecycle.enqueue('automatic queue', false))
    await page.waitForFunction(() => window.composerLifecycle.snapshot().sends.length === 3)
    await page.evaluate(() => {
      const id = window.composerLifecycle.enqueue('explicit queue')
      window.composerLifecycle.run('queued', id)
    })
    await settled(page, 'queued')
    await page.evaluate(() => {
      window.composerLifecycle.setRunning(true)
      const id = window.composerLifecycle.enqueue('guide task')
      window.composerLifecycle.guide('guide', id)
    })
    await settled(page, 'guide')
    await page.evaluate(() => {
      window.composerLifecycle.setRunning(false)
      window.composerLifecycle.widget('widget request')
    })
    await page.waitForFunction(() => window.composerLifecycle.snapshot().sends.length === 6)
    const result = await snapshot(page)
    assert.deepEqual(
      result.sends.map((item) => item.input),
      [
        'local request',
        'continue goal',
        'automatic queue',
        'explicit queue',
        'guide task',
        'widget request',
      ]
    )
    assert.equal(result.signInRequests, 0)
    assert.equal(result.sends[0].goalMode, false)
    assert.equal(result.sends[1].goalMode, true)
    assert.ok(result.sends.every((item) => item.target === 'local-manual'))
    await page.evaluate(() => {
      window.composerLifecycle.rejectValidation()
      window.composerLifecycle.send('denied', 'keep validation')
    })
    await settled(page, 'denied')
    assert.equal((await snapshot(page)).sends.length, 6)
    assert.equal(
      await page.locator('#composer').evaluate((element) => JSON.parse(element.textContent).input),
      'keep validation'
    )
    assert.deepEqual(errors, [])
  })
})

test('goal cancellation, member replacement and route unmount revoke submission and retain its draft', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, url)
    await page.evaluate(() => {
      window.composerLifecycle.mount('goal-cancel')
      window.composerLifecycle.send('cancel', '开启目标模式继续')
    })
    await hasCard(page)
    await page.evaluate(() => window.composerLifecycle.answer(false))
    await settled(page, 'cancel')
    assert.equal((await snapshot(page)).sends.length, 0)
    assert.equal(
      await page.locator('#composer').evaluate((element) => JSON.parse(element.textContent).input),
      '开启目标模式继续'
    )
    await page.evaluate(() => window.composerLifecycle.send('approve', '开启目标模式继续'))
    await hasCard(page)
    await page.evaluate(() => window.composerLifecycle.answer(true))
    await settled(page, 'approve')
    assert.equal((await snapshot(page)).sends[0].goalMode, true)

    await page.evaluate(() => {
      window.composerLifecycle.mount('goal-leave')
      window.composerLifecycle.send('leave', '开启目标模式继续')
    })
    await hasCard(page)
    await page.evaluate(() => window.composerLifecycle.unmount())
    await settled(page, 'leave')
    await page.evaluate(() => window.composerLifecycle.mount('goal-leave'))
    assert.equal(
      await page.locator('#composer').evaluate((element) => JSON.parse(element.textContent).input),
      '开启目标模式继续'
    )

    await page.evaluate(() => {
      window.composerLifecycle.mount('goal-switch-a')
      window.composerLifecycle.send('switch', '开启目标模式继续')
    })
    await hasCard(page)
    await page.evaluate(() => window.composerLifecycle.mount('goal-switch-b'))
    await settled(page, 'switch')
    await page.evaluate(() => window.composerLifecycle.mount('goal-switch-a'))
    assert.equal(
      await page.locator('#composer').evaluate((element) => JSON.parse(element.textContent).input),
      '开启目标模式继续'
    )
    assert.equal((await snapshot(page)).sends.length, 1)

    await page.evaluate(() => {
      window.composerLifecycle.mount('validation-a')
      window.composerLifecycle.holdValidation()
      window.composerLifecycle.send('unmount-validation', 'original draft')
    })
    await page.waitForFunction(() => window.composerLifecycle.snapshot().validating)
    await page.evaluate(() => {
      window.composerLifecycle.unmount()
      window.composerLifecycle.releaseValidation(true)
    })
    await settled(page, 'unmount-validation')
    await page.evaluate(() => window.composerLifecycle.mount('validation-a'))
    assert.equal(
      await page.locator('#composer').evaluate((element) => JSON.parse(element.textContent).input),
      'original draft'
    )
    assert.equal((await snapshot(page)).sends.length, 1)
    assert.equal((await snapshot(page)).signInRequests, 0)
    assert.deepEqual(errors, [])
  })
})

test('a running conversation can select the model for its next turn', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, url)
    await page.evaluate(() => {
      window.composerLifecycle.mount('model-selection')
      window.composerLifecycle.setRunning(true)
    })
    await page.waitForFunction(() =>
      window.composerLifecycle.snapshot().models.includes('next-model')
    )
    assert.equal((await snapshot(page)).modelDisabled, false)
    await page.evaluate(() => window.composerLifecycle.chooseModel('next-model'))
    await page.waitForFunction(() => window.composerLifecycle.snapshot().model === 'next-model')
    const state = await snapshot(page)
    assert.equal(state.status, 'running')
    assert.deepEqual(state.sends, [])
    await page.evaluate(() => window.composerLifecycle.updateProvider({ enabled: false }))
    assert.equal((await snapshot(page)).visibleModel, 'next-model')
    assert.equal((await snapshot(page)).model, 'next-model')
    await page.evaluate(() => {
      window.composerLifecycle.mount('default-model-selection', '')
      window.composerLifecycle.updateProvider({ enabled: true, defaultModel: 'remote-default' })
    })
    await page.waitForFunction(() =>
      window.composerLifecycle.snapshot().models.includes('next-model')
    )
    assert.equal((await snapshot(page)).model, '')
    assert.equal((await snapshot(page)).visibleModel, 'remote-default')
    assert.deepEqual(errors, [])
  })
})

test('卸载时清理当前和后台会话的草稿、排队项与延后发送，保留已有输入及其他手选项', {
  timeout: 45000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, url)
    const old = { id: 'review', generation: '10000000-0000-4000-8000-000000000001' }
    const other = { id: 'other', generation: '10000000-0000-4000-8000-000000000002' }
    const fresh = { id: 'review', generation: '10000000-0000-4000-8000-000000000003' }
    const snapshotFor = (id) => page.evaluate((id) => window.composerLifecycle.selections(id), id)
    await page.evaluate(
      ([old, other]) => {
        const api = window.composerLifecycle
        for (const id of ['background', 'active']) {
          api.mount(id)
          api.selectFeatures([old, other])
          api.setInput('保留输入')
          api.enqueue('待发消息')
          api.defer(id, [old, other])
        }
        api.featureChange({ kind: 'installed', id: old.id, generation: 'upgrade' })
      },
      [old, other]
    )
    const before = await snapshotFor('background')
    assert.deepEqual(before.draft.features, [old, other])
    await page.evaluate(() =>
      window.composerLifecycle.featureChange({ kind: 'removed', id: 'review' })
    )
    for (const id of ['background', 'active']) {
      const now = await snapshotFor(id)
      assert.deepEqual(now.draft.features, [other])
      assert.equal(now.draft.input, '保留输入')
      assert.deepEqual(now.queue.drafts[0].features, [other])
      assert.equal(now.queue.drafts[0].value, '待发消息')
      assert.equal(now.queue.blockedId, now.queue.drafts[0].id)
      assert.deepEqual(now.deferred[0].submission.features, [other])
    }
    await page.evaluate(() => {
      const api = window.composerLifecycle
      api.run('next', api.selections('active').queue.drafts[0].id)
    })
    await settled(page, 'next')
    assert.deepEqual((await snapshotFor('active')).sent, [[other]])
    await page.evaluate((fresh) => {
      const api = window.composerLifecycle
      api.featureChange({ kind: 'installed', ...fresh })
      api.selectFeatures([fresh])
    }, fresh)
    assert.deepEqual((await snapshotFor('active')).draft.features, [fresh])
    assert.deepEqual((await snapshotFor('background')).draft.features, [other])
    assert.deepEqual(errors, [])
  })
})

test('卸载与发送准入交错时，发送成功不会重复投递，失败回填不会带回旧能力', {
  timeout: 45000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, url)
    await page.evaluate(() => {
      const api = window.composerLifecycle
      api.mount('active')
      api.selectFeatures([{ id: 'review', generation: crypto.randomUUID() }])
      api.holdValidation()
      api.run('pending', api.enqueue('投递一次'))
    })
    await page.waitForFunction(() => window.composerLifecycle.snapshot().validating)
    await page.evaluate(() => {
      const api = window.composerLifecycle
      api.featureChange({ kind: 'removed', id: 'review' })
      api.releaseValidation(true)
    })
    await settled(page, 'pending')
    const active = () => page.evaluate(() => window.composerLifecycle.selections('active'))
    assert.deepEqual((await active()).sent, [[]])
    assert.deepEqual((await active()).queue.drafts, [])
    await page.evaluate(() => {
      const api = window.composerLifecycle
      api.selectFeatures([{ id: 'late', generation: crypto.randomUUID() }])
      api.holdValidation()
      api.send('retry', '稍后继续')
    })
    await page.waitForFunction(() => window.composerLifecycle.snapshot().validating)
    await page.evaluate(() => {
      const api = window.composerLifecycle
      api.featureChange({ kind: 'removed', id: 'late' })
      api.releaseValidation(false)
    })
    await settled(page, 'retry')
    assert.deepEqual((await active()).draft.features, [])
    assert.equal((await active()).draft.input, '稍后继续')
    assert.deepEqual(errors, [])
  })
})

test('恢复会话时核对错过的卸载，保留草稿内容及暂停状态', { timeout: 45000 }, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, url)
    await page.evaluate(() => {
      const api = window.composerLifecycle
      api.mount('restored')
      api.selectFeatures([{ id: 'missing', generation: crypto.randomUUID() }])
      api.setInput('草稿内容')
      api.enqueue('暂存')
      api.restore('restored')
    })
    await page.waitForFunction(
      () => window.composerLifecycle.selections('restored').draft.features.length === 0
    )
    const { draft, queue } = await page.evaluate(() =>
      window.composerLifecycle.selections('restored')
    )
    assert.equal(draft.input, '草稿内容')
    assert.deepEqual(queue.drafts[0].features, [])
    assert.equal(queue.blockedId, queue.drafts[0].id)
    assert.deepEqual(errors, [])
  })
})

test('延后消息投递中卸载，未获准入时只恢复仍有效的选择', { timeout: 45000 }, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, url)
    await page.evaluate(() => {
      const api = window.composerLifecycle
      api.defer('active', [
        { id: 'review', generation: crypto.randomUUID() },
        { id: 'keep', generation: crypto.randomUUID() },
      ])
      api.drain('active', async () => {
        await Promise.resolve()
        api.featureChange({ kind: 'removed', id: 'review' })
        return false
      })
    })
    await page.waitForFunction(
      () =>
        window.composerLifecycle.selections('active').deferred?.[0]?.message.guidanceStatus ===
        'paused'
    )
    const queue = await page.evaluate(() => window.composerLifecycle.selections('active').deferred)
    assert.equal(queue.length, 1)
    assert.equal(queue[0].submission.displayText, '延后发送')
    assert.deepEqual(
      queue[0].submission.features.map(({ id }) => id),
      ['keep']
    )
    assert.deepEqual(errors, [])
  })
})

test('会话斜杠菜单与已选项即时切换语言，发送持有原始能力代次', { timeout: 60000 }, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await open(page, `${url}?features`)
    const feature = {
      id: '@velaros-ai/skill-atlas',
      generation: 'aa45331c-c1a5-45fd-85ea-1ae5cc97f358',
      installed: true,
      enabled: true,
      name: 'Sound atlas',
      description: 'Index field recordings.',
      defaultLocale: 'en-US',
      translations: { zh: { name: '声音图鉴', description: '编目实地录音。' } },
    }
    await page.evaluate((feature) => {
      window.composerLifecycle.setCatalog([
        feature,
        {
          ...feature,
          id: 'cartes',
          generation: crypto.randomUUID(),
          name: 'Cartes',
          description: 'Dessine les cartes.',
          translations: undefined,
        },
      ])
      window.composerLifecycle.mount('bilingual')
    }, feature)
    assert.deepEqual(errors, [])
    const input = page.locator('textarea')
    await input.fill('/实地录音')
    const option = page.getByRole('option', { name: /声音图鉴/ })
    await option.click()
    const identity = { id: feature.id, generation: feature.generation }
    const selections = () => page.evaluate(() => window.composerLifecycle.selections('bilingual'))
    assert.deepEqual((await selections()).draft.features, [identity])
    await input.fill('/')
    assert.equal(await option.getAttribute('aria-selected'), 'true')
    await page.evaluate(() => window.composerLifecycle.setLocale('en-US'))
    const translated = page.getByRole('option', { name: /Sound atlas/ })
    await translated.getByText('Index field recordings.').waitFor()
    assert.equal(await translated.getAttribute('aria-selected'), 'true')
    await page.getByRole('option', { name: /Cartes/ }).waitFor()
    const activate = (enabled) =>
      page.evaluate(
        ([feature, enabled]) => {
          window.composerLifecycle.setCatalog([{ ...feature, enabled }])
          window.composerLifecycle.featureChange({ kind: 'activation', id: feature.id, enabled })
        },
        [feature, enabled]
      )
    await activate(false)
    await translated.waitFor({ state: 'detached' })
    await page.getByText('Sound atlas', { exact: true }).waitFor({ state: 'detached' })
    assert.deepEqual((await selections()).draft.features, [identity])
    await activate(true)
    await input.fill('Summarize')
    await page.getByText('Sound atlas', { exact: true }).waitFor()
    await input.press('Enter')
    await page.waitForFunction(
      () => window.composerLifecycle.selections('bilingual').sent.length > 0
    )
    assert.deepEqual((await selections()).sent, [[identity]])
    assert.deepEqual(errors, [])
  })
})
