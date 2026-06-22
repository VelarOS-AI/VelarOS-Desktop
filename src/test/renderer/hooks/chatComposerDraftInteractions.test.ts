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
const CheckpointPromptRestorePath = resolve(
  TestDir,
  '../../../renderer/src/features/chat/hooks/useChatPageComposerSurface/useChatPageComposerCheckpointPromptRestore.ts'
)

function readDraftInteractionsSource(): string {
  return readFileSync(DraftInteractionsPath, 'utf8')
}

function readCheckpointPromptRestoreSource(): string {
  return readFileSync(CheckpointPromptRestorePath, 'utf8')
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

test('checkpoint travel no longer copies the checkpoint title prompt back into the composer', () => {
  const source = readCheckpointPromptRestoreSource()

  assert.equal(
    source.includes('restoreMessageToInput'),
    false,
    'checkpoint travel should not restore a prompt into the visible composer draft'
  )
  assert.equal(
    source.includes('resolveCheckpointComposerUserMessage'),
    false,
    'checkpoint travel should not derive a user prompt from the checkpoint label boundary'
  )
})

test('checkpoint travel draft clearing is scoped to the active workspace context', () => {
  const source = readCheckpointPromptRestoreSource()

  assert.match(source, /activeWorkspaceContextId/u)
  assert.match(
    source,
    /buildCheckpointTravelToken\(currentSession,\s*activeCheckpointId\)/u
  )
  assert.match(
    source,
    /currentSession\.activeWorkspaceContextId[\s\S]*currentSession\.id/u
  )
})
