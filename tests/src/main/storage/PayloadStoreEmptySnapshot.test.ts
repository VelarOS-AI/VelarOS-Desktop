/**
 * 会话 payload 的「显式清空」路径（v3 · R4）。
 *
 * `preserveRuntimePayloads` 是给 renderer **增量保存**用的：renderer 只带可见
 * transcript 引用的键，内核折叠信封指向的原文 blob（`ctx-payload:` / `ctx-user-payload:`）不在
 * 其中，不 merge 就会被 GC，`context:recall` 当场变死链（审计 U32）。
 *
 * 但"保留"只对增量保存成立：用户清空会话时 renderer 送上来一份空快照，无条件把 user blob 塞回去
 * 会让 merge 结果恒非空 → `isEmptySnapshot → rm(root)` 分支再也走不到 → payload 根目录不再被
 * 清理、用户长文 blob 随会话永久驻留磁盘。本电池把这两条路径的分界钉死。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { ChatSessionStateSaveSnapshot } from '@velaros/ipc'
import { branchTimelineKey, DEFAULT_ACTIVE_BRANCH_ID } from '@velaros/ipc'
import type { ChatSessionPayloadSnapshot } from '@velaros/ipc/protocol'

import { assembleChatStores } from '../../../../src/main/bootstrap/assembly/chatStores'
import { storagePathService } from '../../../../src/main/bootstrap/assembly/SharedResources'
import { PayloadRootDirectoryName } from '../../../../src/main/domain/rules/HistoryPayloads'

const SessionId = 'session-payload-empty'
const UserBlobKey = `ctx-user-payload:${SessionId}:hash-1`

function useTemporaryDataRoot(dataRoot: string): () => void {
  const previous = Reflect.get(storagePathService, 'resolvedDataRootDir')
  Reflect.set(storagePathService, 'resolvedDataRootDir', dataRoot)
  return () => Reflect.set(storagePathService, 'resolvedDataRootDir', previous)
}

function emptySnapshot(): ChatSessionPayloadSnapshot {
  return { sessionId: SessionId, userMessages: {}, assistantMessages: {}, toolResults: {} }
}

void test('增量保存保留超大 user 正文 blob，显式清空则连它一起清掉（R4）', async () => {
  // 每条回归隔离进程级路径缓存，清理的根必须就是实际写入的根。
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-payload-store-'))
  const restoreDataRoot = useTemporaryDataRoot(dataRoot)
  const store = assembleChatStores().chatPayloadStore

  try {
    await store.saveSessionPayloads({
      ...emptySnapshot(),
      userMessages: {
        [UserBlobKey]: {
          messageId: UserBlobKey,
          role: 'user',
          timestamp: 1,
          textBlocks: ['x'.repeat(60_000)],
          toolCalls: [],
        },
      },
    })
    const payloadRoot = join(
      storagePathService.getSessionArchivePath(SessionId),
      PayloadRootDirectoryName
    )
    assert.ok(existsSync(payloadRoot))

    // ① 增量保存：renderer 送上来的快照不带这个键（它结构上永远送不上来），必须保留。
    await store.saveSessionPayloads(
      {
        ...emptySnapshot(),
        assistantMessages: {
          'msg-1': {
            messageId: 'msg-1',
            role: 'assistant',
            timestamp: 2,
            textBlocks: ['好的'],
            toolCalls: [],
          },
        },
      },
      { preserveRuntimePayloads: true }
    )
    const afterIncremental = await store.loadSessionPayloads(SessionId)
    assert.ok(
      Object.keys(afterIncremental.userMessages).includes(UserBlobKey),
      '增量保存丢掉 user blob 会让召回指引变死链（U32）'
    )

    // ② 显式清空：空快照就该清空，包括 user blob——否则 rm(root) 分支永远走不到。
    await store.saveSessionPayloads(emptySnapshot(), {
      preserveRuntimePayloads: true,
    })
    const afterClear = await store.loadSessionPayloads(SessionId)
    assert.deepEqual(Object.keys(afterClear.userMessages), [])
    assert.deepEqual(Object.keys(afterClear.toolResults), [])
    assert.equal(existsSync(payloadRoot), false, 'payload 根目录必须随空快照被删掉')
  } finally {
    restoreDataRoot()
    await rm(dataRoot, { recursive: true, force: true })
  }
})

void test('同步UI快照插入时，在途工具结果按最新盘面合并后提交', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-payload-rebase-'))
  const restoreDataRoot = useTemporaryDataRoot(dataRoot)
  const store = assembleChatStores().chatPayloadStore
  let resume!: () => void
  let entered!: () => void
  let attempts = 0
  const gate = new Promise<void>((resolve) => {
    resume = resolve
  })
  const ready = new Promise<void>((resolve) => {
    entered = resolve
  })
  try {
    const pending = store.mutateSessionPayloads(SessionId, async (snapshot) => {
      attempts += 1
      if (attempts === 1) {
        entered()
        await gate
      }
      return {
        ...snapshot,
        toolResults: {
          ...snapshot.toolResults,
          'tool-1': { serializedResult: 'tool result', displayResult: 'tool result' },
        },
      }
    })
    await ready
    store.saveSessionPayloadsSync({
      ...emptySnapshot(),
      assistantMessages: {
        latest: {
          messageId: 'latest',
          role: 'assistant',
          timestamp: 2,
          textBlocks: ['最新正文'],
          toolCalls: [],
        },
      },
    })
    resume()
    await pending
    const saved = await store.loadSessionPayloads(SessionId)
    assert.equal(attempts, 2)
    assert.equal(saved.toolResults['tool-1']?.serializedResult, 'tool result')
    assert.deepEqual(saved.assistantMessages.latest?.textBlocks, ['最新正文'])
  } finally {
    resume()
    restoreDataRoot()
    await rm(dataRoot, { recursive: true, force: true })
  }
})

void test('较早会话的chunk和manifest暂存不会覆盖同步新转录，回执准确报告未提交', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-transcript-save-'))
  const restoreDataRoot = useTemporaryDataRoot(dataRoot)
  const store = assembleChatStores().chatStateStore
  // 分片写入由 store 私有的 TimelineChunkFiles 负责；在它写完分片后卡住，模拟较早的异步保存还没提交。
  const chunks = Reflect.get(store, 'chunks') as object
  const originalWriteChunks = Reflect.get(chunks, 'writeChangedChunks').bind(chunks)
  let resume!: () => void
  let entered!: () => void
  const gate = new Promise<void>((resolve) => {
    resume = resolve
  })
  const ready = new Promise<void>((resolve) => {
    entered = resolve
  })
  const snapshot = (text: string): ChatSessionStateSaveSnapshot => ({
    version: 1,
    session: { id: SessionId, activeBranchId: DEFAULT_ACTIVE_BRANCH_ID },
    timelines: [
      {
        key: branchTimelineKey(DEFAULT_ACTIVE_BRANCH_ID),
        messages: [
          { id: 'answer', role: 'assistant', timestamp: 1, blocks: [{ type: 'text', text }] },
        ],
      },
    ],
  })
  Reflect.set(chunks, 'writeChangedChunks', async (...args: unknown[]) => {
    await originalWriteChunks(...args)
    entered()
    await gate
  })
  try {
    const old = store.saveSession(SessionId, snapshot('old'))
    await ready
    assert.deepEqual(store.saveSessionSync(SessionId, snapshot('new')), { status: 'committed' })
    resume()
    assert.deepEqual(await old, { status: 'not-committed', reason: 'not-applied' })
    assert.deepEqual((await store.loadSessionMessages(SessionId))[0]?.blocks, [
      { type: 'text', text: 'new' },
    ])
    assert.deepEqual(await store.saveSession(SessionId, snapshot('new')), { status: 'committed' })
    const invalid = snapshot('bad')
    Reflect.set(invalid, 'version', 0)
    assert.deepEqual(await store.saveSession(SessionId, invalid), {
      status: 'not-committed',
      reason: 'not-applied',
    })
  } finally {
    resume()
    restoreDataRoot()
    await rm(dataRoot, { recursive: true, force: true })
  }
})

void test('并行blob准备失败会等其余准备结束后清理，不发布正文或遗留暂存文件', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-payload-preparation-'))
  const restoreDataRoot = useTemporaryDataRoot(dataRoot)
  const store = assembleChatStores().chatPayloadStore
  const originalWrite = Reflect.get(store, 'writeJsonBlobIfChanged').bind(store)
  const preparations: Array<Promise<void>> = []
  Reflect.set(store, 'writeJsonBlobIfChanged', (...args: unknown[]) => {
    const pending: Promise<void> = originalWrite(...args)
    preparations.push(pending)
    return pending
  })
  const message = {
    messageId: 'good',
    role: 'assistant' as const,
    timestamp: 1,
    textBlocks: ['正文'],
    toolCalls: [],
  }
  const invalid = { ...message, messageId: 'invalid' }
  const circular: unknown[] = []
  circular.push(circular)
  Reflect.set(invalid, 'textBlocks', circular)
  try {
    await assert.rejects(
      store.saveSessionPayloads({
        ...emptySnapshot(),
        assistantMessages: { good: message, invalid },
      })
    )
    // 也等待被测调用启动的全部准备，使旧实现的提前返回/清理竞态确定地暴露。
    await Promise.allSettled(preparations)
    const files = await readdir(storagePathService.getSessionArchivePath(SessionId), {
      recursive: true,
    })
    assert.equal(
      files.some((file) => file.endsWith('.pending')),
      false
    )
    assert.deepEqual((await store.loadSessionPayloads(SessionId)).assistantMessages, {})
    await store.saveSessionPayloads({
      ...emptySnapshot(),
      assistantMessages: { good: message },
    })
    assert.deepEqual((await store.loadSessionPayloads(SessionId)).assistantMessages.good, message)
  } finally {
    restoreDataRoot()
    await rm(dataRoot, { recursive: true, force: true })
  }
})

void test('original tool input survives incremental save and reload while its call remains', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-input-recall-'))
  const restoreDataRoot = useTemporaryDataRoot(dataRoot)
  const key = `ctx-payload:${SessionId}:inputhash`
  const serializedResult = JSON.stringify({ newText: '中文🙂\r\n'.repeat(4000) })
  try {
    const store = assembleChatStores().chatPayloadStore
    await store.saveSessionPayloads({
      ...emptySnapshot(),
      toolResults: {
        [key]: {
          serializedResult,
          displayResult: null,
          toolCallId: 'input:edit-1',
          payloadRef: key,
        },
      },
    })
    const visible: ChatSessionPayloadSnapshot = {
      ...emptySnapshot(),
      assistantMessages: {
        message: {
          role: 'assistant',
          textBlocks: [],
          toolCalls: [
            {
              toolCallId: 'edit-1',
              toolName: 'project:edit',
              args: { __historyInputRef: 'input:edit-1' },
            },
          ],
        },
      },
    }
    await store.saveSessionPayloads(visible, { preserveRuntimePayloads: true })
    const reloaded = assembleChatStores().chatPayloadStore
    assert.equal(
      (await reloaded.loadToolPayload(SessionId, key))?.serializedResult,
      serializedResult
    )
    reloaded.saveSessionPayloadsSync(visible, { preserveRuntimePayloads: true })
    assert.equal(
      (await reloaded.loadToolPayload(SessionId, key))?.serializedResult,
      serializedResult
    )
    await reloaded.saveSessionPayloads(
      {
        ...emptySnapshot(),
        assistantMessages: {
          message: { role: 'assistant', textBlocks: ['another turn'], toolCalls: [] },
        },
      },
      { preserveRuntimePayloads: true }
    )
    assert.equal(await reloaded.loadToolPayload(SessionId, key), null)
  } finally {
    restoreDataRoot()
    await rm(dataRoot, { recursive: true, force: true })
  }
})

void test('file version archives survive renderer updates and restart, then disappear on explicit clear', async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-file-snapshot-'))
  const restoreDataRoot = useTemporaryDataRoot(dataRoot)
  const toolNames = [
    '__file_snapshot__',
    '__file_rename__',
    '__file_observation__',
    '__tool_attempt_input__',
    '__tool_attempt_outcome__',
    '__tool_attempt_claim__',
    '__project_edit_target__',
    '__project_file_reference__',
    '__project_change__',
    '__project_list-page__',
  ]
  const archived = toolNames.map((toolName, index) => ({
    key: `ctx-payload:${SessionId}:filehash${index}`,
    toolName,
    serializedResult: JSON.stringify({
      kind: toolName,
      path: 'src/a.ts',
      revision: 'A',
      content: 'old source',
    }),
  }))
  try {
    const store = assembleChatStores().chatPayloadStore
    await store.saveSessionPayloads({
      ...emptySnapshot(),
      toolResults: Object.fromEntries(
        archived.map(({ key, toolName, serializedResult }) => [
          key,
          {
            serializedResult,
            displayResult: null,
            toolName,
            toolCallId: `file-snapshot:${key}`,
            payloadRef: key,
          },
        ])
      ),
    })
    const visible: ChatSessionPayloadSnapshot = {
      ...emptySnapshot(),
      assistantMessages: {
        message: { role: 'assistant', textBlocks: ['Continuing the task'], toolCalls: [] },
      },
    }
    await store.saveSessionPayloads(visible, { preserveRuntimePayloads: true })
    const reloaded = assembleChatStores().chatPayloadStore
    for (const { key, serializedResult } of archived) {
      assert.equal(
        (await reloaded.loadToolPayload(SessionId, key))?.serializedResult,
        serializedResult
      )
    }
    reloaded.saveSessionPayloadsSync(visible, { preserveRuntimePayloads: true })
    for (const { key, serializedResult } of archived) {
      assert.equal(
        (await reloaded.loadToolPayload(SessionId, key))?.serializedResult,
        serializedResult
      )
    }
    await reloaded.saveSessionPayloads(emptySnapshot(), {
      preserveRuntimePayloads: true,
    })
    for (const { key } of archived)
      assert.equal(await reloaded.loadToolPayload(SessionId, key), null)
  } finally {
    restoreDataRoot()
    await rm(dataRoot, { recursive: true, force: true })
  }
})
