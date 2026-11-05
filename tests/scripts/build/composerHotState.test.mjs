import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

import ts from 'typescript'

test('组合器热更新保留最新偏好、草稿和会话隔离', async () => {
  const source = await readFile(
    'src/renderer/src/hooks/chat/composer/useChatComposerDraftState.ts',
    'utf8'
  )
  const start = source.indexOf('const composerHotData =')
  const end = source.indexOf('const composerDraftListeners', start)
  assert.ok(start >= 0 && end > start)
  const code = ts.transpile(source.slice(start, end).replaceAll('import.meta.hot', 'hot'), {
    target: ts.ScriptTarget.ES2022,
  })
  const load = new Function(
    'hot',
    `${code}; return { get: () => composerDraftsByScopeCache, set: (value) => { composerDraftsByScopeCache = value } }`
  )
  const data = {}
  let dispose
  const first = load({
    data,
    dispose: (callback) => {
      dispose = callback
    },
  })
  const latest = {
    a: { thinkingDepth: 'high', input: '未发送草稿' },
    b: { thinkingDepth: 'low', input: '' },
  }
  first.set(latest)
  dispose(data)
  const second = load({
    data,
    dispose: (callback) => {
      dispose = callback
    },
  })
  assert.equal(second.get(), latest)
  assert.equal(second.get().a.thinkingDepth, 'high')
  assert.equal(second.get().b.thinkingDepth, 'low')
  assert.equal(second.get().a.input, '未发送草稿')
  const revised = { ...latest, a: { ...latest.a, thinkingDepth: 'high', input: '更新后的草稿' } }
  second.set(revised)
  dispose(data)
  const third = load({ data, dispose: () => {} })
  assert.equal(third.get(), revised)
  assert.equal(third.get().a.thinkingDepth, 'high')
  assert.equal(third.get().a.input, '更新后的草稿')
  assert.deepEqual(load(undefined).get(), {})
})

test('新草稿默认隐藏思考过程且不降低思考深度', async () => {
  const source = await readFile(
    'src/renderer/src/hooks/chat/composer/useChatComposerDraftState.ts',
    'utf8'
  )
  const start = source.indexOf('function createEmptyComposerDraftState(')
  const end = source.indexOf('function normalizeComposerDraftSelection(', start)
  assert.ok(start >= 0 && end > start)
  const code = ts.transpile(source.slice(start, end), { target: ts.ScriptTarget.ES2022 })
  const create = new Function('isTrue', `${code}; return createEmptyComposerDraftState`)(
    (value) => value === true
  )
  assert.equal(create().showThinkingProcess, false)
  assert.equal(create().thinkingDepth, 'medium')
  const surface = await readFile(
    'src/renderer/src/features/chat/surfaces/ChatSessionPaneSurface.tsx',
    'utf8'
  )
  assert.ok(surface.includes('!!composerControl.input.thinkingVisibility?.value'))
})
