// 用途：等待应用主文档的当前导航，避免空白页或旧文档回放抢先启用隔离上下文。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { waitForRendererDocument } from '../../../scripts/dev/devElectronSmoke.mjs'

function fixture(frame, replay) {
  const handlers = new Map()
  const calls = []
  const emit = (name, params) => handlers.get(`Page.${name}`)?.({ params })
  const client = {
    on(name, handler) {
      handlers.set(name, handler)
    },
    async send(name) {
      calls.push(name)
      if (name === 'Page.getFrameTree') return { frameTree: { frame } }
      if (name === 'Page.setLifecycleEventsEnabled') await replay(emit)
      return {}
    },
  }
  return { client, calls, emit }
}
const main = { id: 'main', loaderId: 'current', url: 'http://localhost:5200/' }
const dom = (frameId, loaderId) => ({ frameId, loaderId, name: 'DOMContentLoaded' })

test('the startup probe accepts replayed lifecycle events only for the current application document', async () => {
  let settled = false
  const f = fixture(main, async (emit) => {
    emit('lifecycleEvent', dom('child', 'current'))
    emit('lifecycleEvent', dom('main', 'previous'))
    emit('lifecycleEvent', { frameId: 'main', loaderId: 'current', name: 'commit' })
    await Promise.resolve()
    assert.equal(settled, false)
    emit('lifecycleEvent', dom('main', 'current'))
  })
  await waitForRendererDocument(f.client, 1000).then(() => {
    settled = true
  })
  assert.deepEqual(f.calls, ['Page.enable', 'Page.getFrameTree', 'Page.setLifecycleEventsEnabled'])
  assert.equal(settled, true)
})

test('an initialized blank page must not admit Runtime before the application navigation', async () => {
  let settled = false
  const f = fixture({ ...main, url: '', loaderId: 'blank' }, async (emit) => {
    emit('lifecycleEvent', dom('main', 'blank'))
    await Promise.resolve()
    assert.equal(settled, false)
    emit('frameStartedNavigating', { frameId: 'main', url: main.url, loaderId: main.loaderId })
    emit('frameNavigated', { frame: main })
    emit('lifecycleEvent', dom('main', 'blank'))
    await Promise.resolve()
    assert.equal(settled, false)
    emit('lifecycleEvent', dom('main', 'current'))
  })
  await waitForRendererDocument(f.client, 1000).then(() => {
    settled = true
  })
  assert.equal(settled, true)
})

test('a pending application reload fences old document readiness', async () => {
  let settled = false
  const f = fixture(main, async (emit) => {
    emit('frameStartedNavigating', { frameId: 'main', url: main.url, loaderId: 'next' })
    emit('lifecycleEvent', dom('main', 'current'))
    await Promise.resolve()
    assert.equal(settled, false)
    emit('frameNavigated', { frame: { ...main, loaderId: 'next' } })
    emit('lifecycleEvent', dom('main', 'next'))
  })
  await waitForRendererDocument(f.client, 1000).then(() => {
    settled = true
  })
})

test('a document that never initializes fails the probe', async () => {
  const f = fixture(main, () => {})
  await assert.rejects(waitForRendererDocument(f.client, 10), /document initialization/)
})

test('a blank document DOMContentLoaded event alone never satisfies application readiness', async () => {
  const f = fixture({ ...main, url: '', loaderId: 'blank' }, (emit) =>
    emit('lifecycleEvent', dom('main', 'blank'))
  )
  await assert.rejects(waitForRendererDocument(f.client, 10), /document initialization/)
})

test('replayed readiness for a previous loader alone cannot release the current navigation', async () => {
  const f = fixture(main, (emit) => emit('lifecycleEvent', dom('main', 'previous')))
  await assert.rejects(waitForRendererDocument(f.client, 10), /document initialization/)
})

test('navigation observed during the frame query wins over an older snapshot', async () => {
  const f = fixture({ ...main, url: '', loaderId: 'blank' }, (emit) =>
    emit('lifecycleEvent', dom('main', 'current'))
  )
  const send = f.client.send
  f.client.send = async (name) => {
    if (name === 'Page.getFrameTree') f.emit('frameNavigated', { frame: main })
    return send(name)
  }
  await waitForRendererDocument(f.client, 1000)
})
