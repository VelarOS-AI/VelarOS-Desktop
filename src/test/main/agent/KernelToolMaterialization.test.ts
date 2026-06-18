/**
 * @test-meta
 * title: Kernel Tool Materialization
 * summary: 主进程 · 智能体：验证工具结果 materializer 同时产出显示面与模型面。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  ContextPayloadKernelToolOutputStore,
  InMemoryContextPayloadStore,
  KernelToolResultMaterializer,
} from '@velaros/agent-runtime'

test('KernelToolResultMaterializer keeps display output full while projecting model output', async () => {
  const outputStore = new ContextPayloadKernelToolOutputStore(new InMemoryContextPayloadStore(), {
    projectionChars: 6,
  })
  const materializer = new KernelToolResultMaterializer({ outputStore })

  const materialized = await materializer.materialize({
    sessionId: 'session-1',
    toolCallId: 'tool-1',
    toolName: 'read_file',
    args: { path: 'big.txt' },
    result: 'abcdefghijklmnopqrstuvwxyz',
  })

  assert.equal(materialized.displayResult, 'abcdefghijklmnopqrstuvwxyz')
  assert.deepEqual(materialized.modelResult, {
    __kernelRef: 'tool-output',
    outputId: materialized.storedOutput!.outputId,
    payloadRef: materialized.storedOutput!.payloadRef,
    hash: materialized.storedOutput!.hash,
    toolCallId: 'tool-1',
    toolName: 'read_file',
    chars: 26,
    preview: 'ab...z',
    retrieval: {
      tool: 'recall_context',
      args: {
        ref: materialized.storedOutput!.payloadRef,
        refKind: 'payload-ref',
        reason: 'need full read_file tool output',
      },
    },
  })
  assert.deepEqual(materialized.effects, {})
  assert.deepEqual(materialized.notices, [])
})

test('KernelToolResultMaterializer stores oversized error output while keeping display output full', async () => {
  const payloadStore = new InMemoryContextPayloadStore()
  const outputStore = new ContextPayloadKernelToolOutputStore(payloadStore, {
    projectionChars: 10,
  })
  const materializer = new KernelToolResultMaterializer({ outputStore })
  const errorResult = {
    error: 'tool_execution_failed',
    reason: `permission denied ${'权限不足'.repeat(500)}`,
    toolName: 'bash',
  }

  const materialized = await materializer.materialize({
    sessionId: 'session-1',
    toolCallId: 'tool-error',
    toolName: 'bash',
    args: { command: 'rm protected' },
    result: errorResult,
    error: 'permission denied',
  })
  const modelResult = materialized.modelResult as {
    __kernelRef?: string
    outputId?: string
    payloadRef?: string
    hash?: string
    toolCallId?: string
    toolName?: string
    chars?: number
    preview?: string
  }

  assert.deepEqual(materialized.displayResult, errorResult)
  assert.equal(modelResult.__kernelRef, 'tool-output')
  assert.equal(modelResult.outputId, materialized.storedOutput!.outputId)
  assert.equal(modelResult.payloadRef, materialized.storedOutput!.payloadRef)
  assert.equal(modelResult.hash, materialized.storedOutput!.hash)
  assert.equal(modelResult.toolCallId, 'tool-error')
  assert.equal(modelResult.toolName, 'bash')
  assert.equal(modelResult.chars, materialized.storedOutput!.chars)
  assert.match(modelResult.preview ?? '', /\.\.\./)
  assert.ok((modelResult.preview ?? '').length <= 10)
  assert.ok(JSON.stringify(materialized.modelResult).length < JSON.stringify(errorResult).length)
  assert.deepEqual(materialized.storedOutput?.output, errorResult)
  assert.deepEqual(
    (await payloadStore.listForSession('session-1')).map((record) => ({
      toolCallId: record.toolCallId,
      toolName: record.toolName,
      serializedResult: record.serializedResult,
    })),
    [
      {
        toolCallId: 'tool-error',
        toolName: 'bash',
        serializedResult: JSON.stringify(errorResult),
      },
    ]
  )
})

test('KernelToolResultMaterializer strips notices from display and model results', async () => {
  const materializer = new KernelToolResultMaterializer()

  const materialized = await materializer.materialize({
    sessionId: 'session-1',
    toolCallId: 'tool-1',
    toolName: 'show_user_action_cards',
    args: {},
    result: {
      ok: true,
      userActionCards: [{ id: 'card-1', blocking: false }],
    },
  })

  assert.deepEqual(materialized.displayResult, { ok: true })
  assert.deepEqual(materialized.modelResult, { ok: true })
  assert.equal(materialized.notices.length, 1)
})
