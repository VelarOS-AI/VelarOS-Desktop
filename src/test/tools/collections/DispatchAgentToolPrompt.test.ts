/**
 * @test-meta
 * title: Dispatch agent tool prompt
 * summary: 工具 · dispatch_agent 的模型可见说明必须约束子 Agent 交接质量。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { dispatchAgentTools } from '../../../main/tools/collections/builtin/DispatchAgent.tool'

function getDispatchAgentPromptText(): string {
  return dispatchAgentTools.dispatch_agent.description
}

test('dispatch_agent guidance requires self-contained child prompts', () => {
  const promptText = getDispatchAgentPromptText()

  assert.match(promptText, /prompt 必须自洽/)
  assert.match(promptText, /目标/)
  assert.match(promptText, /已知事实/)
  assert.match(promptText, /范围边界/)
  assert.match(promptText, /成功标准/)
  assert.match(promptText, /不要把理解外包/)
})

test('dispatch_agent guidance keeps parent responsible for synthesis', () => {
  const promptText = getDispatchAgentPromptText()

  assert.match(promptText, /主 Agent/)
  assert.match(promptText, /综合/)
  assert.match(promptText, /收口/)
})

test('dispatch_agent guidance tells the parent to continue and wait explicitly', () => {
  const promptText = getDispatchAgentPromptText()

  assert.match(promptText, /继续非重叠工作/)
  assert.match(promptText, /主动收束/)
  assert.match(promptText, /read_background_job_output/)
  assert.match(promptText, /mode=sync/)
  assert.match(promptText, /可等待 job/)
  assert.match(promptText, /mode=async/)
})
