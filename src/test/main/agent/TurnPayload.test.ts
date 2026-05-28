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
