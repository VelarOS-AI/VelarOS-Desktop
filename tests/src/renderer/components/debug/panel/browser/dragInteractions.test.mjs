// 用途：真实 Chromium 验证调试面板的指针归属、取消和卸载，并保留正常点击与键盘激活。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/components/debug/panel/browser/index.html'
const boundaryModules = {
  '@/i18n/core/I18nContext': 'export function useI18n() { return { t: key => key } }',
}

test(
  'debug panel gestures own capture and release interaction resources',
  { timeout: 30_000 },
  async (t) => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.debugDragProof)
      const proof = (method, value) =>
        page.evaluate(({ method, value }) => window.debugDragProof[method](value), {
          method,
          value,
        })
      const snapshot = () => proof('snapshot')
      const handle = () => page.getByRole('button', { name: 'debug.resizePanel', exact: true })
      const tab = () => page.locator('#debug-tab-turns')
      const scroller = () => page.locator('[role="tablist"] > div')
      const outside = () => page.locator('#outside')
      const start = async (locator) => {
        const box = await locator.boundingBox()
        assert.ok(box)
        const x = box.x + Math.min(80, box.width / 2)
        const y = box.y + box.height / 2
        await page.mouse.move(x, y)
        await page.mouse.down()
        return { x, y, pointerId: (await snapshot()).lastPointerId }
      }
      const captured = (element, pointerId) =>
        element.evaluate((target, id) => target.hasPointerCapture(id), pointerId)
      const dispatch = (element, type, gesture, pointerId = gesture.pointerId) =>
        element.dispatchEvent(type, {
          pointerId,
          pointerType: 'mouse',
          button: 0,
          buttons: type === 'pointermove' ? 1 : 0,
          clientX: gesture.x - 180,
          clientY: gesture.y,
        })
      const verify = (name, check) =>
        t.test(name, async () => {
          try {
            await check()
          } catch (error) {
            process.stderr.write(`${name}\n${error.stack}\n`)
            throw error
          } finally {
            await page.mouse.up()
            await proof('unmount')
          }
        })

      await verify(
        'resize stops on matching up, cancel, capture loss, hiding and unmount',
        async () => {
          await proof('mount')
          let gesture = await start(handle())
          assert.equal(await captured(handle(), gesture.pointerId), true)
          await dispatch(handle(), 'pointerdown', gesture, gesture.pointerId + 10)
          await dispatch(handle(), 'pointermove', gesture, gesture.pointerId + 10)
          await dispatch(handle(), 'pointerup', gesture, gesture.pointerId + 10)
          assert.deepEqual((await snapshot()).widthChanges, [])
          assert.equal(await captured(handle(), gesture.pointerId), true)
          await page.mouse.move(gesture.x - 40, gesture.y)
          assert.equal((await snapshot()).widthChanges.at(-1), 400)
          await page.mouse.up()
          assert.equal(await captured(handle(), gesture.pointerId), false)
          const before = (await snapshot()).widthChanges
          await page.mouse.move(gesture.x - 80, gesture.y)
          assert.deepEqual((await snapshot()).widthChanges, before)

          for (const boundary of ['cancel', 'lost', 'hidden', 'unmount']) {
            await proof('mount')
            gesture = await start(handle())
            const element = await handle().elementHandle()
            if (boundary === 'cancel') await dispatch(handle(), 'pointercancel', gesture)
            else if (boundary === 'lost')
              await element.evaluate(
                (target, id) => target.releasePointerCapture(id),
                gesture.pointerId
              )
            else if (boundary === 'hidden') await proof('setOpen', false)
            else await proof('unmount')
            await page.mouse.move(gesture.x - 90, gesture.y)
            await page.mouse.up()
            assert.equal(await captured(element, gesture.pointerId), false, boundary)
            assert.deepEqual((await snapshot()).widthChanges, [], boundary)
          }
          await proof('mount')
          await handle().dblclick()
          assert.equal((await snapshot()).resetCount, 1)
        }
      )

      await verify(
        'tab drag suppresses its own click and preserves mouse, keyboard and outside activation',
        async () => {
          await proof('mount')
          await tab().click()
          assert.deepEqual((await snapshot()).tabChanges, ['turns'])
          await tab().focus()
          await page.keyboard.press('Enter')
          await page.keyboard.press('Space')
          assert.deepEqual((await snapshot()).tabChanges, ['turns', 'turns', 'turns'])

          await proof('mount')
          const layout = await scroller().evaluate((element) => ({
            clientWidth: element.clientWidth,
            scrollWidth: element.scrollWidth,
            overflowX: getComputedStyle(element).overflowX,
          }))
          assert.ok(layout.scrollWidth > layout.clientWidth, JSON.stringify(layout))
          assert.equal(layout.overflowX, 'auto')
          const gesture = await start(tab())
          // 捕获原命中的 span 或 button，不把普通点击改投到标签栏容器。
          assert.equal(
            await page.evaluate(
              (id) =>
                [...document.querySelectorAll('[data-tabs] *')].some((element) =>
                  element.hasPointerCapture(id)
                ),
              gesture.pointerId
            ),
            true
          )
          await dispatch(scroller(), 'pointermove', gesture, gesture.pointerId + 10)
          await dispatch(scroller(), 'pointerup', gesture, gesture.pointerId + 10)
          assert.equal(await scroller().evaluate((element) => element.scrollLeft), 0)
          await page.mouse.move(gesture.x - 80, gesture.y)
          await page.waitForFunction(
            () => document.querySelector('[role="tablist"] > div').scrollLeft > 40
          )
          await page.mouse.up()
          assert.deepEqual((await snapshot()).tabChanges, [])
          await outside().click()
          assert.equal((await snapshot()).outsideClicks, 1)
          await tab().focus()
          await page.keyboard.press('Enter')
          await page.keyboard.press('Space')
          assert.deepEqual((await snapshot()).tabChanges, ['turns', 'turns'])
          await tab().click()
          assert.deepEqual((await snapshot()).tabChanges, ['turns', 'turns', 'turns'])
        }
      )

      await verify('cancelled and detached tab drags preserve subsequent clicks', async () => {
        for (const boundary of ['cancel', 'lost', 'unmount']) {
          await proof('mount')
          const gesture = await start(tab())
          const element = await tab().elementHandle()
          await page.mouse.move(gesture.x - 70, gesture.y)
          if (boundary === 'cancel') await dispatch(scroller(), 'pointercancel', gesture)
          else if (boundary === 'lost')
            await page.evaluate((id) => {
              for (const target of document.querySelectorAll('[data-tabs] *'))
                if (target.hasPointerCapture(id)) target.releasePointerCapture(id)
            }, gesture.pointerId)
          else await proof('unmount')
          await page.mouse.move(800, 500)
          await page.mouse.up()
          assert.equal(await captured(element, gesture.pointerId), false, boundary)
          await outside().click()
          assert.equal((await snapshot()).outsideClicks, 1, boundary)
          assert.deepEqual((await snapshot()).tabChanges, [], boundary)
          if (boundary !== 'unmount') {
            await tab().click()
            assert.deepEqual((await snapshot()).tabChanges, ['turns'], boundary)
          }
        }
        await proof('mount')
        await scroller().hover()
        await page.mouse.wheel(0, 90)
        await page.waitForFunction(
          () => document.querySelector('[role="tablist"] > div').scrollLeft > 0
        )
        assert.deepEqual((await snapshot()).tabChanges, [])
        await proof('unmount')
      })
      assert.deepEqual(errors, [])
    })
  }
)
