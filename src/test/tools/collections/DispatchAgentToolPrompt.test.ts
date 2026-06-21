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

test('dispatch_agent guidance discourages synchronous evidence gathering', () => {
  const promptText = getDispatchAgentPromptText()

  assert.match(promptText, /证据/)
  assert.match(promptText, /审计/)
  assert.match(promptText, /默认使用 mode=async/)
  assert.match(promptText, /read_background_job_output/)
  assert.match(promptText, /sync 只用于/)
})
