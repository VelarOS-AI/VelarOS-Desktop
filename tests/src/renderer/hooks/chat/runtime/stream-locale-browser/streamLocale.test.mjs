// 用途：真实流 hook 重绘不能把已接收正文留在旧起搏器，错误在应用时读当前语言。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withRendererBrowser } from '../../../../fixtures/rendererBrowser.mjs'

const fixturePath = '/tests/src/renderer/hooks/chat/runtime/stream-locale-browser/index.html'
const boundaryModules = {
  '@/ipc': `
    export const rendererIpcAvailable = true
    export const rendererHostPlatform = 'other'
    export function resolveDroppedFilePath() { throw Error('Unexpected file drop') }
    export const rendererIpc = {
      chat: new Proxy({}, { get: (_, method) => (...args) => window.streamLocaleProof.ipc[method](...args) }),
    }`,
}

test('locale rerenders keep one stream order owner and current-API flush persists its complete backlog', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser({ fixturePath, boundaryModules }, async ({ page, url, errors }) => {
    await page.addInitScript(() => {
      let nextId = 0
      const frames = new Map()
      window.requestAnimationFrame = (callback) => {
        const id = ++nextId
        frames.set(id, callback)
        return id
      }
      window.cancelAnimationFrame = (id) => frames.delete(id)
      window.pausedStreamFrames = { count: () => frames.size }
    })
    await page.goto(url)
    const wait = (predicate, argument) => page.waitForFunction(predicate, argument, { polling: 10 })
    await wait(() => !!window.streamLocaleProof)
    const call = (method, ...args) =>
      page.evaluate(({ method, args }) => window.streamLocaleProof[method](...args), {
        method,
        args,
      })
    const snapshot = () => call('snapshot')

    await call('mount')
    await wait(() => window.streamLocaleProof.snapshot().listeners === 1)
    const before = await snapshot()
    const answer = 'The accepted answer stays ahead of the later script card. '.repeat(40)
    await call('text', answer)
    assert.equal((await snapshot()).blocks.length, 0, 'the real frame queue is paused')
    assert.ok((await snapshot()).frames > 0)
    await call('setLocale', 'en-US')
    assert.equal((await snapshot()).subscriptions, before.subscriptions)
    await call('finish')
    await call('flush')
    const finished = await snapshot()
    assert.deepEqual(
      finished.blocks.map((block) => block.type),
      ['text', 'script-execution']
    )
    assert.equal(finished.blocks[0].text, answer)
    assert.equal(finished.blocks[0].preview, undefined)
    assert.equal(finished.status, 'completed')
    assert.equal(finished.isStreaming, false)
    assert.deepEqual(finished.checkpoint, { version: 1, sequence: 4, appliedSequences: [] })
    assert.deepEqual(finished.persistedCheckpoint, finished.checkpoint)
    assert.equal(finished.frames, 0)

    await call('mount')
    await wait(() => window.streamLocaleProof.snapshot().listeners === 1)
    await call('text', 'Accepted text before the error')
    await call('setLocale', 'en-US')
    await call('fail')
    const failed = await snapshot()
    assert.equal(failed.blocks[0].text, 'Accepted text before the error')
    assert.equal(failed.lastError, 'The conversation is still starting. Try again shortly.')
    assert.equal(failed.status, 'failed')
    assert.deepEqual(failed.checkpoint, { version: 1, sequence: 2, appliedSequences: [] })
    assert.deepEqual(failed.persistedCheckpoint, failed.checkpoint)
    assert.equal(failed.frames, 0)
    assert.deepEqual(failed.unhandled, [])
    await call('unmount')
    const closed = await snapshot()
    assert.equal(closed.listeners, 0)
    assert.equal(closed.subscriptions, closed.unsubscriptions)
    assert.deepEqual(errors, [])
  })
})
