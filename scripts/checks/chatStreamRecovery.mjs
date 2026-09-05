#!/usr/bin/env bun
// 用途：真实 Desktop Pacer / 会话序列化 / StateStore / 恢复日志的组合回归；只写独占临时数据根。
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  StreamRecoveryStore,
  listStreamRecoveryPaths,
} from '../../src/main/storage/chat/StreamRecoveryStore'
import { ChatStateStore } from '../../src/main/storage/chat/StateStore'
import { storagePathService } from '../../src/main/storage/core/PathService'
import { ChatStreamProjectionCheckpoint } from '../../src/renderer/src/hooks/chat/runtime/models/ChatStreamProjectionCheckpoint'
import { ChatStreamIngressOrder } from '../../src/renderer/src/hooks/chat/runtime/models/ChatStreamIngressOrder'
import { createDesktopChatStreamPacer } from '../../src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamPacer'
import { replayChatStreamProjectionItem } from '../../src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingEventApplicators'
import { createSession } from '../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  serializeSessionForDiskSnapshot,
  restoreSessionFromDisk,
} from '../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import {
  applyDeltaToSession,
  applyReasoningDeltaToSession,
} from '../../src/renderer/src/hooks/chat/state/stream/chatStreamTextState'
import { readChatStreamRecoveryCheckpoint } from '../../src/shared/conversation/ChatStreamRecoveryCheckpoint'

const root = await mkdtemp(join(tmpdir(), 'velaros-stream-recovery-'))
process.env.VELAROS_DATA_ROOT = root
const fileName = 'stream-recovery-v1.jsonl'
const errors = []
const pathOf = (id) => join(storagePathService.getSessionArchivePath(id), fileName)
const createRecovery = () =>
  new StreamRecoveryStore({
    pathOf,
    listPaths: () =>
      listStreamRecoveryPaths(storagePathService.getChatSessionsPath(), fileName, (error) =>
        errors.push(error)
      ),
    reportError: (error) => errors.push(error),
    batchDelayMs: 60_000,
  })
const store = new ChatStateStore()
const terminal = { type: 'end' }
const visibleText = (session) =>
  session.messages
    .flatMap((message) => message.blocks)
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('')
async function persistOperations(recovery, operations) {
  const settled = Promise.allSettled(operations)
  await recovery.flush()
  return (await settled).map((result) => {
    if (result.status === 'rejected') throw result.reason
    return result.value
  })
}
function createProjection(initialSession) {
  let session = initialSession
  const checkpoint = new ChatStreamProjectionCheckpoint(session.streamRecoveryCheckpoint)
  const frames = []
  const appliedEvents = []
  const publish = () => {
    session = { ...session, streamRecoveryCheckpoint: checkpoint.snapshot() }
  }
  const applyText = (_id, text) => {
    session = applyDeltaToSession(session, text)
    checkpoint.consumeText('text', text.length)
    publish()
  }
  const applyEvent = (_id, event) => {
    appliedEvents.push(event.type)
    if (event.type === 'reasoning') session = applyReasoningDeltaToSession(session, event.payload)
  }
  const pacer = createDesktopChatStreamPacer(
    {
      applicator: { applyLive: applyEvent, applyDeferredLive: applyEvent, applyCached: applyEvent },
      registry: { isSessionStreaming: () => true },
      typing: { applyTextChunk: applyText, appendPendingText: applyText },
    },
    {
      checkpointFor: () => checkpoint,
      publishCheckpoint: publish,
      timers: {
        nextFrame(callback) {
          const entry = { callback, cancelled: false }
          frames.push(entry)
          return {
            cancel() {
              entry.cancelled = true
            },
          }
        },
      },
    }
  )
  return {
    pacer,
    checkpoint,
    appliedEvents,
    applyText,
    applyEvent,
    publish,
    session: () => session,
    frame(time = 0) {
      let entry = frames.shift()
      while (entry?.cancelled) entry = frames.shift()
      assert.ok(entry, '应存在真实 Pacer 排定的下一帧')
      entry.callback(time)
    },
  }
}

const checks = []
function check(name, fn) {
  checks.push([name, fn])
}

check(
  '真实 Pacer 半条正文 → serialize → StateStore → restore → WAL 后缀，既不丢也不重复',
  async () => {
    const id = 'half-text'
    const fullText = 'abcdefghijklmnopqrstuvwxyz'.repeat(8)
    const recovery = createRecovery()
    await persistOperations(recovery, [
      recovery.start(id),
      recovery.appendDelta(id, fullText),
      recovery.appendEvent(id, terminal),
    ])
    const live = createProjection(createSession({ id }))
    live.pacer.enqueueText(id, 1, fullText)
    live.pacer.enqueueLiveEvent(id, 2, terminal)
    live.frame()
    const prefix = visibleText(live.session())
    assert.ok(prefix.length > 0 && prefix.length < fullText.length)
    assert.deepEqual(live.checkpoint.snapshot().partialText, [
      { sequence: 1, offset: prefix.length },
    ])
    assert.equal(live.checkpoint.snapshot().sequence, 0, '入队/收到 end 不能确认未显示的正文')
    assert.deepEqual(await store.saveSession(id, serializeSessionForDiskSnapshot(live.session())), {
      status: 'committed',
    })
    live.pacer.clearSession(id) // 模拟 renderer 退出；只有已保存投影可以带到新进程。

    const diskEntry = (await new ChatStateStore().loadAllSessions()).find(
      (entry) => entry.sessionId === id
    )
    assert.ok(diskEntry)
    const restored = restoreSessionFromDisk(JSON.parse(diskEntry.data))
    assert.equal(visibleText(restored), prefix)
    assert.deepEqual(restored.streamRecoveryCheckpoint.partialText, [
      { sequence: 1, offset: prefix.length },
    ])
    const freshRecovery = createRecovery()
    const [snapshot] = await freshRecovery.getSnapshots([
      { sessionId: id, afterSequence: restored.streamRecoveryCheckpoint.sequence },
    ])
    assert.equal(snapshot.items.length, 2)
    const replay = createProjection(restored)
    const ingress = new ChatStreamIngressOrder(restored.streamRecoveryCheckpoint)
    for (const original of snapshot.items.flatMap((item) => ingress.ingest(item))) {
      replayChatStreamProjectionItem({
        sessionId: id,
        original,
        checkpoint: replay.checkpoint,
        session: replay.session(),
        apply: (_sessionId, item) => {
          if (item.kind === 'delta') replay.applyText(id, item.text)
          else replay.applyEvent(id, item.event)
        },
        publish: replay.publish,
      })
    }
    assert.equal(visibleText(replay.session()), fullText)
    assert.equal(replay.checkpoint.snapshot().sequence, 2)
    assert.deepEqual(
      await store.saveSession(id, serializeSessionForDiskSnapshot(replay.session())),
      { status: 'committed' }
    )
    await freshRecovery.acknowledge(id, 2)
    assert.deepEqual(await createRecovery().getSnapshots([{ sessionId: id }]), [])
    assert.equal(
      (
        await persistOperations(freshRecovery, [
          freshRecovery.start(id),
          freshRecovery.appendDelta(id, 'next'),
        ])
      )[1],
      3
    )
    await freshRecovery.closeSession(id)
  }
)

check('新 turn 前真实 Pacer flush 保留旧 backlog/终态，字符不归属下一轮', async () => {
  const id = 'turn-boundary'
  const projection = createProjection(createSession({ id }))
  projection.pacer.enqueueText(id, 1, 'AAAA')
  projection.pacer.enqueueLiveEvent(id, 2, terminal)
  projection.pacer.flushImmediate(id)
  projection.pacer.clearSession(id)
  projection.pacer.enqueueText(id, 3, 'BBBB')
  projection.pacer.flushImmediate(id)
  assert.equal(visibleText(projection.session()), 'AAAABBBB')
  assert.equal(projection.checkpoint.snapshot().sequence, 3)
  assert.deepEqual(projection.appliedEvents, ['end'])
  projection.pacer.clearSession(id)
})

check('真实 Pacer 思考 partial offset 只确认实际输出字符', () => {
  const id = 'thinking'
  const projection = createProjection(createSession({ id }))
  const text = 'abcdefgh'.repeat(30)
  projection.pacer.enqueueLiveEvent(id, 1, { type: 'reasoning', payload: { id: 'reason', text } })
  projection.frame()
  const shown = projection.session().messages.at(-1).blocks.at(-1).text
  assert.ok(shown.length > 0 && shown.length < text.length)
  assert.deepEqual(projection.checkpoint.snapshot().partialText, [
    { sequence: 1, offset: shown.length },
  ])
  projection.pacer.flushImmediate(id)
  assert.equal(projection.checkpoint.snapshot().sequence, 1)
  projection.pacer.clearSession(id)
})

check('乱序 ingress 先收到 2 后收到 1 仍投影全部输入', () => {
  const ingress = new ChatStreamIngressOrder()
  assert.deepEqual(ingress.ingest({ kind: 'event', sequence: 2, event: terminal }), [])
  assert.deepEqual(
    ingress.ingest({ kind: 'delta', sequence: 1, text: 'a' }).map((item) => item.sequence),
    [1, 2]
  )
})

check('非法 ack 不毒化 writer；后台 run 确认不能跨过未持久化前轮', async () => {
  const id = 'ack-gap'
  const recovery = createRecovery()
  await persistOperations(recovery, [
    recovery.start(id),
    recovery.appendDelta(id, 'old'),
    recovery.appendEvent(id, terminal),
  ])
  await assert.rejects(recovery.acknowledge(id, 100))
  const [boundary] = await persistOperations(recovery, [
    recovery.start(id),
    recovery.appendDelta(id, 'new'),
    recovery.appendEvent(id, terminal),
  ])
  assert.equal(boundary, 2)
  await recovery.acknowledge(id, 4, boundary)
  assert.equal((await recovery.getSnapshots([{ sessionId: id }]))[0].items.length, 4)
  await recovery.acknowledge(id, 2, 0)
  await recovery.acknowledge(id, 4, boundary)
  assert.deepEqual(await recovery.getSnapshots([{ sessionId: id }]), [])
  await recovery.closeSession(id)
})

check('宿主重启保留完整行，截断尾行只报告并显式中断旧运行', async () => {
  const id = 'torn-tail'
  const recovery = createRecovery()
  await persistOperations(recovery, [recovery.start(id), recovery.appendDelta(id, 'durable')])
  await writeFile(pathOf(id), `${await readFile(pathOf(id), 'utf8')}{"kind":"delta"`, 'utf8')
  const fresh = createRecovery()
  const [snapshot] = await fresh.getSnapshots([{ sessionId: id }])
  assert.equal(snapshot.isStreaming, false)
  assert.equal(snapshot.items[0].text, 'durable')
  assert.equal(snapshot.items.at(-1).event.type, 'error')
  assert.equal(snapshot.items.at(-1).event.payload.code, 'EXECUTION_INTERRUPTED')
  await fresh.closeSession(id)
})

check('删除等待 writer/load 收敛，迟到 start/read 不复活；显式新任务可重开', async () => {
  const id = 'deleted'
  const recovery = createRecovery()
  const pending = recovery.start(id)
  const rejected = assert.rejects(pending)
  await recovery.closeSession(id)
  await rejected
  assert.throws(() => recovery.start(id))
  assert.deepEqual(await recovery.getSnapshots([{ sessionId: id }]), [])
  await assert.rejects(readFile(pathOf(id)), { code: 'ENOENT' })
  recovery.reopenSession(id)
  await persistOperations(recovery, [recovery.start(id), recovery.appendDelta(id, 'new task')])
  await recovery.closeSession(id)
})

check('损坏的单个目录不阻断健康日志；持久化失败诚实拒绝', async () => {
  const id = 'healthy'
  const recovery = createRecovery()
  await persistOperations(recovery, [
    recovery.start(id),
    recovery.appendDelta(id, 'healthy'),
    recovery.appendEvent(id, terminal),
  ])
  const malformed = join(storagePathService.getChatSessionsPath(), 'bad-member')
  await mkdir(malformed, { recursive: true })
  await writeFile(join(malformed, 'archive'), 'not a directory')
  const snapshots = await createRecovery().getSnapshots()
  assert.ok(snapshots.some((snapshot) => snapshot.sourceSessionId === id))
  const blocked = join(root, 'blocked-file')
  await writeFile(blocked, 'not a directory')
  const failed = new StreamRecoveryStore({
    pathOf: () => join(blocked, 'journal'),
    listPaths: async () => [],
    reportError: (error) => errors.push(error),
  })
  const result = Promise.allSettled([
    failed.start('blocked'),
    failed.appendDelta('blocked', 'never confirmed'),
  ])
  await assert.rejects(failed.flush())
  assert.ok((await result).every((entry) => entry.status === 'rejected'))
  await recovery.closeSession(id)
})

check('损坏的 checkpoint 数组字段不使恢复崩溃', () => {
  assert.deepEqual(
    readChatStreamRecoveryCheckpoint({
      version: 1,
      sequence: 0,
      appliedSequences: 'invalid',
      partialText: [null],
    }),
    {
      version: 1,
      sequence: 0,
      appliedSequences: [],
      partialText: [],
    }
  )
})

check('reload 后实时尾事件触发缺口恢复，只重放尚未保存的正文后缀', () => {
  const id = 'partial-gap'
  const restored = {
    ...applyDeltaToSession(createSession({ id }), 'abc'),
    streamRecoveryCheckpoint: {
      version: 1,
      sequence: 0,
      appliedSequences: [],
      partialText: [{ sequence: 1, offset: 3 }],
    },
  }
  const projection = createProjection(restored)
  const ingress = new ChatStreamIngressOrder(restored.streamRecoveryCheckpoint)
  assert.deepEqual(ingress.ingest({ kind: 'event', sequence: 2, event: terminal }), [])

  // gap 与初始恢复共用的入口先排空此前实时队列，再使用同一个实际后缀投影函数。
  projection.pacer.flushImmediate(id)
  for (const original of ingress.ingest({ kind: 'delta', sequence: 1, text: 'abcdef' })) {
    replayChatStreamProjectionItem({
      sessionId: id,
      original,
      checkpoint: projection.checkpoint,
      session: projection.session(),
      apply: (_sessionId, item) => {
        if (item.kind === 'delta') projection.applyText(id, item.text)
        else projection.applyEvent(id, item.event)
      },
      publish: projection.publish,
    })
  }
  assert.equal(visibleText(projection.session()), 'abcdef')
  assert.equal(projection.checkpoint.snapshot().sequence, 2)
  assert.deepEqual(projection.checkpoint.snapshot().partialText, [])
  assert.deepEqual(projection.appliedEvents, ['end'])
  projection.pacer.clearSession(id)
})

check('快照回放先排空实时 Pacer backlog，文本顺序与确认序号一致', () => {
  const id = 'live-snapshot-overlap'
  const projection = createProjection(createSession({ id }))
  const ingress = new ChatStreamIngressOrder()
  for (const item of ingress.ingest({ kind: 'delta', sequence: 1, text: 'AAA' })) {
    projection.pacer.enqueueText(id, item.sequence, item.text)
  }
  assert.equal(visibleText(projection.session()), '')
  assert.equal(projection.checkpoint.snapshot().sequence, 0)

  projection.pacer.flushImmediate(id)
  assert.equal(visibleText(projection.session()), 'AAA')
  assert.equal(projection.checkpoint.snapshot().sequence, 1)
  const snapshot = [
    { kind: 'delta', sequence: 1, text: 'AAA' },
    { kind: 'delta', sequence: 2, text: 'BBB' },
    { kind: 'event', sequence: 3, event: terminal },
  ]
  for (const original of snapshot.flatMap((item) => ingress.ingest(item))) {
    replayChatStreamProjectionItem({
      sessionId: id,
      original,
      checkpoint: projection.checkpoint,
      session: projection.session(),
      apply: (_sessionId, item) => {
        if (item.kind === 'delta') projection.applyText(id, item.text)
        else projection.applyEvent(id, item.event)
      },
      publish: projection.publish,
    })
  }
  assert.equal(visibleText(projection.session()), 'AAABBB')
  assert.equal(projection.checkpoint.snapshot().sequence, 3)
  assert.deepEqual(projection.appliedEvents, ['end'])
  projection.pacer.clearSession(id)
})

try {
  for (const [name, fn] of checks) {
    await fn()
    console.log(`PASS ${name}`)
  }
  console.log(`chat stream recovery: ${checks.length}/${checks.length} passed`)
} finally {
  await rm(root, { recursive: true, force: true })
}
