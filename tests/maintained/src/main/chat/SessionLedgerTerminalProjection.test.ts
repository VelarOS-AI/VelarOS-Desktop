import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { SessionEntry } from '@velaros-ai/agent/protocol'

import {
  SessionLedgerReadAssembler,
} from '../../../../../apps/desktop/src/main/chat/ledger/SessionLedgerReadAssembler'
import {
  terminalChatSnapshotProjectionSource,
} from '../../../../../apps/desktop/src/main/chat/ledger/ChatLedgerMirror'
import {
  projectChatMessageToDrafts,
} from '../../../../../apps/desktop/src/main/chat/ledger/chatSessionLedgerProjection'

void describe('session ledger terminal projection', () => {
  void test('defers comparison while the session is still executing', async () => {
    let reads = 0
    const assembler = new SessionLedgerReadAssembler({
      source: {
        read: async () => {
          reads += 1
          return { present: true, entries: [], truncatedTail: false }
        },
      },
      resolveMode: () => 'verify',
    })

    const outcome = await assembler.verifyRead(
      'active-session',
      {
        version: 1,
        session: {},
        timelines: [],
      },
      { executionBusy: true }
    )

    assert.equal(outcome.decision, 'deferred-active')
    assert.equal(outcome.drift, 'none')
    assert.equal(reads, 0)
  })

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

  void test('keeps completed assistant turns before the active tail in the terminal prefix', () => {
    const source = terminalChatSnapshotProjectionSource('active-session', {
      version: 1,
      session: {
        activeBranchId: 'active',
        isStreaming: true,
        runtime: { status: 'running' },
      },
      timelines: [{
        key: 'branch:active',
        messages: [
          {
            id: 'previous-user',
            role: 'user',
            timestamp: 1,
            blocks: [{ type: 'text', text: 'previous request' }],
          },
          {
            id: 'previous-assistant',
            role: 'assistant',
            timestamp: 2,
            blocks: [{ type: 'text', text: 'previous result' }],
          },
          {
            id: 'current-user',
            role: 'user',
            timestamp: 3,
            blocks: [{ type: 'text', text: 'current request' }],
          },
          {
            id: 'current-assistant',
            role: 'assistant',
            timestamp: 4,
            blocks: [{ type: 'text', text: 'partial result' }],
          },
        ],
      }],
    })

    assert.deepEqual(source.messages.map((message) => message.id), [
      'previous-user',
      'previous-assistant',
      'current-user',
    ])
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
