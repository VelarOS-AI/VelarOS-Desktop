// 用途：真实动态气泡保留失败输入、区分接纳与过期，并隔离旧气泡的迟到回执。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/onboarding/browser/dynamicGuide.html'
const boundaryModules = {
  '@/ipc': `
    export const rendererIpc = { hooks: {
      onGuideCommand: listener => window.dynamicGuideFixture.subscribe(listener),
      submitGuideResult: result => window.dynamicGuideFixture.submit(result),
    } }
  `,
  '@/i18n/core/I18nContext': `
    export function useI18n() {
      return { locale: 'en-US', setLocale: async () => {}, t: key => key }
    }
  `,
  '@/contexts/GlobalMessageContext': `
    export function useGlobalMessage() { return window.dynamicGuideFixture.messages }
  `,
}

test(
  'dynamic guide acknowledgements preserve retries, isolate replaced bubbles and report definitive expiry',
  { timeout: 90000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => window.dynamicGuideFixture?.listenerCount === 1)

      const requestCount = () => page.evaluate(() => window.dynamicGuideFixture.requests.length)
      const noticeCount = () => page.evaluate(() => window.dynamicGuideFixture.notices.length)
      const show = async (bubbleId, title, details = {}) => {
        await page.evaluate(
          ({ bubbleId, title, details }) =>
            window.dynamicGuideFixture.publish({
              kind: 'show',
              bubbleId,
              bubble: { title, body: 'A controlled guide', showNext: true, ...details },
            }),
          { bubbleId, title, details }
        )
        const dialog = page.getByRole('dialog', { name: title, exact: true })
        await dialog.waitFor({ state: 'visible' })
        return dialog
      }
      const requestAfter = async (action) => {
        const index = await requestCount()
        await action()
        await page.waitForFunction(
          (count) => window.dynamicGuideFixture.requests.length === count,
          index + 1
        )
        return index
      }
      const accept = (index, accepted) =>
        page.evaluate(({ index, accepted }) => window.dynamicGuideFixture.accept(index, accepted), {
          index,
          accepted,
        })
      const hide = async () => {
        await page.evaluate(() => window.dynamicGuideFixture.publish({ kind: 'hide' }))
        await page.getByRole('dialog').waitFor({ state: 'detached' })
        await page.waitForFunction(() => !document.documentElement.hasAttribute('data-tour-stage'))
      }

      const inputDialog = await show('input', 'Input response', { allowInput: true })
      await inputDialog.getByRole('textbox').fill('Keep my draft')
      const first = await requestAfter(() => inputDialog.getByRole('textbox').press('Enter'))
      await inputDialog.getByRole('textbox').press('Enter')
      assert.equal(await requestCount(), first + 1, '同一未完成投递不重复发送')
      assert.equal(await inputDialog.isVisible(), true, '收到回执前气泡保持可见')
      assert.deepEqual(
        await page.evaluate((index) => {
          const { bubbleId, kind, text } = window.dynamicGuideFixture.requests[index].result
          return { bubbleId, kind, text }
        }, first),
        { bubbleId: 'input', kind: 'input', text: 'Keep my draft' }
      )

      await page.evaluate((index) => window.dynamicGuideFixture.fail(index), first)
      await page.waitForFunction(() => window.dynamicGuideFixture.notices.length === 1)
      assert.equal(await inputDialog.isVisible(), true)
      assert.equal(await inputDialog.getByRole('textbox').inputValue(), 'Keep my draft')
      assert.equal(await requestCount(), first + 1, '失败不自动重发')
      assert.deepEqual(await page.evaluate(() => window.dynamicGuideFixture.notices[0]), {
        tone: 'error',
        title: 'tour.guideAnswerFailed',
        description: 'Guide authorization expired',
      })
      const retry = await requestAfter(() =>
        inputDialog.getByRole('button', { name: 'tour.guideInputSend', exact: true }).click()
      )
      await accept(retry, true)
      await inputDialog.waitFor({ state: 'detached' })

      const transportDialog = await show('transport', 'Transport response', { allowInput: true })
      await transportDialog.getByRole('textbox').fill('Preserved after transport failure')
      const transport = await requestAfter(() =>
        transportDialog.getByRole('button', { name: 'tour.guideNext', exact: true }).click()
      )
      await page.evaluate((index) => window.dynamicGuideFixture.reject(index), transport)
      await page.waitForFunction(() => window.dynamicGuideFixture.notices.length === 2)
      assert.equal(await transportDialog.isVisible(), true)
      assert.equal(
        await transportDialog.getByRole('textbox').inputValue(),
        'Preserved after transport failure'
      )
      assert.equal(await requestCount(), transport + 1)
      assert.equal(
        await page.evaluate(() => window.dynamicGuideFixture.notices[1].description),
        'Guide transport unavailable'
      )
      const transportRetry = await requestAfter(() =>
        transportDialog.getByRole('button', { name: 'tour.guideNext', exact: true }).click()
      )
      await accept(transportRetry, true)
      await transportDialog.waitFor({ state: 'detached' })

      const expiredDialog = await show('expired', 'Expired response', {
        options: [{ id: 'approve', label: 'Approve' }],
      })
      const expired = await requestAfter(() =>
        expiredDialog.getByRole('button', { name: 'Approve', exact: true }).dblclick()
      )
      assert.equal(await requestCount(), expired + 1)
      await accept(expired, false)
      await expiredDialog.waitFor({ state: 'detached' })
      assert.deepEqual(await page.evaluate(() => window.dynamicGuideFixture.notices[2]), {
        tone: 'warning',
        title: 'tour.guideAnswerExpired',
      })

      for (const outcome of ['accepted', 'expired', 'rejected']) {
        const oldDialog = await show(`old-${outcome}`, `Old ${outcome}`)
        const oldRequest = await requestAfter(() =>
          oldDialog.getByRole('button', { name: 'tour.guideNext', exact: true }).click()
        )
        const nextDialog = await show(`new-${outcome}`, `New ${outcome}`, { allowInput: true })
        await nextDialog.getByRole('textbox').fill(`New draft ${outcome}`)
        const nextRequest = await requestAfter(() =>
          nextDialog.getByRole('button', { name: 'tour.guideNext', exact: true }).click()
        )
        const noticesBefore = await noticeCount()
        if (outcome === 'rejected')
          await page.evaluate((index) => window.dynamicGuideFixture.reject(index), oldRequest)
        else await accept(oldRequest, outcome === 'accepted')
        await nextDialog.getByRole('button', { name: 'tour.guideNext', exact: true }).click()
        assert.equal(await requestCount(), nextRequest + 1, 'A 的完成不能释放 B 的投递准入')
        assert.equal(await nextDialog.isVisible(), true)
        assert.equal(await nextDialog.getByRole('textbox').inputValue(), `New draft ${outcome}`)
        assert.equal(await noticeCount(), noticesBefore, '旧作用域不覆盖新气泡的提示')
        await accept(nextRequest, true)
        await nextDialog.waitFor({ state: 'detached' })
      }

      for (const anchorId of ['constructor', 'toString', '__proto__', 'missing-anchor']) {
        const dialog = await show(`unknown-${anchorId}`, `Unknown ${anchorId}`, { anchorId })
        assert.equal(await dialog.evaluate((element) => element.style.left), '')
        await hide()
      }
      const anchored = await show('anchored', 'Registered anchor', { anchorId: 'sidebar-nav' })
      assert.notEqual(await anchored.evaluate((element) => element.style.left), '')
      await hide()

      const closing = await show('closing', 'End guide')
      const closingRequest = await requestAfter(() =>
        closing.getByRole('button', { name: 'tour.guideDismiss', exact: true }).click()
      )
      assert.equal(
        await page.evaluate(
          (index) => window.dynamicGuideFixture.requests[index].result.kind,
          closingRequest
        ),
        'dismiss'
      )
      await accept(closingRequest, true)
      await closing.waitFor({ state: 'detached' })

      await show('unmount', 'Unmount the owner', { anchorId: 'sidebar-nav' })
      await page.evaluate(() => window.dynamicGuideFixture.unmount())
      await page.getByRole('dialog').waitFor({ state: 'detached' })
      assert.equal(await page.evaluate(() => window.dynamicGuideFixture.listenerCount), 0)
      assert.equal(
        await page.evaluate(() => document.documentElement.hasAttribute('data-tour-stage')),
        false
      )
      await page.evaluate(() =>
        window.dynamicGuideFixture.publish({
          kind: 'show',
          bubbleId: 'late',
          bubble: { title: 'Late', body: 'Detached' },
        })
      )
      assert.equal(await page.getByRole('dialog').count(), 0)
      assert.equal((await page.evaluate(() => window.dynamicGuideFixture.notices)).length, 3)
      assert.deepEqual(errors, [])
    })
  }
)
