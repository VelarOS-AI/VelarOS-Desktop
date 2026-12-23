import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatSessionStateDiskEntry } from '@velaros/ipc'
import { mock } from 'bun:test'

import { Result } from '@velaros-ai/velaros/core/result'

import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { serializeSessionForDiskSnapshot } from '@/hooks/chat/state/session/chatSessionPersistence'
import { shouldPersistChatSessionToDisk } from '@/hooks/chat/state/session/chatSessionPersistencePolicy.pure'

import { createChatSessionDiskEntry } from '../../../../fixtures/chatSessionSnapshot'

let entries: ChatSessionStateDiskEntry[] = []
let writes = 0
void mock.module('@/ipc', () => ({
  rendererIpcAvailable: true,
  resolveDroppedFilePath: () => '',
  rendererIpc: {
    chat: {
      loadAllSessionStates: async () => Result.ok(entries),
      loadStartupSessionState: async () =>
        Result.ok({ activeEntry: entries[0], sessionCount: entries.length }),
      saveSessionStateSync: () => {
        writes++
        return Result.ok(undefined)
      },
    },
  },
}))
const { loadAllSessionsFromDisk, loadStartupSessionFromDisk, saveSessionToDiskSync } = await import(
  '@/hooks/chat/state/session/chatSessionDiskIO'
)

void test('restoration isolates malformed bodies and hides unusable metadata; damaged placeholders never save or auto-select', async () => {
  const good = createChatSessionDiskEntry(
    serializeSessionForDiskSnapshot({
      ...createSession({ id: 'good', title: 'Healthy', personId: null }),
      isMemberPinned: true,
      rootSidebarOrder: 2,
    })
  )
  entries = [
    {
      sessionId: 'bad',
      data: JSON.stringify({
        id: 'bad',
        title: 'Old conversation',
        personId: 'invalid',
        messages: [
          {
            id: 'm',
            role: 'user',
            timestamp: 1,
            blocks: [{ type: 'text', text: 'preserved' }, { type: 'unknown' }],
          },
        ],
      }),
      payloads: {},
    },
    good,
    { sessionId: 'hidden', data: '{broken', payloads: {} },
    {
      sessionId: 'spoofed',
      data: JSON.stringify({ id: 'other', title: 'Wrong identity' }),
      payloads: {},
      corrupted: true,
    },
  ]
  const errors: unknown[] = []
  assert.equal(
    await loadStartupSessionFromDisk(
      (error) => errors.push(error),
      () => true
    ),
    null
  )
  const state = await loadAllSessionsFromDisk(
    (error) => errors.push(error),
    () => true,
    'zh-CN'
  )
  assert.deepEqual(state?.sessions.map((session) => session.id).sort(), ['bad', 'good'])
  const damaged = state!.sessions.find((session) => session.id === 'bad')!
  assert.equal(damaged.corrupted, true)
  assert.match(damaged.title, /已损坏/u)
  assert.equal(damaged.messages.length, 1)
  assert.deepEqual(damaged.messages[0]!.blocks, [
    { type: 'text', text: 'preserved', tone: 'default' },
  ])
  assert.equal(shouldPersistChatSessionToDisk(damaged), false)
  saveSessionToDiskSync(damaged)
  assert.equal(writes, 0)
  const restored = state!.sessions.find((session) => session.id === 'good')
  assert.equal(restored?.corrupted, undefined)
  assert.equal(restored?.isMemberPinned, true)
  assert.equal(restored?.rootSidebarOrder, 2)
  assert.deepEqual(errors, [])
})
