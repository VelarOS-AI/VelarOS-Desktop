/**
 * @test-meta
 * title: 轮次载荷
 * summary: 主进程 · 智能体：验证轮次载荷的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { createInternalFollowUpMessage } from '@velaros/agent-runtime'

import { TurnPayload } from '../../../main/agent/context/TurnPayload'

test('TurnPayload hides internal follow-up messages from debug payloads', () => {
  const payload = new TurnPayload().build({
    turn: 2,
    roleResolution: {
      id: 'coder',
      label: 'Coder',
      description: '',
      workflowType: 'coding-task',
      contract: { expectedOutputKind: 'implementation' },
      skillMarkdown: '',
      routeNote: '',
    } as any,
    roleRuntimeModel: null,
    systemPrompt: 'system',
    devEnvironmentContext: null,
    stableCutoff: 0,
    promptSegments: [],
    skippedPromptSegments: [],
    history: [{ role: 'user', content: '开始' }, createInternalFollowUpMessage('内部续跑')],
    toolContext: {
      listTools: () => [],
      getEnabledToolCategories: () => [],
      isBrowserModeActive: () => false,
      hasWorkspaceRoot: () => true,
      codingSession: {
        getActiveToolCategories: () => [],
      },
    } as any,
  })

  assert.deepEqual(payload.messages, [{ role: 'user', content: '开始' }])
})

test('TurnPayload elides old long user prompts on repeated debug payloads', () => {
  const originalPrompt = `请处理这个很长的任务 ${'x'.repeat(8_000)}`
  const payload = new TurnPayload().build({
    turn: 6,
    roleResolution: {
      id: 'coder',
      label: 'Coder',
      description: '',
      workflowType: 'coding-task',
      contract: { expectedOutputKind: 'implementation' },
      skillMarkdown: '',
      routeNote: '',
    } as any,
    roleRuntimeModel: null,
    systemPrompt: 'system',
    devEnvironmentContext: null,
    stableCutoff: 0,
    promptSegments: [],
    skippedPromptSegments: [],
    history: [
      { role: 'user', content: originalPrompt },
      { role: 'assistant', content: '我先检查项目。' },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'tool-1',
            toolName: 'run_command',
            output: { type: 'text', value: '{"success":true}' },
          },
        ],
      },
    ],
    toolContext: {
      listTools: () => [],
      getEnabledToolCategories: () => [],
      isBrowserModeActive: () => false,
      hasWorkspaceRoot: () => true,
      codingSession: {
        getActiveToolCategories: () => [],
      },
    } as any,
  })

  assert.equal(payload.messages[0]?.role, 'user')
  assert.match(String(payload.messages[0]?.content), /omitted from repeated debug payload/)
  assert.doesNotMatch(String(payload.messages[0]?.content), /x{200}/)
})
