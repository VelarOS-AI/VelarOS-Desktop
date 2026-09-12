import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createChatExecutionSendMessage } from '../../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionSendMessage'
import {
  getChatState,
  setChatState,
} from '../../../../../../src/renderer/src/hooks/chat/runtime/models/chatStore'
import { getChatStreamConsumer } from '../../../../../../src/renderer/src/hooks/chat/runtime/models/chatStreamingStore'
import type { ChatComposerSubmission } from '../../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import { createFreshFolder } from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'

function submission(): ChatComposerSubmission {
  return {
    displayText: 'do work',
    summary: 'do work',
    attachments: [],
    serialized: { role: 'user', textBlocks: ['do work'], toolCalls: [] },
  }
}

function fixture(supported: boolean) {
  const { session, folder } = createFreshFolder({ projectRef: '/repo' })
  setChatState({ sessions: [session], folders: [folder], activeFolderId: folder.id })
  const calls: string[] = []
  const send = createChatExecutionSendMessage(
    {
      locale: 'en-US',
      prepareSessionStreamStart: (id) => {
        getChatStreamConsumer(id).prepareForStreamStart()
      },
      discardSessionStreamState: (id) => {
        getChatStreamConsumer(id).resetToIdle()
      },
      enqueueDeferredSubmission: () => undefined,
      ensureSessionWorkspacePayloadsHydrated: async () => undefined,
      markSessionStreaming() {},
      setPendingClientRequest() {},
      handleExecutionFailureForSession: () => {
        calls.push('failure')
      },
      runWorkspaceMutationQueued: async (action) => action(),
    },
    {
      ports: {
        prepareWorkspace: async () => undefined,
        finalizePendingRunChanges: async (sessionId) => {
          calls.push(`finalize:${sessionId}`)
        },
        captureCheckpoint: async (input) => {
          calls.push(`capture:openRun=${String(input.openRun)}`)
          return {
            checkpointId: input.checkpointId,
            snapshot: supported
              ? { roots: [{ root: '/repo', commitId: 'a'.repeat(40) }] }
              : { roots: [] },
            supported,
          }
        },
        deleteCheckpoints: async () => undefined,
        sendRequest: async () => {
          calls.push('admit')
        },
        provideGuidance: async () => undefined,
        provideInput: async () => undefined,
      },
    }
  )
  return { session, calls, send }
}

void test('a round closes the previous round’s capture first, then opens its own attribution ledger', async () => {
  const f = fixture(true)
  assert.equal(await f.send(submission(), { sessionId: f.session.id }), true)
  assert.deepEqual(f.calls, [`finalize:${f.session.id}`, 'capture:openRun=true', 'admit'])
  assert.deepEqual(getChatState().sessions[0]?.checkpoints.checkpoints.at(-1)?.runChanges, {
    status: 'pending',
  })
})

void test('a round without a snapshot has no attribution record to wait for', async () => {
  const f = fixture(false)
  assert.equal(await f.send(submission(), { sessionId: f.session.id }), true)
  assert.equal(getChatState().sessions[0]?.checkpoints.checkpoints.at(-1)?.runChanges, undefined)
})
