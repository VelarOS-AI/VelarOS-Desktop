/**
 * @test-meta
 * title: 定时任务 transcript 累加器
 * summary: 主进程 · scheduler：旁路 agent 事件流累积成可回放的扁平区块。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { AgentEvent } from '@velaros/core/types'

import { ScheduledTaskTranscriptRecorder } from '../../../main/scheduler/ScheduledTaskTranscriptRecorder'

test('merges consecutive text deltas into one text block', () => {
  const recorder = new ScheduledTaskTranscriptRecorder()
  recorder.handle({ type: 'text-delta', text: 'Hello' })
  recorder.handle({ type: 'text-delta', text: ' world' })
  const blocks = recorder.getBlocks()
  assert.equal(blocks.length, 1)
  assert.deepEqual(blocks[0], { kind: 'text', text: 'Hello world' })
})

test('merges reasoning deltas by id and starts a new segment on id change', () => {
  const recorder = new ScheduledTaskTranscriptRecorder()
  recorder.handle({ type: 'reasoning-delta', id: 'r1', text: 'think ' })
  recorder.handle({ type: 'reasoning-delta', id: 'r1', text: 'more' })
  recorder.handle({ type: 'reasoning-delta', id: 'r2', text: 'second' })
  const blocks = recorder.getBlocks()
  assert.equal(blocks.length, 2)
  assert.deepEqual(blocks[0], { kind: 'thinking', text: 'think more' })
  assert.deepEqual(blocks[1], { kind: 'thinking', text: 'second' })
})

test('captures tool-start then back-fills result on tool-done', () => {
  const recorder = new ScheduledTaskTranscriptRecorder()
  recorder.handle({
    type: 'tool-start',
    toolCallId: 't1',
    toolName: 'read_file',
    args: { path: 'a.ts' },
  })
  recorder.handle({ type: 'tool-done', toolCallId: 't1', result: { ok: true } })
  const blocks = recorder.getBlocks()
  assert.equal(blocks.length, 1)
  const tool = blocks[0]
  assert.equal(tool?.kind, 'tool')
  if (tool?.kind === 'tool') {
    assert.equal(tool.toolName, 'read_file')
    assert.deepEqual(tool.args, { path: 'a.ts' })
    assert.equal(tool.result, JSON.stringify({ ok: true }))
    assert.equal(tool.error, null)
  }
})

test('records tool error and separates text segments around a tool call', () => {
  const recorder = new ScheduledTaskTranscriptRecorder()
  recorder.handle({ type: 'text-delta', text: 'before' })
  recorder.handle({ type: 'tool-start', toolCallId: 't1', toolName: 'run', args: {} })
  recorder.handle({ type: 'tool-done', toolCallId: 't1', result: null, error: 'failed' })
  recorder.handle({ type: 'text-delta', text: 'after' })
  const blocks = recorder.getBlocks()
  assert.equal(blocks.length, 3)
  assert.deepEqual(blocks[0], { kind: 'text', text: 'before' })
  assert.equal(blocks[1]?.kind, 'tool')
  if (blocks[1]?.kind === 'tool') assert.equal(blocks[1].error, 'failed')
  assert.deepEqual(blocks[2], { kind: 'text', text: 'after' })
})

test('ignores unrelated events', () => {
  const recorder = new ScheduledTaskTranscriptRecorder()
  recorder.handle({ type: 'runtime', payload: { kind: 'done' } } as AgentEvent)
  recorder.handle({ type: 'tool-done', toolCallId: 'missing', result: 'x' })
  assert.equal(recorder.getBlocks().length, 0)
})
