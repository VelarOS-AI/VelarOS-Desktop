import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ModelMessage } from 'ai'
import { ContextResidencyLedger } from '@velaros-ai/agent'

import { createDesktopContextRecordClassifier } from '@main/agent/context/ContextGovernanceWiring'

function toolResultMessage(toolCallId: string, toolName: string, value: string): ModelMessage {
  return {
    role: 'tool',
    content: [{ type: 'tool-result', toolCallId, toolName, output: { type: 'text', value } }],
  } as ModelMessage
}

describe('Desktop context governance classifier', () => {
  test('recall results are non-refetchable and receive a warm lease', () => {
    const ledger = new ContextResidencyLedger({ classifier: createDesktopContextRecordClassifier() })
    const record = ledger.append({
      kind: 'tool-result',
      message: toolResultMessage('call-recall', 'context:recall', 'restored evidence'),
      createdAt: 1,
      turn: 0,
    }).record

    assert.equal(record.refetchable, false)
    assert.equal(record.warmLeaseTurns, 16)
  })

  test('approval decisions and explicit handoff requests stay pinned while unknown tools fail closed', () => {
    const ledger = new ContextResidencyLedger({ classifier: createDesktopContextRecordClassifier() })
    const permission = ledger.append({
      kind: 'tool-result',
      message: toolResultMessage('call-confirm', 'interaction:confirm', 'approved'),
      createdAt: 1,
      turn: 0,
    }).record
    const handoff = ledger.append({
      kind: 'tool-result',
      message: toolResultMessage('call-handoff', 'context:handoff', 'approval card requested'),
      createdAt: 2,
      turn: 1,
    }).record
    const unknown = ledger.append({
      kind: 'tool-result',
      message: toolResultMessage('call-unknown', 'custom:write', 'done'),
      toolArgs: { path: '/repo/result.txt' },
      createdAt: 3,
      turn: 2,
    }).record

    assert.equal(permission.pinned, true)
    assert.equal(handoff.pinned, true)
    assert.equal(handoff.refetchable, false)
    assert.equal(unknown.refetchable, false)
  })
})
