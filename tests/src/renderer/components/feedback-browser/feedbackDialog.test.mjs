// 用途：真实浏览器验证附件选择的异步归属、可重试读取失败与原始提交字节。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/components/feedback-browser/index.html'
const boundaryModules = {
  '@/i18n/core/I18nContext': 'export function useI18n() { return { t: key => key } }',
  '@/runtime/account/CloudAccountContext':
    'export function useCloudAccount() { return { submitFeedback: input => window.feedbackProof.submit(input) } }',
  '@/hooks/app/useDesktopUpdate':
    'export function useDesktopUpdateState() { return { currentVersion: "9.8.7" } }',
}

test(
  'feedback attachments retain only the current selection and submit its actual bytes',
  { timeout: 45_000 },
  async (t) => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.feedbackProof)
      const proof = (method, value) =>
        page.evaluate(({ method, value }) => window.feedbackProof[method](value), { method, value })
      const snapshot = () => proof('snapshot')
      const dialog = () => page.getByRole('dialog')
      const submit = () =>
        dialog().getByRole('button', { name: 'account.feedbackSubmit', exact: true })
      const selected = (name) => dialog().locator('strong').filter({ hasText: name })
      const close = () =>
        dialog().getByRole('button', { name: 'common.close', exact: true }).click()
      const reopen = () => page.locator('#open-feedback').click()
      const tick = () =>
        page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())))
      const makeFile = (name, body, options = {}) => proof('makeFile', { name, body, ...options })
      const choose = (id) => proof('choose', id)
      const finishRead = async (id, fail = false) => {
        await proof('finishRead', { id, fail })
        await tick()
      }
      const completeChoice = async (id) => {
        const read = await choose(id)
        assert.notEqual(read, null)
        await finishRead(read)
      }
      const fill = (value) => dialog().getByRole('textbox').fill(value)
      const verify = (name, check) =>
        t.test(name, async () => {
          try {
            await check()
          } catch (error) {
            process.stderr.write(`${name}\n${error.stack}\n`)
            throw error
          } finally {
            await proof('unmount')
          }
        })

      await verify(
        'new selections supersede prior reads, including ABA and invalid replacements',
        async () => {
          await proof('mount')
          await fill('current report')
          const a = await makeFile('first.zip', 'first evidence')
          const b = await makeFile('second.zip', 'second evidence')
          const first = await choose(a)
          const second = await choose(b)
          await finishRead(second)
          await selected('second.zip').waitFor()
          await finishRead(first)
          assert.equal(await selected('first.zip').count(), 0)
          assert.equal(await submit().isEnabled(), true)

          const failingOld = await choose(a)
          await completeChoice(b)
          await finishRead(failingOld, true)
          assert.equal(await selected('second.zip').count(), 1)
          assert.equal(
            await dialog().getByText('account.feedbackPackageReadFailed', { exact: true }).count(),
            0
          )

          const oldA = await choose(a)
          const oldB = await choose(b)
          const latestA = await choose(a)
          await finishRead(oldA)
          assert.equal(
            await selected('first.zip').count(),
            0,
            'the same File object does not revive an older selection'
          )
          assert.equal(await submit().isDisabled(), true)
          await finishRead(oldB, true)
          assert.equal(
            await dialog().getByText('account.feedbackPackageReadFailed', { exact: true }).count(),
            0
          )
          await finishRead(latestA)
          await selected('first.zip').waitFor()
          assert.equal((await snapshot()).inputValue, '')
          await choose(null)
          assert.equal(
            await selected('first.zip').count(),
            1,
            'cancelling the picker preserves the accepted draft'
          )

          const pending = await choose(b)
          assert.equal(await selected('first.zip').count(), 0)
          assert.equal(await submit().isDisabled(), true)
          const requestsBeforeRead = (await snapshot()).submissions.length
          await submit().evaluate((button) => button.click())
          await tick()
          assert.equal((await snapshot()).submissions.length, requestsBeforeRead)
          await finishRead(pending, true)
          await dialog().getByText('account.feedbackPackageReadFailed', { exact: true }).waitFor()
          assert.equal(await submit().isDisabled(), true)

          for (const [name, kind] of [
            ['wrong.txt', 'zip'],
            ['empty.zip', 'empty'],
            ['large.zip', 'oversize'],
          ]) {
            await completeChoice(a)
            const invalid = await makeFile(name, 'invalid metadata', { kind })
            const before = (await snapshot()).reads.length
            assert.equal(await choose(invalid), null)
            assert.equal(
              (await snapshot()).reads.length,
              before,
              'cheap validation precedes any file IO'
            )
            await dialog().getByText('account.feedbackInvalidPackage', { exact: true }).waitFor()
            assert.equal(await selected('first.zip').count(), 0)
            assert.equal(await submit().isDisabled(), true)
          }
          const badSignature = await makeFile('bad-signature.zip', '', { kind: 'signature' })
          await completeChoice(badSignature)
          await dialog().getByText('account.feedbackInvalidPackage', { exact: true }).waitFor()
          assert.equal(await submit().isDisabled(), true)
          assert.deepEqual((await snapshot()).unhandled, [])
        }
      )

      await verify(
        'closing preserves the draft while remove, reset and disposal end selection ownership',
        async () => {
          await proof('mount')
          await fill('preserved draft')
          const a = await makeFile('draft.zip', 'preserved evidence')
          const pending = await choose(a)
          await close()
          assert.equal(await dialog().count(), 0)
          await finishRead(pending)
          await reopen()
          assert.equal(await dialog().getByRole('textbox').inputValue(), 'preserved draft')
          assert.equal(await selected('draft.zip').count(), 1)
          await close()
          await reopen()
          assert.equal(await selected('draft.zip').count(), 1)

          const obsolete = await choose(a)
          const b = await makeFile('newer.zip', 'newer evidence')
          await completeChoice(b)
          await dialog()
            .getByRole('button', { name: 'account.feedbackRemovePackage', exact: true })
            .click()
          await finishRead(obsolete)
          assert.equal(await selected('draft.zip').count(), 0)
          assert.equal(await selected('newer.zip').count(), 0)
          assert.equal(await submit().isDisabled(), true)

          const stale = await choose(a)
          await completeChoice(b)
          await submit().click()
          await page.waitForFunction(() =>
            window.feedbackProof.snapshot().submissions.some((request) => !request.settled)
          )
          const submission = (await snapshot()).submissions.at(-1).id
          await proof('finishSubmission', { id: submission })
          await dialog().getByText('account.feedbackSuccessTitle', { exact: true }).waitFor()
          await close()
          await finishRead(stale)
          await reopen()
          assert.equal(await dialog().getByRole('textbox').inputValue(), '')
          assert.equal(await selected('draft.zip').count(), 0)
          assert.equal(await selected('newer.zip').count(), 0)

          const unmounted = await choose(a)
          await proof('unmount')
          await finishRead(unmounted, true)
          await proof('mount')
          assert.equal(await selected('draft.zip').count(), 0)
          assert.equal(
            await dialog().getByText('account.feedbackPackageReadFailed', { exact: true }).count(),
            0
          )
          assert.deepEqual((await snapshot()).unhandled, [])
        }
      )

      await verify(
        'submission keeps its File bytes and real pending/failure receipts',
        async () => {
          await proof('mount')
          const body = 'exact original evidence: 第一行\nsecond line'
          const file = await makeFile('actual-evidence.zip', body, { fullReadFailures: 1 })
          await completeChoice(file)
          await fill('  precise request text  ')
          const before = (await snapshot()).submissions.length
          await submit().click()
          await dialog().getByText('account.feedbackSubmitFailed', { exact: true }).waitFor()
          assert.equal(
            (await snapshot()).submissions.length,
            before,
            'full file IO failure does not send a partial package'
          )
          assert.equal(await selected('actual-evidence.zip').count(), 1)
          await submit().click()
          await page.waitForFunction(
            (count) => window.feedbackProof.snapshot().submissions.length > count,
            before
          )
          const id = (await snapshot()).submissions.at(-1).id
          const sent = await proof('inspectSubmission', id)
          assert.equal(sent.name, 'actual-evidence.zip')
          assert.equal(sent.mediaType, 'application/zip')
          assert.equal(sent.message, 'precise request text')
          assert.equal(sent.body, body)
          assert.deepEqual(sent.bytes, await proof('fileBytes', file))
          assert.equal(sent.appVersion, '9.8.7')
          assert.ok(sent.platform.length > 0)
          assert.equal(await dialog().getByRole('textbox').isDisabled(), true)
          assert.equal(
            await dialog().getByRole('button', { name: 'common.close', exact: true }).isDisabled(),
            false
          )
          await page.keyboard.press('Escape')
          assert.equal(await dialog().count(), 0, 'a pending request does not block closing')
          await proof('finishSubmission', { id, fail: true })
          await reopen()
          await dialog().getByText('account.feedbackSubmitFailed', { exact: true }).waitFor()
          assert.equal(await submit().isEnabled(), true)
          await submit().click()
          await page.waitForFunction(
            (id) => window.feedbackProof.snapshot().submissions.at(-1).id > id,
            id
          )
          const retry = (await snapshot()).submissions.at(-1).id
          await proof('finishSubmission', { id: retry })
          await dialog().getByText('account.feedbackSuccessTitle', { exact: true }).waitFor()
          await tick()
          assert.deepEqual((await snapshot()).unhandled, [])
        }
      )
      assert.deepEqual(errors, [])
    })
  }
)
