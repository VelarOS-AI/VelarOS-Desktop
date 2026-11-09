#!/usr/bin/env bun
// 用途：真实 Desktop Pacer / 会话序列化 / StateStore / 恢复日志的组合回归；只写独占临时数据根。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { StreamRecoveryStore } from '../../src/main/application/state/StreamRecoveryStore'
import { assembleChatStores } from '../../src/main/bootstrap/assembly/chatStores'
import { storagePathService } from '../../src/main/bootstrap/assembly/SharedResources'
import { ChatStreamEventApplicator } from '../../src/renderer/src/hooks/chat/runtime/ChatStreamEventApplicator'
import { replayChatStreamProjectionItem } from '../../src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingEventApplicators'
import { createDesktopChatStreamPacer } from '../../src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamPacer'
import { ChatStreamIngressOrder } from '../../src/renderer/src/hooks/chat/runtime/models/ChatStreamIngressOrder'
import { ChatStreamProjectionCheckpoint } from '../../src/renderer/src/hooks/chat/runtime/models/ChatStreamProjectionCheckpoint'
import { createSession } from '../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDiskSnapshot,
} from '../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import { conversationNoticeText } from '../../src/renderer/src/hooks/chat/state/stream/chatStreamConversationContentState'
import { readChatStreamRecoveryCheckpoint } from '../../src/shared/conversation/ChatStreamRecoveryCheckpoint'

const root = await mkdtemp(join(tmpdir(), 'velaros-stream-recovery-'))
process.env.VELAROS_DATA_ROOT = root
const fileName = 'stream-recovery-v1.jsonl'
const errors = []
const pathOf = (id) => join(storagePathService.getSessionArchivePath(id), fileName)
const createRecovery = () =>
  new StreamRecoveryStore({
    pathOf,
    sessionsRoot: () => storagePathService.getChatSessionsPath(),
    reportError: (error) => errors.push(error),
    batchDelayMs: 60_000,
  })
const store = assembleChatStores().chatStateStore
const terminal = { type: 'end' }
/** 一次运行里某个回合的正文快照：preview 原位刷新，accepted 定稿。 */
const text = (value, phase = 'preview') => ({
  type: 'notice',
  kind: 'conversation-text',
  payload: {
    id: 'conversation:run-1:turn-1',
    runId: 'run-1',
    turnId: 'turn-1',
    phase,
    text: value,
  },
})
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
    return typeof result.value === 'number' ? result.value : result.value.sequence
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
  // 真实应用器只回放通过当前协议校验的事件。
  const pending = { pendingDonePayload: null, pendingStreamEnd: false }
  const applicator = new ChatStreamEventApplicator({
    clearPendingStreamState: () => {},
    finalizePendingStop: () => {},
    getPendingStreamState: () => pending,
    isSessionStreaming: () => true,
    locale: 'zh-CN',
    markSessionStreaming: () => {},
    updateSession: (_id, updater) => {
      session = updater(session)
    },
  })
  const applyEvent = (id, event) => {
    appliedEvents.push(event.type)
    applicator.applyCached(id, event)
  }
  const pacer = createDesktopChatStreamPacer(
    {
      applicator: { applyLive: applyEvent, applyCached: applyEvent },
      registry: { isSessionStreaming: () => true },
    },
    {
      checkpointFor: () => checkpoint,
      publishCheckpoint: publish,
      shownText: (_id, event) => conversationNoticeText(session, event),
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
  const replay = (items) => {
    const ingress = new ChatStreamIngressOrder(session.streamRecoveryCheckpoint)
    for (const original of items.flatMap((item) => ingress.ingest(item))) {
      replayChatStreamProjectionItem({
        sessionId: session.id,
        original,
        checkpoint,
        apply: (_sessionId, item) => {
          if (item.kind === 'event') applyEvent(session.id, item.event)
        },
        publish,
      })
    }
  }
  return {
    pacer,
    checkpoint,
    appliedEvents,
    replay,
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
  '真实 Pacer 放出一半事件 → serialize → StateStore → restore → WAL 后缀，既不丢也不重复',
  async () => {
    const id = 'half-run'
    const recovery = createRecovery()
    await persistOperations(recovery, [
      recovery.start(id),
      recovery.recordEvent(id, text('Hel')),
      recovery.recordEvent(id, text('Hello', 'accepted')),
      recovery.recordEvent(id, terminal),
    ])
    const live = createProjection(
      createSession({ id, personId: '161b34e3-8fd1-4d55-b353-b2b8369e378f' })
    )
    live.pacer.enqueueLiveEvent(id, 1, text('Hel'))
    live.pacer.enqueueLiveEvent(id, 2, text('Hello', 'accepted'))
    live.pacer.enqueueLiveEvent(id, 3, terminal)
    live.frame(0)
    const first = visibleText(live.session())
    assert.ok(first.length < 3 && 'Hel'.startsWith(first), `正文按帧逐字揭示：${first}`)
    assert.equal(live.checkpoint.snapshot().sequence, 0, '快照没揭示完整不能确认')
    for (let time = 17; visibleText(live.session()) !== 'Hel' && time < 2000; time += 17)
      live.frame(time)
    assert.equal(visibleText(live.session()), 'Hel')
    assert.equal(live.checkpoint.snapshot().sequence, 1, '入队/收到 end 不能确认未应用的事件')
    assert.deepEqual(await store.saveSession(id, serializeSessionForDiskSnapshot(live.session())), {
      status: 'committed',
    })
    live.pacer.clearSession(id) // 模拟 renderer 退出；只有已保存投影可以带到新进程。

    const diskEntry = (await assembleChatStores().chatStateStore.loadAllSessions()).find(
      (entry) => entry.sessionId === id
    )
    assert.ok(diskEntry)
    const restored = restoreSessionFromDisk(JSON.parse(diskEntry.data), diskEntry.payloads)
    assert.equal(restored.streamRecoveryCheckpoint.sequence, 1)
    const freshRecovery = createRecovery()
    const [snapshot] = await freshRecovery.getSnapshots([
      { sessionId: id, afterSequence: restored.streamRecoveryCheckpoint.sequence },
    ])
    assert.equal(snapshot.items.length, 2)
    const replay = createProjection(restored)
    replay.replay(snapshot.items)
    assert.equal(visibleText(replay.session()), 'Hello')
    assert.equal(replay.checkpoint.snapshot().sequence, 3)
    assert.deepEqual(replay.appliedEvents, ['notice', 'end'])
    assert.deepEqual(
      await store.saveSession(id, serializeSessionForDiskSnapshot(replay.session())),
      { status: 'committed' }
    )
    await freshRecovery.acknowledge(id, 3)
    assert.deepEqual(await createRecovery().getSnapshots([{ sessionId: id }]), [])
    assert.equal(
      (
        await persistOperations(freshRecovery, [
          freshRecovery.start(id),
          freshRecovery.recordEvent(id, text('next')),
        ])
      )[1],
      4
    )
    await freshRecovery.closeSession(id)
  }
)

check('新 turn 前真实 Pacer flush 放完旧积压与终态，事件不归属下一轮', () => {
  const id = 'turn-boundary'
  const projection = createProjection(
    createSession({ id, personId: '161b34e3-8fd1-4d55-b353-b2b8369e378f' })
  )
  projection.pacer.enqueueLiveEvent(id, 1, text('AAAA', 'accepted'))
  projection.pacer.enqueueLiveEvent(id, 2, terminal)
  projection.pacer.flushImmediate(id)
  projection.pacer.clearSession(id)
  assert.equal(visibleText(projection.session()), 'AAAA')
  assert.equal(projection.checkpoint.snapshot().sequence, 2)
  assert.deepEqual(projection.appliedEvents, ['notice', 'end'])
})

check('乱序 ingress 先收到 2 后收到 1 仍投影全部输入', () => {
  const ingress = new ChatStreamIngressOrder()
  assert.deepEqual(ingress.ingest({ kind: 'event', sequence: 2, event: terminal }), [])
  assert.deepEqual(
    ingress.ingest({ kind: 'event', sequence: 1, event: text('a') }).map((item) => item.sequence),
    [1, 2]
  )
})

check('非当前协议的恢复项拒绝读取并保留原日志', async () => {
  const id = 'unsupported-log'
  const recovery = createRecovery()
  await persistOperations(recovery, [recovery.start(id), recovery.recordEvent(id, text('new'))])
  await recovery.close()
  const bytes =
    (await readFile(pathOf(id), 'utf8')) +
    JSON.stringify({ kind: 'delta', sequence: 2, text: 'obsolete' }) +
    '\n'
  await writeFile(pathOf(id), bytes)
  const fresh = createRecovery()
  await assert.rejects(fresh.getSnapshots([{ sessionId: id }]), { code: 'STORAGE_READ_FAILED' })
  await assert.rejects(fresh.close(), AggregateError)
  assert.equal(await readFile(pathOf(id), 'utf8'), bytes)
})

check('非法 ack 不毒化 writer；后台 run 确认不能跨过未持久化前轮', async () => {
  const id = 'ack-gap'
  const recovery = createRecovery()
  await persistOperations(recovery, [
    recovery.start(id),
    recovery.recordEvent(id, text('old')),
    recovery.recordEvent(id, terminal),
  ])
  await assert.rejects(recovery.acknowledge(id, 100))
  const [boundary] = await persistOperations(recovery, [
    recovery.start(id),
    recovery.recordEvent(id, text('new')),
    recovery.recordEvent(id, terminal),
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
  await persistOperations(recovery, [recovery.start(id), recovery.recordEvent(id, text('durable'))])
  await writeFile(pathOf(id), `${await readFile(pathOf(id), 'utf8')}{"kind":"event"`, 'utf8')
  const fresh = createRecovery()
  const [snapshot] = await fresh.getSnapshots([{ sessionId: id }])
  assert.equal(snapshot.isStreaming, false)
  assert.equal(snapshot.items[0].event.payload.text, 'durable')
  assert.equal(snapshot.items.at(-1).event.type, 'error')
  assert.equal(snapshot.items.at(-1).event.payload.code, 'EXECUTION_INTERRUPTED')
  await fresh.closeSession(id)
})

check('删除等待 writer/load 收敛，迟到 start/read 不复活', async () => {
  const id = 'deleted'
  const recovery = createRecovery()
  const pending = recovery.start(id)
  const rejected = assert.rejects(pending)
  await recovery.closeSession(id)
  await rejected
  await assert.rejects(recovery.start(id))
  assert.deepEqual(await recovery.getSnapshots([{ sessionId: id }]), [])
  await assert.rejects(readFile(pathOf(id)), { code: 'ENOENT' })
})

check('损坏的单个目录不阻断健康日志；持久化失败诚实拒绝', async () => {
  const id = 'healthy'
  const recovery = createRecovery()
  await persistOperations(recovery, [
    recovery.start(id),
    recovery.recordEvent(id, text('healthy')),
    recovery.recordEvent(id, terminal),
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
    sessionsRoot: () => join(root, 'no-recovery-sessions'),
    reportError: (error) => errors.push(error),
  })
  const result = Promise.allSettled([
    failed.start('blocked'),
    failed.recordEvent('blocked', text('never confirmed')),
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
    }),
    {
      version: 1,
      sequence: 0,
      appliedSequences: [],
    }
  )
})

check('快照回放先排空实时 Pacer 积压，事件顺序与确认序号一致', () => {
  const id = 'live-snapshot-overlap'
  const projection = createProjection(
    createSession({ id, personId: '161b34e3-8fd1-4d55-b353-b2b8369e378f' })
  )
  projection.pacer.enqueueLiveEvent(id, 1, text('AAA'))
  assert.equal(visibleText(projection.session()), '')
  assert.equal(projection.checkpoint.snapshot().sequence, 0)

  projection.pacer.flushImmediate(id)
  assert.equal(visibleText(projection.session()), 'AAA')
  assert.equal(projection.checkpoint.snapshot().sequence, 1)
  projection.replay([
    { kind: 'event', sequence: 1, event: text('AAA') },
    { kind: 'event', sequence: 2, event: text('AAABBB', 'accepted') },
    { kind: 'event', sequence: 3, event: terminal },
  ])
  assert.equal(visibleText(projection.session()), 'AAABBB')
  assert.equal(projection.checkpoint.snapshot().sequence, 3)
  assert.deepEqual(projection.appliedEvents, ['notice', 'notice', 'end'])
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
