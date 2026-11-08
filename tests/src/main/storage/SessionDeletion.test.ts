/** 删除会话必须排空在途写入，迟到写入不能复活已删除成员。 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { ChatSessionStateSaveSnapshot } from '@velaros/ipc'
import { branchTimelineKey, DEFAULT_ACTIVE_BRANCH_ID } from '@velaros/ipc'
import { isConversationTurnInputMessage } from '@velaros/ipc/protocol'

import { ChatStateStore } from '../../../../src/main/application/state/ChatStateStore'
import {
  createStoragePathService,
  type StoragePathServiceApi,
} from '../../../../src/main/infrastructure/storage/StoragePathService'

let storagePathService: StoragePathServiceApi

function assembleChatStateStore(): ChatStateStore {
  storagePathService = createStoragePathService({
    development: true,
    dataRoot: () => process.env.VELAROS_DATA_ROOT!,
    appPath: (name) => join(process.env.VELAROS_DATA_ROOT!, name),
  })
  return new ChatStateStore({
    paths: storagePathService,
    isTurnInput: isConversationTurnInputMessage,
  })
}

function savedSession(id: string, text: string): ChatSessionStateSaveSnapshot {
  return {
    version: 2,
    session: { id, activeBranchId: DEFAULT_ACTIVE_BRANCH_ID },
    timeline: {
      key: branchTimelineKey(DEFAULT_ACTIVE_BRANCH_ID),
      messages: [
        { id: 'answer', role: 'assistant', timestamp: 1, blocks: [{ type: 'text', text }] },
      ],
      messagePaging: null,
    },
    workerThreads: [],
    payloads: {},
  }
}

void test('删除排空在途和排队状态保存，迟到异步及同步快照均不能复活成员', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-delete-state-write-'))
  process.env.VELAROS_DATA_ROOT = dataRoot
  const store = assembleChatStateStore()
  const sessionId = 'delete-state-in-flight'
  const bystanderId = 'delete-state-bystander'
  const originalRead = Reflect.get(store, 'loadManifest').bind(store)
  let resume!: () => void
  let entered!: () => void
  const gate = new Promise<void>((resolve) => {
    resume = resolve
  })
  const ready = new Promise<void>((resolve) => {
    entered = resolve
  })
  Reflect.set(store, 'loadManifest', async (path: string) => {
    const result = await originalRead(path)
    entered()
    await gate
    return result
  })
  try {
    const pending = store.saveSession(sessionId, savedSession(sessionId, 'in flight'))
    const queued = store.saveSession(sessionId, savedSession(sessionId, 'queued'))
    await ready
    const deleting = store.deleteSession(sessionId)
    assert.throws(() => store.saveSessionSync(sessionId, savedSession(sessionId, 'late sync')), {
      code: 'STORAGE_RESOURCE_CLOSED',
    })
    assert.deepEqual(await store.saveSession(sessionId, savedSession(sessionId, 'late async')), {
      status: 'not-committed',
      reason: 'not-applied',
    })
    resume()
    const [pendingSaved, queuedSaved] = await Promise.all([pending, queued, deleting])
    assert.deepEqual(pendingSaved, { status: 'not-committed', reason: 'not-applied' })
    assert.deepEqual(queuedSaved, { status: 'not-committed', reason: 'not-applied' })
    assert.equal(existsSync(storagePathService.getMemberSessionPath(sessionId)), false)
    assert.deepEqual(await store.saveSession(sessionId, savedSession(sessionId, 'after delete')), {
      status: 'not-committed',
      reason: 'not-applied',
    })
    assert.deepEqual(store.saveSessionSync(bystanderId, savedSession(bystanderId, 'unrelated')), {
      status: 'committed',
    })
    assert.equal(existsSync(storagePathService.getMemberSessionPath(bystanderId)), true)
  } finally {
    resume()
    await store.deleteSession(sessionId)
    await store.deleteSession(bystanderId)
    await rm(dataRoot, { recursive: true, force: true })
  }
})
