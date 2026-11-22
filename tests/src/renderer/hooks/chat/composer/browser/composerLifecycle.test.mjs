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
    'export function useI18n() { return { locale: "zh-CN", t: window.composerLifecycle.translate } }',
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

test(
  'signed-out local API conversations share the existing admission path across every send route',
  { timeout: 60000 },
  async () => {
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
        await page
          .locator('#composer')
          .evaluate((element) => JSON.parse(element.textContent).input),
        'keep validation'
      )
      assert.deepEqual(errors, [])
    })
  }
)

test(
  'goal cancellation, member replacement and route unmount revoke submission and retain its draft',
  { timeout: 60000 },
  async () => {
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
        await page
          .locator('#composer')
          .evaluate((element) => JSON.parse(element.textContent).input),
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
        await page
          .locator('#composer')
          .evaluate((element) => JSON.parse(element.textContent).input),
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
        await page
          .locator('#composer')
          .evaluate((element) => JSON.parse(element.textContent).input),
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
        await page
          .locator('#composer')
          .evaluate((element) => JSON.parse(element.textContent).input),
        'original draft'
      )
      assert.equal((await snapshot(page)).sends.length, 1)
      assert.equal((await snapshot(page)).signInRequests, 0)
      assert.deepEqual(errors, [])
    })
  }
)

test(
  'a running conversation can select the model for its next turn',
  { timeout: 60000 },
  async () => {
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
  }
)
