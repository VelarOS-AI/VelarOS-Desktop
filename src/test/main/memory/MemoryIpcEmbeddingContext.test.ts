/**
 * @test-meta
 * title: 记忆 IPC 嵌入上下文
 * summary: 主进程 · 记忆：验证问答记忆入口为手动和回答链路设置正确的 embedding 权限。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { MemoryIpc } from '../../../main/memory/Ipc'
import { embeddingChatProviderContext } from '../../../main/memory/EmbeddingChatProviderContext'

test('manual chat QA memory trigger runs in manual embedding context', async () => {
  const ipc = new MemoryIpc({} as any)

  await (ipc as any).runWithManualEmbeddingForTrigger('manual', async () => {
    assert.equal(embeddingChatProviderContext.isManualEmbeddingAllowed(), true)
    assert.equal(embeddingChatProviderContext.isAnswerEmbeddingAllowed(), false)
  })

  assert.equal(embeddingChatProviderContext.isManualEmbeddingAllowed(), false)
  assert.equal(embeddingChatProviderContext.isAnswerEmbeddingAllowed(), false)
})

test('model chat QA memory trigger runs in answer embedding context', async () => {
  const ipc = new MemoryIpc({} as any)

  await (ipc as any).runWithManualEmbeddingForTrigger('model', async () => {
    assert.equal(embeddingChatProviderContext.isManualEmbeddingAllowed(), false)
    assert.equal(embeddingChatProviderContext.isAnswerEmbeddingAllowed(), true)
  })

  assert.equal(embeddingChatProviderContext.isManualEmbeddingAllowed(), false)
  assert.equal(embeddingChatProviderContext.isAnswerEmbeddingAllowed(), false)
})
