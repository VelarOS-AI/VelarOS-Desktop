// 用途：验证烟测等待主文档初始化，不用固定延迟掩盖 preload 竞态。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { waitForRendererDocument } from '../../../scripts/dev/devElectronSmoke.mjs'

test('the startup probe accepts replayed lifecycle events only for the main document', async () => {
  const calls = []
  let listener
  let settled = false
  const client = {
    on(name, handler) {
      assert.equal(name, 'Page.lifecycleEvent')
      listener = handler
    },
    async send(name) {
      calls.push(name)
      if (name === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main' } } }
      if (name === 'Page.setLifecycleEventsEnabled') {
        listener({ params: { frameId: 'child', name: 'DOMContentLoaded' } })
        listener({ params: { frameId: 'main', name: 'commit' } })
        await Promise.resolve()
        assert.equal(settled, false)
        listener({ params: { frameId: 'main', name: 'DOMContentLoaded' } })
      }
      return {}
    },
  }
  await waitForRendererDocument(client, 1000).then(() => {
    settled = true
  })
  assert.deepEqual(calls, ['Page.enable', 'Page.getFrameTree', 'Page.setLifecycleEventsEnabled'])
  assert.equal(settled, true)
})

test('a document that never initializes fails the probe', async () => {
  const client = {
    on() {},
    async send(name) {
      return name === 'Page.getFrameTree' ? { frameTree: { frame: { id: 'main' } } } : {}
    },
  }
  await assert.rejects(waitForRendererDocument(client, 10), /document initialization/)
})
