import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ScriptExecutionBlock, TextBlock } from '@velaros/ipc/protocol'

import { projectProductConversationMessageForUi } from '@/runtime/conversation/projectProductConversationForUi'
import { projectScriptExecutionBlockForUi } from '@/runtime/conversation/scriptExecutionProjection'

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
  changes: Partial<ScriptExecutionBlock> = {}
): ScriptExecutionBlock => ({
  type: 'script-execution',
  id: `conversation:script:run:${turnId}:${source.length}`,
  turnId,
  status: 'succeeded',
  source,
  sourceTruncated: false,
  calls: [call('velaros:shell')],
  error: null,
  ...changes,
})
const text = (turnId: string, value: string): TextBlock => ({ type: 'text', text: value, turnId })

void test('every card, execute or observe, takes its title from the first comment of its own script', () => {
  const observe = script('turn-1', '// 每回合查看根目录文件\nawait shell.run()', {
    kind: 'observe',
  })
  const execute = script('turn-1', '\n  // 查询当前系统时间\nawait shell.run()')
  assert.equal(projectScriptExecutionBlockForUi(observe).title, '每回合查看根目录文件')
  assert.equal(projectScriptExecutionBlockForUi(execute).title, '查询当前系统时间')
})

void test('the turn narration stays in the text instead of moving into a card title', () => {
  const narration = text('turn-1', '我会先登记观察，然后读取当前系统时间。')
  const message = projectProductConversationMessageForUi({
    id: 'conversation:run:run-1',
    role: 'assistant',
    timestamp: 1,
    blocks: [narration, script('turn-1', '// 查询当前系统时间\nawait shell.run()')],
  })
  assert.deepEqual(
    message.blocks.map((block) => (block.type === 'script-execution' ? block.title : block.type)),
    ['text', '查询当前系统时间']
  )
})

void test('a script without a leading comment leaves the title to the interface; old blocks read as execute', () => {
  const projected = projectScriptExecutionBlockForUi(
    script('turn-2', 'await shell.run() // 行尾注释不算')
  )
  assert.equal(projected.title, '')
  assert.equal(projected.error, undefined)
  // 升级前存下的块没有 kind 与耗时
  assert.equal(projected.kind, 'execute')
  assert.equal(projected.durationMs, null)
  assert.equal(
    projectScriptExecutionBlockForUi(script('turn-2', '', { kind: 'observe', durationMs: 42 }))
      .durationMs,
    42
  )
})
