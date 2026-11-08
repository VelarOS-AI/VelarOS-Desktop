// 用途：真实 Chromium/xterm 输入不会被首个失败毒化，释放与输出补读守住真实生命周期。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/features/chat/surfaces/console-browser/index.html'
const boundaryModules = {
  '@/ipc': `export const rendererIpc = { chat: {
    readConsoleOutput: input => window.consoleProof.request('read', input),
    writeConsoleInput: input => window.consoleProof.request('write', input),
    resizeConsole: input => window.consoleProof.request('resize', input),
  } };`,
  '@/contexts/GlobalMessageContext':
    'export function useGlobalMessage() { return window.consoleProof.message }',
  '@/i18n/core/I18nContext':
    'export function useI18n() { return { locale: "en-US", t: window.consoleProof.translate } }',
}

test(
  'real xterm preserves serial input after failures and does not publish after terminal release',
  { timeout: 60000 },
  async () => {
    await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
      await page.goto(url)
      await page.waitForFunction(() => !!window.consoleProof)
      const proof = (method, value) =>
        page.evaluate(({ method, value }) => window.consoleProof[method](value), { method, value })
      const snapshot = () => proof('snapshot')
      const complete = (index, value) =>
        page.evaluate(({ index, value }) => window.consoleProof.complete(index, value), {
          index,
          value,
        })
      const calls = (state, kind, taskId) =>
        state.requests.flatMap((request, index) =>
          request.kind === kind && request.input.taskId === taskId ? [{ ...request, index }] : []
        )
      const call = async (kind, taskId, number = 0) => {
        await page.waitForFunction(
          ({ kind, taskId, number }) =>
            window.consoleProof
              .snapshot()
              .requests.filter(
                (request) => request.kind === kind && request.input.taskId === taskId
              ).length > number,
          { kind, taskId, number }
        )
        return calls(await snapshot(), kind, taskId)[number]
      }
      const mount = async (taskId) => {
        await proof('mount', taskId)
        await page.waitForFunction(() => window.consoleProof.snapshot().opened)
        return call('read', taskId)
      }

      const initial = await mount('live')
      await proof('output', { text: 'AB', cursor: 4 })
      await complete(initial.index, { text: 'AB', cursor: 4, droppedChars: 2 })
      await proof('flush')
      await proof('output', { text: 'AB', cursor: 4 })
      await proof('output', { text: 'BC', cursor: 5 })
      await proof('output', { text: 'F', cursor: 8 })
      const gap = await call('read', 'live', 1)
      assert.equal(gap.input.cursor, 5)
      await proof('output', { text: 'G', cursor: 9 })
      await complete(gap.index, { text: 'DEF', cursor: 8 })
      await proof('output', { text: 'G', cursor: 9 })
      await proof('output', { text: 'H', cursor: 10 })
      await proof('flush')
      let state = await snapshot()
      assert.equal(state.texts.live, 'commandConsole.outputDropped 2\nABCDEFGH')

      await proof('input', ['a', 'b', 'c', 'd', 'e', 'f'])
      const first = await call('write', 'live')
      assert.deepEqual(
        calls(await snapshot(), 'write', 'live').map((request) => request.input.text),
        ['a']
      )
      await complete(first.index, { reject: 'first write rejected' })
      const second = await call('write', 'live', 1)
      await complete(second.index, { failure: 'second write failed' })
      const third = await call('write', 'live', 2)
      await complete(third.index, {
        accepted: false,
        status: 'running',
        message: 'still preparing',
      })
      const fourth = await call('write', 'live', 3)
      await complete(fourth.index, { accepted: false, status: 'exited', message: 'console closed' })
      const fifth = await call('write', 'live', 4)
      await complete(fifth.index)
      const sixth = await call('write', 'live', 5)
      await complete(sixth.index)
      await proof('input', ['g'])
      const seventh = await call('write', 'live', 6)
      await complete(seventh.index)
      state = await snapshot()
      const writes = calls(state, 'write', 'live')
      assert.deepEqual(
        writes.map((request) => request.input.text),
        ['a', 'b', 'c', 'd', 'e', 'f', 'g']
      )
      assert.ok(
        writes.every(
          (request) => request.input.sessionId === 'session' && request.input.submit === false
        )
      )
      assert.deepEqual(
        state.feedback
          .filter((notice) => notice.kind === 'error')
          .map((notice) => [notice.title, notice.description]),
        [
          ['commandConsole.commandFailed', 'first write rejected'],
          ['commandConsole.commandFailed', 'second write failed'],
        ]
      )
      assert.deepEqual(
        state.feedback
          .filter((notice) => notice.kind === 'open')
          .map((notice) => [notice.title, notice.description, notice.tone]),
        [
          ['commandConsole.inputPending', 'still preparing', 'warning'],
          ['commandConsole.inputClosed', 'console closed', 'warning'],
        ]
      )
      assert.deepEqual(
        state.initialCallbacks,
        [],
        'feedback must come from the mounted real React terminal callbacks'
      )

      await proof('resize', 'reject')
      await proof('resize', 'failure')
      await page.waitForFunction(
        () =>
          window.consoleProof
            .snapshot()
            .logs.filter((record) => record.message === 'Failed to resize console').length >= 2
      )
      const failingRead = await mount('output-errors')
      await complete(failingRead.index, { reject: 'output transport failed' })
      await proof('flush')
      await proof('output', { text: 'Z', cursor: 1 })
      await proof('output', { text: '4', cursor: 4 })
      const failingResult = await call('read', 'output-errors', 1)
      await complete(failingResult.index, { failure: 'output result failed' })
      await proof('flush')
      state = await snapshot()
      assert.equal(
        state.texts['output-errors'].split('commandConsole.outputUnavailable').length - 1,
        1
      )
      assert.ok(
        state.logs.filter((record) => record.message === 'Failed to read console output').length >=
          2
      )

      for (const outcome of ['reject', 'refused']) {
        const taskId = `closed-${outcome}`
        const pendingRead = await mount(taskId)
        await proof('input', ['first', 'never-second', 'never-third'])
        const pendingWrite = await call('write', taskId)
        await proof('output', { text: 'queued output', cursor: 13 })
        const before = await snapshot()
        await proof('close')
        await complete(
          pendingWrite.index,
          outcome === 'reject'
            ? { reject: 'closed write failed' }
            : { accepted: false, status: 'exited', message: 'too late' }
        )
        const lateRead = 'queued output / late read'
        await complete(pendingRead.index, { text: lateRead, cursor: lateRead.length })
        const afterRelease = 'post-release output'
        await proof('output', {
          taskId,
          text: afterRelease,
          cursor: lateRead.length + afterRelease.length,
        })
        await page.evaluate(() => Promise.resolve())
        state = await snapshot()
        assert.equal(
          calls(state, 'write', taskId).length,
          1,
          'queued keys are not retried or sent after release'
        )
        assert.equal(
          state.texts[taskId],
          before.texts[taskId],
          'pending read and queued/live output cannot write the disposed terminal'
        )
        assert.deepEqual(
          state.feedback,
          before.feedback,
          'disposed callbacks cannot surface a new error or refusal'
        )
      }
      await proof('dispose')
      assert.deepEqual(errors, [])
    })
  }
)
