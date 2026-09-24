/**
 * 「删除会话」必须删干净（S1）。
 *
 * 成员容器之外还有执行观测分区：
 * `execution-spans/<id>.jsonl` + `<id>.prompts.jsonl`。
 *
 * 本电池钉死两件事：删除覆盖全部分区；启动扫描只清孤儿、不误伤活会话。
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { branchTimelineKey, DEFAULT_ACTIVE_BRANCH_ID } from '@velaros/ipc'
import type { ChatSessionStateSaveSnapshot } from '@velaros/ipc'

import { isConversationTurnInputMessage } from '@velaros-ai/agent/protocol'
import { ChatStateStore } from '../../../../../src/main/platform/application/state/ChatStateStore'
import { ChatPayloadStore } from '../../../../../src/main/platform/application/state/ChatPayloadStore'
import { createStoragePathService, type StoragePathServiceApi } from '../../../../../src/main/platform/infrastructure/storage/StoragePathService'

let storagePathService: StoragePathServiceApi

function assembleChatHistory() {
  storagePathService = createStoragePathService({
    development: true,
    dataRoot: () => process.env.VELAROS_DATA_ROOT!,
    appPath: (name) => join(process.env.VELAROS_DATA_ROOT!, name),
    sharedResourcesRoot: () => join(process.env.VELAROS_DATA_ROOT!, 'shared'),
  })
  return {
    chatStateStore: new ChatStateStore({
      paths: storagePathService,
      isTurnInput: isConversationTurnInputMessage,
      sidePartitionPaths: (id) => [
        storagePathService.getExecutionSpanLedgerPath(id),
        storagePathService.getPromptAuditLedgerPath(id),
      ],
      sidePartitionDirectories: () => [
        storagePathService.getExecutionSpanPartitionPath(),
      ],
    }),
    chatPayloadStore: new ChatPayloadStore({
      resolveArchivePath: (id) => storagePathService.getSessionArchivePath(id),
      compactToolResult: (value) => value,
      preserveRuntimePayloads: (_, next) => next,
    }),
  }
}

/** 一个会话的两个诊断文件；顺带把成员容器建出来（活会话的判据是它在不在）。 */
function seedSession(sessionId: string, options: { withMemberDirectory: boolean }): string[] {
  if (options.withMemberDirectory) {
    mkdirSync(storagePathService.getMemberSessionPath(sessionId), { recursive: true })
  }
  const paths = [
    storagePathService.getExecutionSpanLedgerPath(sessionId),
    storagePathService.getPromptAuditLedgerPath(sessionId),
  ]
  for (const path of paths) {
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, '{"secret":"用户删掉的那条对话全文"}\n', 'utf-8')
  }
  return paths
}

void test('删除会话连执行诊断与 prompt 审计一起删，不碰其它会话（S1）', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-session-delete-'))
  process.env.VELAROS_DATA_ROOT = dataRoot
  const store = assembleChatHistory().chatStateStore

  try {
    const doomed = seedSession('session-doomed', { withMemberDirectory: true })
    const bystander = seedSession('session-bystander', { withMemberDirectory: true })

    await store.deleteSession('session-doomed')

    for (const path of doomed) {
      assert.equal(existsSync(path), false, `旁分区未被删除：${path}`)
    }
    assert.equal(existsSync(storagePathService.getMemberSessionPath('session-doomed')), false)
    for (const path of bystander) {
      assert.ok(existsSync(path), `误删了别的会话的旁分区：${path}`)
    }
  } finally {
    await rm(dataRoot, { recursive: true, force: true })
  }
})

void test('启动扫描清掉成员目录已消失的孤儿旁分区，活会话原样保留（S1）', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-session-orphan-'))
  process.env.VELAROS_DATA_ROOT = dataRoot
  const store = assembleChatHistory().chatStateStore

  try {
    // 活会话：只有成员目录、还没保存过 manifest（新建会话的真实形态）。判据必须是目录在不在，
    // 用「有没有 manifest」当判据会把这种会话的账本当孤儿删掉。
    const live = seedSession('session-live', { withMemberDirectory: true })
    const orphan = seedSession('session-orphan', { withMemberDirectory: false })

    const removed = await store.purgeOrphanSidePartitions()

    assert.equal(removed, orphan.length)
    for (const path of orphan) {
      assert.equal(existsSync(path), false, `孤儿旁分区没被清掉：${path}`)
    }
    for (const path of live) {
      assert.ok(existsSync(path), `活会话（无 manifest）的旁分区被误删：${path}`)
    }

    // 幂等：再扫一次没有可删的了。
    assert.equal(await store.purgeOrphanSidePartitions(), 0)
  } finally {
    await rm(dataRoot, { recursive: true, force: true })
  }
})

function savedSession(id: string, text: string): ChatSessionStateSaveSnapshot {
  return {
    version: 1,
    session: { id, activeBranchId: DEFAULT_ACTIVE_BRANCH_ID },
    timelines: [
      {
        key: branchTimelineKey(DEFAULT_ACTIVE_BRANCH_ID),
        messages: [
          { id: 'answer', role: 'assistant', timestamp: 1, blocks: [{ type: 'text', text }] },
        ],
      },
    ],
  }
}

void test('删除排空在途和排队状态保存，迟到异步及同步快照均不能复活成员', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-delete-state-write-'))
  process.env.VELAROS_DATA_ROOT = dataRoot
  const store = assembleChatHistory().chatStateStore
  const sessionId = 'delete-state-in-flight'
  const bystanderId = 'delete-state-bystander'
  const originalRead = Reflect.get(store, 'loadManifestFromPath').bind(store)
  let resume!: () => void
  let entered!: () => void
  const gate = new Promise<void>((resolve) => {
    resume = resolve
  })
  const ready = new Promise<void>((resolve) => {
    entered = resolve
  })
  Reflect.set(store, 'loadManifestFromPath', async (path: string) => {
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

void test('删除先封闭 payload 读改写，旧工具结果不重算复活且迟到同步写被拒绝', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-delete-payload-write-'))
  process.env.VELAROS_DATA_ROOT = dataRoot
  const states = assembleChatHistory().chatStateStore
  const payloads = assembleChatHistory().chatPayloadStore
  const sessionId = 'delete-payload-in-flight'
  let attempts = 0
  let resume!: () => void
  let entered!: () => void
  const gate = new Promise<void>((resolve) => {
    resume = resolve
  })
  const ready = new Promise<void>((resolve) => {
    entered = resolve
  })
  const empty = { sessionId, userMessages: {}, assistantMessages: {}, toolResults: {} }
  try {
    const pending = payloads.mutateSessionPayloads(sessionId, async (snapshot) => {
      attempts += 1
      entered()
      await gate
      return {
        ...snapshot,
        toolResults: {
          lateTool: { serializedResult: 'old tool result', displayResult: 'old tool result' },
        },
      }
    })
    const pendingRejected = assert.rejects(pending, { code: 'STORAGE_RESOURCE_CLOSED' })
    await ready
    const deleting = (async () => {
      await Promise.all([
        states.closeSessionWrites(sessionId),
        payloads.closeSessionWrites(sessionId),
      ])
      await states.deleteSession(sessionId)
    })()
    assert.throws(() => payloads.saveSessionPayloadsSync(empty), {
      code: 'STORAGE_RESOURCE_CLOSED',
    })
    await payloads.saveSessionPayloads(empty)
    resume()
    await Promise.all([pendingRejected, deleting])
    assert.equal(attempts, 1, 'close 与同步换代不同，关闭后的 update 不可 rebase')
    await assert.rejects(
      payloads.mutateSessionPayloads(sessionId, () => {
        assert.fail('关闭后的 mutate 不得执行')
      }),
      { code: 'STORAGE_RESOURCE_CLOSED' }
    )
    assert.throws(() => payloads.saveSessionPayloadsSync(empty), {
      code: 'STORAGE_RESOURCE_CLOSED',
    })
    assert.equal(existsSync(storagePathService.getMemberSessionPath(sessionId)), false)
  } finally {
    resume()
    await payloads.closeSessionWrites(sessionId)
    await states.deleteSession(sessionId)
    await rm(dataRoot, { recursive: true, force: true })
  }
})
