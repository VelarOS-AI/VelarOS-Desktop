/**
 * @test-meta
 * title: Kernel Tool Output Store
 * summary: 主进程 · 智能体：验证工具完整输出入库并生成模型侧投影。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  ContextPayloadKernelToolOutputStore,
  InMemoryContextPayloadStore,
  InMemoryKernelToolOutputStore,
} from '@velaros/agent-runtime'

test('InMemoryKernelToolOutputStore stores full oversized output and returns a bounded projection', () => {
  const store = new InMemoryKernelToolOutputStore({ projectionChars: 8 })
  const result = store.project({
    sessionId: 'session-1',
    toolCallId: 'tool-1',
    toolName: 'read_file',
    output: '0123456789abcdef',
  })

  assert.notEqual(result.output, '0123456789abcdef')
  assert.equal(result.stored?.chars, 16)
  assert.equal(store.get(result.stored!.outputId)?.output, '0123456789abcdef')
  assert.deepEqual(result.output, {
    __kernelRef: 'tool-output',
    outputId: result.stored!.outputId,
    toolCallId: 'tool-1',
    toolName: 'read_file',
    chars: 16,
    preview: '012...ef',
  })
})

test('InMemoryKernelToolOutputStore clips projections on Unicode character boundaries', () => {
  const store = new InMemoryKernelToolOutputStore({ projectionChars: 5 })
  const result = store.project({
    sessionId: 'session-1',
    toolCallId: 'tool-emoji',
    toolName: 'bash',
    output: `${'😀'.repeat(8)}tail`,
  })

  const preview = (result.output as { preview: string }).preview
  const unpairedSurrogatePattern =
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u

  assert.doesNotMatch(preview, unpairedSurrogatePattern)
  assert.match(preview, /\.\.\./)
})

test('InMemoryKernelToolOutputStore leaves small output inline', () => {
  const store = new InMemoryKernelToolOutputStore({ projectionChars: 32 })
  const result = store.project({
    sessionId: 'session-1',
    toolCallId: 'tool-1',
    toolName: 'read_file',
    output: { ok: true },
  })

  assert.deepEqual(result.output, { ok: true })
  assert.equal(result.stored, null)
})

test('InMemoryKernelToolOutputStore falls back from invalid projection limits', () => {
  const store = new InMemoryKernelToolOutputStore({ projectionChars: Number.NaN })
  const result = store.project({
    sessionId: 'session-1',
    toolCallId: 'tool-1',
    toolName: 'read_file',
    output: 'still small under the default projection budget',
  })

  assert.equal(result.output, 'still small under the default projection budget')
  assert.equal(result.stored, null)
})

test('ContextPayloadKernelToolOutputStore persists oversized output through the context payload store', async () => {
  const payloadStore = new InMemoryContextPayloadStore()
  const store = new ContextPayloadKernelToolOutputStore(payloadStore, {
    projectionChars: 5,
  })
  const output = 'abcdefghijklmnopqrstuvwxyz'

  const first = await store.project({
    sessionId: 'session-1',
    toolCallId: 'tool-1',
    toolName: 'read_file',
    output,
  })

  assert.notEqual(first.output, output)
  assert.equal(first.stored?.output, output)
  assert.equal(first.stored?.serialized, output)
  assert.equal(first.stored?.outputId, first.stored?.payloadRef)
  assert.deepEqual(first.output, {
    __kernelRef: 'tool-output',
    outputId: first.stored!.outputId,
    payloadRef: first.stored!.payloadRef,
    hash: first.stored!.hash,
    toolCallId: 'tool-1',
    toolName: 'read_file',
    chars: 26,
    preview: 'a...z',
    retrieval: {
      tool: 'recall_context',
      args: {
        ref: first.stored!.payloadRef,
        refKind: 'payload-ref',
        reason: 'need full read_file tool output',
      },
    },
  })
  assert.deepEqual(
    (await payloadStore.listForSession('session-1')).map((record) => ({
      payloadRef: record.payloadRef,
      toolCallId: record.toolCallId,
      serializedResult: record.serializedResult,
    })),
    [
      {
        payloadRef: first.stored!.payloadRef,
        toolCallId: 'tool-1',
        serializedResult: output,
      },
    ]
  )

  const reloaded = new ContextPayloadKernelToolOutputStore(payloadStore, {
    projectionChars: 5,
  })
  const second = await reloaded.project({
    sessionId: 'session-1',
    toolCallId: 'tool-2',
    toolName: 'read_file',
    output,
  })

  assert.equal(second.stored?.outputId, first.stored?.outputId)
  assert.deepEqual(second.output, {
    __kernelRef: 'tool-output',
    outputId: first.stored!.outputId,
    payloadRef: first.stored!.payloadRef,
    hash: first.stored!.hash,
    toolCallId: 'tool-2',
    toolName: 'read_file',
    chars: 26,
    preview: 'a...z',
    sameAsToolCallId: 'tool-1',
    retrieval: {
      tool: 'recall_context',
      args: {
        ref: first.stored!.payloadRef,
        refKind: 'payload-ref',
        reason: 'need full read_file tool output',
      },
    },
  })
  assert.equal((await payloadStore.listForSession('session-1')).length, 1)
})
