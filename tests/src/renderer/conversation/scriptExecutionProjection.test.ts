import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ScriptExecutionBlock, TextBlock } from '@velaros/ipc/protocol'

import {
  foldScriptNarrations,
  projectScriptExecutionBlockForUi,
} from '@/runtime/conversation/scriptExecutionProjection'

const call = (module: string) => ({
  module,
  operation: 'run',
  status: 'succeeded' as const,
  effect: 'none' as const,
  input: '{}',
  output: '{}',
  inputTruncated: false,
  outputTruncated: false,
})
const script = (
  turnId: string,
  source = '',
  calls = [call('velaros:shell')]
): ScriptExecutionBlock => ({
  type: 'script-execution',
  id: `conversation:script:run:${turnId}:${source.length}`,
  turnId,
  status: 'succeeded',
  source,
  sourceTruncated: false,
  calls,
  error: null,
})
const text = (turnId: string, value: string): TextBlock => ({ type: 'text', text: value, turnId })

void test('a short narration becomes the title of the first card of its turn and leaves the text', () => {
  const narration = text('turn-1', '先查一下 `velaros:shell` 的正确导出名称。')
  const first = script('turn-1', '// 列出模块\nawait modules.list()')
  const second = script('turn-1', '// 读取用法\nawait modules.describe()')
  const { folded, narrations } = foldScriptNarrations([narration, first, second])
  assert.equal(folded.has(narration), true)
  assert.equal(narrations.get(first), '先查一下 velaros:shell 的正确导出名称。')
  assert.equal(narrations.has(second), false)
  assert.equal(projectScriptExecutionBlockForUi(second).title, '读取用法')
})

void test('a long or multi-paragraph narration stays visible and the card falls back to its comment', () => {
  const narration = text('turn-1', '第一段说明。\n\n第二段继续解释为什么要这么做。')
  const block = script('turn-1', '// 查系统版本\nawait shell.run()')
  const { folded, narrations } = foldScriptNarrations([narration, block])
  assert.equal(folded.size, 0)
  assert.equal(projectScriptExecutionBlockForUi(block, narrations.get(block)).title, '查系统版本')
})

void test('cards without narration or comment leave the title to the interface and list modules once', () => {
  const block = script('turn-2', 'await shell.run()', [
    call('velaros:shell'),
    call('velaros:project'),
    call('velaros:shell'),
  ])
  const projected = projectScriptExecutionBlockForUi(block)
  assert.equal(projected.title, '')
  assert.deepEqual(projected.modules, ['velaros:shell', 'velaros:project'])
  assert.equal(projected.error, undefined)
})

void test('a narration written twice around the script appears once in the title', () => {
  const line = '我先查看当前可用的交互能力。'
  const narration = text('turn-1', `${line}  \n${line}  \n`)
  const block = script('turn-1', 'await modules.list()')
  const { narrations } = foldScriptNarrations([narration, block])
  assert.equal(narrations.get(block), line)
})
