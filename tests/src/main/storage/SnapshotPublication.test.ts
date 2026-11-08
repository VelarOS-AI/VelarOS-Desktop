import assert from 'node:assert/strict'
import * as fileSystem from 'node:fs'
import * as files from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type { ChatSessionStateSaveSnapshot } from '@velaros/ipc'
import { spyOn } from 'bun:test'

import { ChatStateStore } from '@main/application/state/ChatStateStore'
import { getMessagePayloadPath, hashJson } from '@main/utils/history'

async function fixture() {
  const root = await files.mkdtemp(join(tmpdir(), 'velaros-snapshot-publication-'))
  const member = join(root, 'session')
  const archive = join(member, 'archive')
  const state = new ChatStateStore({
    paths: {
      getSessionArchivePath: () => archive,
      getMemberSessionPath: () => member,
      getChatSessionsPath: () => root,
    },
    isTurnInput: (message) => message.role === 'user',
  })
  return {
    root,
    member,
    archive,
    state,
    dispose: () => files.rm(root, { recursive: true, force: true }),
  }
}

function snapshot(text: string): ChatSessionStateSaveSnapshot {
  return {
    version: 2,
    session: { title: text, activeBranchId: 'main' },
    timeline: {
      key: 'branch:main',
      messagePaging: null,
      messages: [{ id: 'message', role: 'user', timestamp: 1, blocks: [{ type: 'text', text }] }],
    },
    workerThreads: [],
    payloads: { message: text },
  }
}

function holdRead(state: ChatStateStore) {
  const chunks = Reflect.get(state, 'chunks') as object
  const load = Reflect.get(chunks, 'loadMessageRange').bind(chunks)
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let first = true
  Reflect.set(chunks, 'loadMessageRange', async (...args: unknown[]) => {
    const messages = await load(...args)
    if (first) {
      first = false
      entered.resolve()
      await release.promise
    }
    return messages
  })
  return { entered: entered.promise, release: release.resolve }
}

void test('a sync snapshot keeps old reader objects until its exact response finishes hydration', async () => {
  const f = await fixture()
  await f.state.saveSession('session', snapshot('reader-original'))
  const gate = holdRead(f.state)
  const reading = f.state.loadSession('session')
  try {
    await gate.entered
    f.state.saveSessionSync('session', snapshot('writer-current'))
    const old = getMessagePayloadPath(
      f.archive,
      hashJson({ version: 2, payload: 'reader-original' })
    )
    assert.equal(fileSystem.existsSync(old), true)
    gate.release()
    assert.deepEqual((await reading)!.payloads, { message: 'reader-original' })
    assert.equal(fileSystem.existsSync(old), false)
    assert.deepEqual((await f.state.loadSession('session'))!.payloads, {
      message: 'writer-current',
    })
  } finally {
    gate.release()
    await Promise.allSettled([reading])
    await f.dispose()
  }
})

void test('a stale successful cleanup never deletes a newer visible root whose publication acknowledgement failed', async () => {
  const f = await fixture()
  await f.state.saveSession('session', snapshot('reader-original'))
  const gate = holdRead(f.state)
  const reading = f.state.loadSession('session')
  const manifest = join(f.archive, 'manifest.json')
  const originalRename = fileSystem.renameSync
  const failure = Object.assign(new Error('IO failure after actual root publication'), {
    code: 'EIO',
  })
  let restoreRename: (() => void) | undefined
  try {
    await gate.entered
    f.state.saveSessionSync('session', snapshot('last-acknowledged'))
    const rename = spyOn(fileSystem, 'renameSync').mockImplementation((from, to) => {
      originalRename(from, to)
      // 文件已经由真实 rename 发布；错误出口不能凭回执假设旧根还在。
      if (to === manifest) throw failure
    })
    restoreRename = () => rename.mockRestore()
    assert.throws(
      () => f.state.saveSessionSync('session', snapshot('visible-but-unacknowledged')),
      (error) => error === failure
    )
    rename.mockRestore()
    restoreRename = undefined
    assert.equal(
      JSON.parse(await files.readFile(manifest, 'utf8')).session.title,
      'visible-but-unacknowledged'
    )
    gate.release()
    assert.deepEqual((await reading)!.payloads, { message: 'reader-original' })
    assert.deepEqual((await f.state.loadSession('session'))!.payloads, {
      message: 'visible-but-unacknowledged',
    })
    // 同一盘面重试补足确认，再由实际成功根清理旧对象。
    assert.deepEqual(f.state.saveSessionSync('session', snapshot('visible-but-unacknowledged')), {
      status: 'committed',
    })
    assert.equal((await files.readdir(join(f.archive, 'payloads'))).length, 1)
  } finally {
    restoreRename?.()
    gate.release()
    await Promise.allSettled([reading])
    await f.dispose()
  }
})

void test('closing without successful deletion rejects reads, and failed removal cannot masquerade as absence', async () => {
  const f = await fixture()
  await f.state.saveSession('session', snapshot('retain after failed delete'))
  const manifest = join(f.archive, 'manifest.json')
  const prior = await files.readFile(manifest, 'utf8')
  const originalRemove = files.rm
  const failure = Object.assign(new Error('member directory removal denied'), { code: 'EACCES' })
  const remove = spyOn(files, 'rm').mockImplementation(async (path, options) => {
    if (path === f.member) throw failure
    return originalRemove(path, options)
  })
  try {
    await assert.rejects(f.state.deleteSession('session'), (error) => error === failure)
    assert.equal(await files.readFile(manifest, 'utf8'), prior)
    await assert.rejects(f.state.loadSession('session'), { code: 'STORAGE_RESOURCE_CLOSED' })
    await assert.rejects(f.state.loadWorkerThreadDetail('session', 'missing'), {
      code: 'STORAGE_RESOURCE_CLOSED',
    })
    await assert.rejects(f.state.loadOlderMessages('session', 1, 1), {
      code: 'STORAGE_RESOURCE_CLOSED',
    })
    remove.mockRestore()
    await f.state.deleteSession('session')
    assert.equal(await f.state.loadSession('session'), null)
    assert.deepEqual(await f.state.loadWorkerThreadDetail('session', 'missing'), {
      workerThread: null,
      payloads: {},
    })
    assert.deepEqual((await f.state.loadOlderMessages('session', 1, 1)).messages, [])
    assert.equal(fileSystem.existsSync(f.member), false)
  } finally {
    remove.mockRestore()
    await f.dispose()
  }
})

void test('garbage collection failure leaves an acknowledged root readable and retries on the next success', async () => {
  const f = await fixture()
  await f.state.saveSession('session', snapshot('old unreferenced object'))
  const old = getMessagePayloadPath(
    f.archive,
    hashJson({ version: 2, payload: 'old unreferenced object' })
  )
  const originalRemove = fileSystem.rmSync
  const remove = spyOn(fileSystem, 'rmSync').mockImplementation((path, options) => {
    if (path === old) throw Object.assign(new Error('GC removal denied'), { code: 'EACCES' })
    originalRemove(path, options)
  })
  try {
    assert.deepEqual(
      await f.state.saveSession('session', snapshot('current acknowledged object')),
      { status: 'committed' }
    )
    assert.equal(fileSystem.existsSync(old), true)
    assert.deepEqual((await f.state.loadSession('session'))!.payloads, {
      message: 'current acknowledged object',
    })
    remove.mockRestore()
    assert.deepEqual(
      await f.state.saveSession('session', snapshot('current acknowledged object')),
      { status: 'committed' }
    )
    assert.equal(fileSystem.existsSync(old), false)
  } finally {
    remove.mockRestore()
    await f.dispose()
  }
})
