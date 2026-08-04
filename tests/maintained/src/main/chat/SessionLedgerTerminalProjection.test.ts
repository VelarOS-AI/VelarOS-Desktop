import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { SessionEntry } from '@velaros-ai/agent/protocol'

import {
  SessionLedgerReadAssembler,
} from '../../../../../apps/desktop/src/main/chat/ledger/SessionLedgerReadAssembler'
import {
  projectChatMessageToDrafts,
} from '../../../../../apps/desktop/src/main/chat/ledger/chatSessionLedgerProjection'

void describe('session ledger terminal projection', () => {
  void test('compares an active snapshot against only its terminal message prefix', async () => {
    const userEntry: SessionEntry = {
      type: 'message',
      id: 'entry-user',
      parentId: null,
      createdAt: 1,
      message: { role: 'user', content: [{ type: 'text', text: 'request' }] },
    }
    const captured: string[] = []
    const assembler = new SessionLedgerReadAssembler({
      source: {
        read: async () => ({ present: true, entries: [userEntry], truncatedTail: false }),
      },
      resolveMode: () => 'verify',
      log: { error: (message) => captured.push(message) },
    })

    const outcome = await assembler.verifyRead('active-session', {
      version: 1,
      session: {
        activeBranchId: 'active',
        isStreaming: false,
        runtime: { status: 'running' },
      },
      timelines: [{
        key: 'branch:active',
        messages: [
          {
            id: 'm-user',
            role: 'user',
            timestamp: 1,
            blocks: [{ type: 'text', text: 'request' }],
          },
          {
            id: 'm-assistant',
            role: 'assistant',
            timestamp: 2,
            blocks: [{
              type: 'tool-call',
              toolCallId: 'call-1',
              toolName: '',
              args: {},
              result: { ok: true },
            }],
          },
        ],
      }],
    })

    assert.equal(outcome.drift, 'none')
    assert.equal(outcome.decision, 'served-snapshot')
    assert.deepEqual(captured, [])
  })

  void test('never manufactures an invalid wire tool identity from a partial block', () => {
    const projection = projectChatMessageToDrafts({
      id: 'm-assistant',
      role: 'assistant',
      blocks: [{ type: 'tool-call', toolCallId: 'call-1', toolName: '', args: {} }],
    })

    assert.equal(projection.drafts.length, 1)
    assert.equal(projection.drafts[0]?.type, 'custom')
    assert.equal(projection.gaps[0]?.kind, 'tool-call:invalid-identity')
  })
})
