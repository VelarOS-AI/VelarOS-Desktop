/**
 * @test-meta
 * title: 聊天组合器提交交互
 * summary: 渲染层 · 钩子钩子：验证非队列发送在等待提交完成前先清空输入草稿。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const DraftInteractionsPath = resolve(
  TestDir,
  '../../../renderer/src/features/chat/hooks/useChatPageComposerSurface/useChatPageComposerDraftInteractions.ts'
)

function readDraftInteractionsSource(): string {
  return readFileSync(DraftInteractionsPath, 'utf8')
}

test('direct composer send clears the message draft before awaiting submission completion', () => {
  const source = readDraftInteractionsSource()
  const handleSendStart = source.indexOf('const handleSend = useMemoizedFn')
  assert.notEqual(handleSendStart, -1)

  const clearDraftCall = 'composerDraftLatest.current.clearMessageDraft()'
  const queuedClearIndex = source.indexOf(clearDraftCall, handleSendStart)
  assert.notEqual(queuedClearIndex, -1)

  const queueBranchReturnIndex = source.indexOf('return', queuedClearIndex)
  assert.notEqual(queueBranchReturnIndex, -1)

  const directSubmitIndex = source.indexOf(
    'const sent = await submitComposerDraft',
    queueBranchReturnIndex
  )
  assert.notEqual(directSubmitIndex, -1)

  const directClearIndex = source.indexOf(clearDraftCall, queueBranchReturnIndex)
  assert.notEqual(directClearIndex, -1)
  assert.ok(
    directClearIndex < directSubmitIndex,
    'direct send should clear the visible draft before awaiting submitComposerDraft'
  )
})
