import assert from 'node:assert/strict'

import { mock, test } from 'bun:test'

import { chatStore } from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatStore'
import * as disk from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionDiskIO'
import {
  createFolder,
  createSession,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'

let folderSerializations = 0
const writes: string[] = []
let failedSession: Nullable<string> = null
let folderFailure: Nullable<Error> = null
let payloadFailure: Nullable<Error> = null
void mock.module(
  '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionDiskIO',
  () => ({
    ...disk,
    serializeFolderRegistry: (state: Parameters<typeof disk.serializeFolderRegistry>[0]) => {
      folderSerializations++
      return { activeFolderId: state.activeFolderId, folders: state.folders }
    },
    saveSessionToDisk: (session: { id: string }) => {
      writes.push(`session:${session.id}`)
    },
    saveSessionToDiskSync: (session: { id: string }) => {
      writes.push(`sync:${session.id}`)
      if (session.id === failedSession) throw new Error(`cannot save ${session.id}`)
    },
    saveFolderRegistryToDisk: async () => {
      writes.push('folder')
    },
    saveFolderRegistryToDiskSync: () => {
      writes.push('folder-sync')
      if (folderFailure) throw folderFailure
    },
  })
)
void mock.module(
  '../../../../../src/renderer/src/hooks/chat/runtime/ipc/chatPersistenceIpcEffects',
  () => ({
    persistChatSessionWorkspacePayloads: () => {
      writes.push('payload')
    },
    persistChatSessionWorkspacePayloadsSync: () => {
      writes.push('payload-sync')
      if (payloadFailure) throw payloadFailure
    },
  })
)
const { createChatPersistenceSubscription, persistAllChatSessionsSync } =
  await import('../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChatPersistence')

test('subscription skips unrelated updates but retains hydration, folders, structure, terminal and disposal writes', () => {
  const previous = chatStore.getState()
  const session = createSession({ id: 'sub', folderId: 'folder' })
  const folder = {
    ...createFolder({ id: 'folder' }),
    memberSessionIds: ['sub'],
    activeMemberSessionId: 'sub',
  }
  chatStore.setState({
    chat: { sessions: [session], folders: [folder], activeFolderId: 'folder' },
    diskSessionHydrated: false,
  })
  const subscription = createChatPersistenceSubscription((error) => {
    throw error
  })
  try {
    writes.length = 0
    folderSerializations = 0
    for (let i = 0; i < 100; i++) chatStore.setState({ conversationVersion: i })
    assert.equal(folderSerializations, 0)
    assert.equal(writes.length, 0)
    chatStore.setState({
      chat: { ...chatStore.getState().chat, folders: [{ ...folder, title: 'changed' }] },
    })
    assert.equal(folderSerializations, 1)
    assert.equal(writes.length, 0)
    chatStore.setState({ diskSessionHydrated: true })
    // 对当前快照断言，后续订阅回调继续写入同一份记录。
    assert.deepEqual([...writes], ['folder'])
    writes.length = 0
    folderSerializations = 0
    chatStore.setState({
      chat: { ...chatStore.getState().chat, sessions: [{ ...session, title: 'renamed' }] },
    })
    assert.deepEqual([...writes], ['session:sub'])
    assert.equal(folderSerializations, 0)
    const running = { ...session, isStreaming: true }
    chatStore.setState({ chat: { ...chatStore.getState().chat, sessions: [running] } })
    writes.length = 0
    const checkpoint = { version: 1 as const, sequence: 1, appliedSequences: [] }
    chatStore.setState({
      chat: {
        ...chatStore.getState().chat,
        sessions: [{ ...running, streamRecoveryCheckpoint: checkpoint }],
      },
    })
    assert.equal(writes.length, 0)
    chatStore.setState({
      chat: {
        ...chatStore.getState().chat,
        sessions: [{ ...session, streamRecoveryCheckpoint: checkpoint }],
      },
    })
    assert(writes.includes('session:sub'))
    assert(writes.includes('payload'))
    writes.length = 0
    chatStore.setState({
      chat: {
        ...chatStore.getState().chat,
        sessions: [{ ...session, streamRecoveryCheckpoint: { ...checkpoint, sequence: 2 } }],
      },
    })
    assert.deepEqual([...writes], ['session:sub'])
    chatStore.setState({ chat: { ...chatStore.getState().chat, sessions: [] } })
    writes.length = 0
    chatStore.setState({ chat: { ...chatStore.getState().chat, sessions: [session] } })
    assert.deepEqual([...writes], ['session:sub'])
  } finally {
    subscription.dispose()
    chatStore.setState(previous, true)
  }
  assert(writes.includes('folder'))
})

test('pre-hydration falling edges, disposal and beforeunload never write session placeholders', () => {
  const previous = chatStore.getState()
  const session = { ...createSession({ id: 'unhydrated', folderId: 'folder' }), isStreaming: true }
  chatStore.setState({
    chat: { sessions: [session], folders: [], activeFolderId: '' },
    diskSessionHydrated: false,
  })
  writes.length = 0
  const subscription = createChatPersistenceSubscription((error) => {
    throw error
  })
  try {
    chatStore.setState({
      chat: { ...chatStore.getState().chat, sessions: [{ ...session, isStreaming: false }] },
    })
    persistAllChatSessionsSync()
    subscription.dispose()
    assert.equal(writes.length, 0)
    chatStore.setState({ diskSessionHydrated: true })
    persistAllChatSessionsSync()
    assert.deepEqual([...writes], ['sync:unhydrated', 'folder-sync', 'payload-sync'])
  } finally {
    subscription.dispose()
    chatStore.setState(previous, true)
  }
})

test('synchronous saving attempts every session and independent store, reports all causes and can retry', () => {
  const previous = chatStore.getState()
  const sessions = ['first', 'second'].map((id) => createSession({ id, folderId: 'folder' }))
  chatStore.setState({
    chat: { sessions, folders: [], activeFolderId: '' },
    diskSessionHydrated: true,
  })
  failedSession = 'first'
  folderFailure = new Error('cannot save folder')
  payloadFailure = new Error('cannot save payload')
  writes.length = 0
  try {
    assert.throws(persistAllChatSessionsSync, (error: unknown) => {
      assert.ok(error instanceof AggregateError)
      assert.equal(error.errors.length, 3)
      assert.equal(error.errors[0].message, 'cannot save first')
      assert.equal(error.errors[1], folderFailure)
      assert.equal(error.errors[2], payloadFailure)
      return true
    })
    assert.deepEqual(writes, ['sync:first', 'sync:second', 'folder-sync', 'payload-sync'])
    failedSession = null
    folderFailure = null
    payloadFailure = null
    writes.length = 0
    persistAllChatSessionsSync()
    assert.deepEqual(writes, ['sync:first', 'sync:second', 'folder-sync', 'payload-sync'])
  } finally {
    failedSession = null
    folderFailure = null
    payloadFailure = null
    chatStore.setState(previous, true)
  }
})
