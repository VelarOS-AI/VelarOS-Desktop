import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { StoredChatSession } from '../../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import { createSession } from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDisk,
} from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import { projectConversationRuntimeForUi } from '../../../../../../src/renderer/src/runtime/conversation/projectProductConversationForUi'

void describe('legacy conversation card placement', () => {
  void test('restores only host-authored page cards from mixed legacy snapshots', () => {
    const stored = JSON.parse(
      serializeSessionForDisk(createSession({ id: 'legacy-card-placement' }))
    ) as StoredChatSession
    const legacyRuntime = stored.runtime as unknown as Record<string, unknown>
    legacyRuntime.stickyDockItems = [
      {
        kind: 'project-auto-approval',
        id: 'project-auto-approval:1',
        createdAt: 1,
        notice: { id: '1', path: '/tmp/project', approvedAt: 1 },
      },
      {
        kind: 'handoff-suggestion',
        id: 'handoff:1',
        createdAt: 2,
        card: {
          id: 'handoff-card',
          title: '转交',
          description: '继续吗？',
          tone: 'warning',
          icon: 'warning',
          blocking: false,
          actions: [],
          createdAt: 2,
        },
      },
      {
        kind: 'user-action-card',
        id: 'user-action-card:1',
        createdAt: 3,
        card: {
          id: 'custom-card',
          title: '确认',
          description: '继续吗？',
          tone: 'warning',
          icon: 'warning',
          blocking: false,
          actions: [],
          createdAt: 3,
        },
      },
    ]

    const restored = restoreSessionFromDisk(stored)
    const rewritten = JSON.parse(serializeSessionForDisk(restored)) as StoredChatSession

    assert.deepEqual(
      restored.runtime.conversationCards.map((item) => item.kind),
      ['project-auto-approval', 'handoff-suggestion']
    )
    assert.equal(Object.hasOwn(rewritten.runtime, 'conversationCards'), true)
    assert.equal(Object.hasOwn(rewritten.runtime, 'stickyDockItems'), false)
  })

  void test('projects the current card list through both UI package field names', () => {
    const runtime = createSession({ id: 'ui-package-card-bridge' }).runtime
    runtime.conversationCards = [
      {
        kind: 'project-auto-approval',
        id: 'project-auto-approval:bridge',
        createdAt: 1,
        notice: { id: 'bridge', path: '/tmp/project', approvedAt: 1 },
      },
    ]

    const projected = projectConversationRuntimeForUi(runtime) as unknown as {
      conversationCards: Array<{ id: string }>
      stickyDockItems: Array<{ id: string }>
    }

    assert.deepEqual(projected.conversationCards, projected.stickyDockItems)
    assert.deepEqual(
      projected.stickyDockItems.filter((item) => item.id.includes('project-auto-approval')),
      projected.conversationCards
    )
  })
})
