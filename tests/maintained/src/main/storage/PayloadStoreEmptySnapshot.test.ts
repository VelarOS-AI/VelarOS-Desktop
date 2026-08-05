/**
 * 会话 payload 的「显式清空」路径（v3 · R4）。
 *
 * `preserveContentAddressedToolResults` 是给 renderer **增量保存**用的：renderer 只带可见
 * transcript 引用的键，内核折叠信封指向的原文 blob（`ctx-payload:` / `ctx-user-payload:`）不在
 * 其中，不 merge 就会被 GC，`context:recall` 当场变死链（审计 U32）。
 *
 * 但"保留"只对增量保存成立：用户清空会话时 renderer 送上来一份空快照，无条件把 user blob 塞回去
 * 会让 merge 结果恒非空 → `isEmptySnapshot → rm(root)` 分支再也走不到 → payload 根目录不再被
 * 清理、用户长文 blob 随会话永久驻留磁盘。本电池把这两条路径的分界钉死。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { ChatSessionPayloadSnapshot } from '@velaros-ai/agent/protocol'

import {
  ChatPayloadStore,
  PayloadRootDirectoryName,
} from '../../../../../apps/desktop/src/main/storage/chat/PayloadStore'
import { storagePathService } from '../../../../../apps/desktop/src/main/storage/core/PathService'

const SessionId = 'session-payload-empty'
const UserBlobKey = `ctx-user-payload:${SessionId}:hash-1`

function emptySnapshot(): ChatSessionPayloadSnapshot {
  return { sessionId: SessionId, userMessages: {}, assistantMessages: {}, toolResults: {} }
}

void test('增量保存保留超大 user 正文 blob，显式清空则连它一起清掉（R4）', async () => {
  // 数据根必须在 storagePathService 首次解析之前落定（解析惰性发生在第一次取路径时）。
  const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-payload-store-'))
  process.env.VELAROS_DATA_ROOT = dataRoot
  const store = new ChatPayloadStore()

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
      { preserveContentAddressedToolResults: true }
    )
    const afterIncremental = await store.loadSessionPayloads(SessionId)
    assert.ok(
      Object.keys(afterIncremental.userMessages).includes(UserBlobKey),
      '增量保存丢掉 user blob 会让召回指引变死链（U32）'
    )

    // ② 显式清空：空快照就该清空，包括 user blob——否则 rm(root) 分支永远走不到。
    await store.saveSessionPayloads(emptySnapshot(), {
      preserveContentAddressedToolResults: true,
    })
    const afterClear = await store.loadSessionPayloads(SessionId)
    assert.deepEqual(Object.keys(afterClear.userMessages), [])
    assert.deepEqual(Object.keys(afterClear.toolResults), [])
    assert.equal(existsSync(payloadRoot), false, 'payload 根目录必须随空快照被删掉')
  } finally {
    await rm(dataRoot, { recursive: true, force: true })
  }
})
