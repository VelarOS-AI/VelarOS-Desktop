// 用途：IPC 查询失败保留已知等待事实；只有确认请求不存在才能过期交互卡。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/hooks/chat/runtime/browser/index.html'
const boundaryModules = {
  '@/ipc':
    'export const rendererIpc = { chat: { hasPendingExecutionInteraction: (...args) => window.interactionRecovery.ipc.chat.hasPendingExecutionInteraction(...args), answerInteraction: (...args) => window.interactionRecovery.ipc.chat.answerInteraction(...args), loadStartupSessionState: (...args) => window.interactionRecovery.ipc.chat.loadStartupSessionState(...args), loadAllSessionStates: (...args) => window.interactionRecovery.ipc.chat.loadAllSessionStates(...args) } }',
  '@/contexts/GlobalMessageContext':
    'export function useGlobalMessage() { return window.interactionRecovery.message }',
}
async function settled(page, label) {
  await page.waitForFunction(
    (label) => window.interactionRecovery.snapshot().operations[label]?.status === 'fulfilled',
    label
  )
  return page.evaluate(
    (label) => window.interactionRecovery.snapshot().operations[label].value,
    label
  )
}
function pending(value) {
  assert.equal(value.status, 'awaiting-input')
  assert.equal(value.question, 'Which value?')
  assert.deepEqual(value.cards, [
    { id: 'question', status: 'pending' },
    { id: 'confirmation', status: 'pending' },
  ])
}

test(
  'query failures retain cards during restore and answering, without reverting a newer runtime',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.interactionRecovery?.mount)
      for (const kind of ['confirmation', 'input']) {
        const label = `failed-${kind}`
        await page.evaluate(
          ({ label, kind }) => window.interactionRecovery.reconcile(label, `reject-${kind}`),
          { label, kind }
        )
        const result = await settled(page, label)
        assert.equal(result.same, true)
        pending(result)
      }
      for (const kind of ['startup', 'all']) {
        const label = `disk-${kind}`
        await page.evaluate(
          ({ label, kind }) => window.interactionRecovery.load(label, kind, 'reject-input'),
          { label, kind }
        )
        pending(await settled(page, label))
      }
      assert.equal(
        await page.evaluate(() => window.interactionRecovery.snapshot().reports.length),
        4
      )
      await page.evaluate(() => window.interactionRecovery.reconcile('none', 'none'))
      const absent = await settled(page, 'none')
      assert.equal(absent.status, 'idle')
      assert.deepEqual(absent.cards, [
        { id: 'question', status: 'expired' },
        { id: 'confirmation', status: 'expired' },
      ])
      await page.evaluate(() => window.interactionRecovery.reconcile('pending', 'pending'))
      const present = await settled(page, 'pending')
      assert.equal(present.status, 'awaiting-input')
      assert.deepEqual(present.cards, [
        { id: 'question', status: 'pending' },
        { id: 'confirmation', status: 'expired' },
      ])

      await page.evaluate(() => {
        window.interactionRecovery.mount('reject-input')
        window.interactionRecovery.answer('answer-failed-query')
      })
      await settled(page, 'answer-failed-query')
      const restored = await page.evaluate(() => window.interactionRecovery.snapshot())
      pending(restored.session)
      assert.equal(restored.session.isStreaming, false)
      assert.deepEqual(restored.streams, [true, false])
      assert.deepEqual(restored.failures, [])
      assert.equal(restored.notices.length, 1)
      assert.match(restored.notices[0].description, /input query unavailable/)

      await page.evaluate(() => {
        window.interactionRecovery.mount('held-input')
        window.interactionRecovery.answer('late-query')
      })
      await page.waitForFunction(() => window.interactionRecovery.snapshot().queryWaiting)
      await page.evaluate(() => {
        window.interactionRecovery.advance()
        window.interactionRecovery.releaseQuery()
      })
      await settled(page, 'late-query')
      const newer = await page.evaluate(() => window.interactionRecovery.snapshot())
      assert.equal(newer.session.status, 'running')
      assert.equal(newer.session.startedAt, 2)
      assert.equal(newer.session.isStreaming, true)
      assert.deepEqual(newer.streams, [true, false, true])
      assert.deepEqual(newer.failures, [])
      assert.deepEqual(errors, [])
    })
  }
)

test(
  'answer and reconciliation failures use the locale current at notification time',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.interactionRecovery?.mount)
      for (const phase of ['answer', 'query']) {
        await page.evaluate((phase) => {
          window.interactionRecovery.mount(`localized-${phase}`)
          window.interactionRecovery.setLocale('zh-CN')
          window.interactionRecovery.answer(`localized-${phase}`)
        }, phase)
        await page.waitForFunction(
          (phase) => window.interactionRecovery.snapshot().waiting === phase,
          phase
        )
        await page.evaluate((phase) => {
          window.interactionRecovery.setLocale('en-US')
          if (phase === 'answer') window.interactionRecovery.releaseAnswer()
          else window.interactionRecovery.releaseQuery()
        }, phase)
        await settled(page, `localized-${phase}`)
        const state = await page.evaluate(() => window.interactionRecovery.snapshot())
        pending(state.session)
        assert.equal(state.session.isStreaming, false)
        assert.equal(
          state.notices.at(-1).title,
          'Could not load conversations. Automatic saving is paused. Restart after fixing the error.'
        )
        assert.equal(
          state.notices.at(-1).description,
          'The conversation is still starting. Try again shortly.'
        )
        assert.deepEqual(state.failures, [])
      }
      assert.deepEqual(errors, [])
    })
  }
)
