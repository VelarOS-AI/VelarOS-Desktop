/**
 * @test-meta
 * title: Chat provider HMR state
 * summary: Renderer hook: preserves the active chat state across provider-level hot reloads.
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { normalizeChatProviderHmrSnapshot } from '../../../renderer/src/hooks/chat/runtime/hooks/useChat/chatProviderHmrState.pure'
import type { ChatState } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import { createSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RootDir = resolve(TestDir, '../../../..')
const UseChatSourcePath = resolve(
  RootDir,
  'src/renderer/src/hooks/chat/runtime/hooks/useChat/index.tsx'
)
const UseChatDiskHydrateSourcePath = resolve(
  RootDir,
  'src/renderer/src/hooks/chat/runtime/hooks/useChat/useChatDiskHydrate.ts'
)

function readFile(path: string): string {
  return readFileSync(path, 'utf8')
}

test('HMR snapshot reuses the active chat state instead of creating a fresh session', () => {
  const session = createSession({
    id: 'session-hot-active',
    createdAt: 100,
    kind: 'chat',
  })
  const state: ChatState = {
    folders: [],
    sessions: [session],
    activeFolderId: session.folderId,
  }

  const snapshot = normalizeChatProviderHmrSnapshot({
    state,
    conversationVersion: 12,
    diskSessionHydrated: true,
  })

  assert.equal(snapshot.state.activeFolderId, 'session-hot-active')
  assert.equal(snapshot.state.sessions[0], session)
  assert.equal(snapshot.conversationVersion, 12)
  assert.equal(snapshot.diskSessionHydrated, true)
})

test('HMR snapshot falls back when the cached active session is invalid', () => {
  const snapshot = normalizeChatProviderHmrSnapshot({
    state: {
      folders: [],
      sessions: [],
      activeFolderId: 'missing-session',
    },
    conversationVersion: 5,
    diskSessionHydrated: true,
  })

  // 空起步：无效缓存回落到 createInitialState（现为空状态，右侧由占位页承载）。
  assert.equal(snapshot.state.sessions.length, 0)
  assert.equal(snapshot.state.folders.length, 0)
  assert.equal(snapshot.state.activeFolderId, '')
  assert.equal(snapshot.conversationVersion, 0)
  assert.equal(snapshot.diskSessionHydrated, false)
})

test('ChatProvider initializes from HMR state and does not rehydrate over a hydrated hot snapshot', () => {
  const useChatSource = readFile(UseChatSourcePath)
  const useChatDiskHydrateSource = readFile(UseChatDiskHydrateSourcePath)

  assert.match(useChatSource, /readChatProviderHmrSnapshot/u)
  assert.match(useChatSource, /publishChatProviderHmrSnapshot/u)
  assert.match(useChatSource, /conversationVersion/u)
  assert.match(useChatDiskHydrateSource, /initiallyHydrated/u)
})
