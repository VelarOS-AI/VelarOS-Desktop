import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HistoryService, type HistoryServiceOptions } from '@main/platform/application/services/HistoryService'
import { ChatSessionStorageVersion, type ChatSaveSessionStateRequest } from '@velaros/ipc'
import type { ChatSessionPayloadSnapshot } from '@velaros-ai/agent/protocol'
import type { MemoryHostSessionSnapshot } from '@velaros-ai/memory/adapter-kernel'
import { createMemoryHistoryObserver } from '@mods/memory/main/history'

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function request(): ChatSaveSessionStateRequest {
  return {
    sessionId: 'session',
    snapshot: {
      version: ChatSessionStorageVersion,
      session: { title: 'original', streamRecoveryCheckpoint: { version: 1, sequence: 4 } },
      timelines: [],
      workerThreads: [],
    },
  }
}

function payload(sessionId: string): ChatSessionPayloadSnapshot {
  return {
    sessionId,
    userMessages: {},
    assistantMessages: {},
    toolResults: {},
    widgetArtifacts: {},
  }
}

function fixture() {
  const calls: string[] = []
  const options: HistoryServiceOptions = {
    state: {
      saveSession: async () => ({ status: 'committed' }),
      saveSessionSync: () => ({ status: 'committed' }),
      loadAllSessions: async () => [],
      loadStartupSessionState: async () => ({ activeEntry: null, sessionCount: 0 }),
      closeSessionWrites: async () => {
        calls.push('state-close')
      },
      deleteSession: async () => {
        calls.push('delete-files')
      },
      purgeOrphanSidePartitions: async () => 0,
    },
    payloads: {
      saveSessionPayloads: async () => {},
      saveSessionPayloadsSync: () => {},
      closeSessionWrites: async () => {
        calls.push('payload-close')
      },
    },
    folders: {
      save: async () => {},
      saveSync: () => {},
      loadActiveMemberSessionId: async () => 'session',
    },
    recovery: {
      acknowledge: async (_id, sequence) => {
        calls.push(`ack:${sequence}`)
      },
      closeSession: async () => {
        calls.push('recovery-close')
      },
      flush: async () => {
        calls.push('recovery-flush')
      },
    },
    stopSession: async () => {
      calls.push('stop')
    },
    observers: [],
  }
  return { options, calls }
}

async function tick() {
  await new Promise<void>((resolve) => setImmediate(resolve))
}

test('post-commit observers and recovery acknowledgement use the admitted immutable snapshot', async () => {
  const { options, calls } = fixture(),
    committed = gate()
  const observed: unknown[] = []
  options.state.saveSession = async (_id, snapshot) => {
    await committed.promise
    assert.equal(snapshot.session.title, 'original')
    return { status: 'committed' }
  }
  options.observers = [
    {
      name: 'capture',
      saved: (id, snapshot) => {
        observed.push([id, snapshot.session.title])
      },
    },
  ]
  const service = new HistoryService(options),
    input = request()
  const saved = service.saveSession(input)
  input.sessionId = 'other'
  input.snapshot!.session.title = 'mutated'
  input.snapshot!.session.streamRecoveryCheckpoint = { version: 1, sequence: 999 }
  committed.resolve()
  await saved
  assert.deepEqual(observed, [['session', 'original']])
  assert.deepEqual(calls, ['ack:4'])
  options.state.saveSession = async () => ({ status: 'not-committed', reason: 'not-applied' })
  await service.saveSession(request())
  assert.equal(observed.length, 1)
  assert.equal(calls.length, 1)
  await service.close()
})

test('observer failures do not block committed recovery; close waits for every pending observer and startup purge', async () => {
  const { options, calls } = fixture(),
    observation = gate(),
    purge = gate()
  options.state.purgeOrphanSidePartitions = async () => {
    await purge.promise
    return 0
  }
  options.observers = [
    {
      name: 'failed',
      saved: () => {
        throw new Error('observer unavailable')
      },
    },
    {
      name: 'slow',
      saved: async () => {
        await observation.promise
        calls.push('observed')
      },
      close: async () => {
        calls.push('observer-close')
      },
    },
  ]
  const service = new HistoryService(options)
  await service.saveSession(request())
  assert.deepEqual(calls, ['ack:4'])
  let closed = false
  const closing = service.close()
  void closing.then(() => {
    closed = true
  })
  assert.equal(service.close(), closing)
  assert.throws(() => service.saveSession(request()), /Chat history is closed/)
  assert.throws(() => service.loadSessions(), /Chat history is closed/)
  await tick()
  assert.equal(closed, false)
  observation.resolve()
  await tick()
  assert.equal(closed, false)
  purge.resolve()
  await closing
  assert.ok(calls.indexOf('observed') < calls.indexOf('observer-close'))
})

test('async payload batches wait for all writes before returning failure', async () => {
  const { options, calls } = fixture(),
    slow = gate()
  options.payloads.saveSessionPayloads = async (snapshot) => {
    if (snapshot.sessionId === 'failed') throw new Error('write failed')
    await slow.promise
    calls.push(snapshot.sessionId)
  }
  const service = new HistoryService(options),
    inputs = [payload('failed'), payload('slow')]
  let settled = false
  const result = service.savePayloads(inputs).then(
    () => {
      settled = true
    },
    () => {
      settled = true
    }
  )
  inputs[1].sessionId = 'mutated'
  await tick()
  assert.equal(settled, false)
  slow.resolve()
  await result
  assert.deepEqual(calls, ['slow'])
  await service.close()
})

test('deletion shares a receipt, seals late writes and waits for observation before closing handles', async () => {
  const { options, calls } = fixture(),
    observation = gate()
  options.observers = [
    {
      name: 'ledger',
      saved: async () => {
        await observation.promise
        calls.push('observed')
      },
      closeSession: async () => {
        calls.push('observer-close')
      },
      deleted: () => {
        calls.push('deleted')
      },
    },
  ]
  const service = new HistoryService(options)
  await service.saveSession(request())
  const deletion = service.deleteSession('session')
  assert.equal(service.deleteSession('session'), deletion)
  assert.throws(() => service.saveSession(request()), /Chat history is closed/)
  assert.throws(() => service.savePayloads([payload('session')]), /Chat history is closed/)
  await tick()
  assert.ok(!calls.includes('observer-close'))
  assert.ok(!calls.includes('delete-files'))
  observation.resolve()
  await deletion
  assert.ok(calls.indexOf('observed') < calls.indexOf('observer-close'))
  assert.ok(calls.indexOf('observer-close') < calls.indexOf('delete-files'))
  assert.ok(calls.indexOf('delete-files') < calls.indexOf('deleted'))
  await service.close()
})

test('failed deletion waits for sibling closers and still closes observers before reporting failure', async () => {
  const { options, calls } = fixture(),
    slow = gate()
  options.state.closeSessionWrites = () => {
    throw new Error('state close failed')
  }
  options.payloads.closeSessionWrites = async () => {
    await slow.promise
    calls.push('payload-close')
  }
  options.observers = [
    {
      name: 'ledger',
      closeSession: async () => {
        calls.push('observer-close')
      },
    },
  ]
  const service = new HistoryService(options)
  let rejected = false
  const deletion = service.deleteSession('session').catch((error) => {
    rejected = true
    return error
  })
  await tick()
  assert.equal(rejected, false)
  slow.resolve()
  assert.ok((await deletion) instanceof AggregateError)
  assert.ok(calls.includes('observer-close'))
  assert.ok(!calls.includes('delete-files'))
  options.state.closeSessionWrites = async () => {}
  await service.deleteSession('session')
  assert.ok(calls.includes('delete-files'))
  await service.close()
})

test('shutdown reports pending write failures only after recovery and all observer closes settle', async () => {
  const { options, calls } = fixture(),
    write = gate(),
    observer = gate()
  options.state.saveSession = async () => {
    await write.promise
    throw new Error('write failure')
  }
  options.recovery.flush = async () => {
    calls.push('recovery-flush')
    throw new Error('flush failure')
  }
  options.observers = [
    {
      name: 'slow',
      close: async () => {
        await observer.promise
        calls.push('slow-close')
      },
    },
    {
      name: 'failed',
      close: () => {
        calls.push('failed-close')
        throw new Error('close failure')
      },
    },
  ]
  const service = new HistoryService(options)
  const saving = service.saveSession(request()).catch(() => undefined)
  const closing = service.close(),
    rejection = assert.rejects(closing, AggregateError)
  write.resolve()
  await saving
  await tick()
  assert.ok(calls.includes('failed-close'))
  observer.resolve()
  await rejection
  assert.ok(calls.includes('slow-close'))
  assert.equal(service.close(), closing)
})

test('sync saves report failures to IPC and successful acknowledgements are tracked until shutdown', async () => {
  const { options, calls } = fixture(),
    acknowledgement = gate()
  options.recovery.acknowledge = async () => {
    await acknowledgement.promise
    calls.push('ack')
  }
  const service = new HistoryService(options)
  service.saveSessionSync(request())
  let closed = false
  const closing = service.close()
  void closing.then(() => {
    closed = true
  })
  await tick()
  assert.equal(closed, false)
  acknowledgement.resolve()
  await closing
  assert.ok(calls.indexOf('ack') < calls.indexOf('recovery-flush'))
  const next = fixture()
  next.options.state.saveSessionSync = () => {
    throw new Error('disk failed')
  }
  next.options.payloads.saveSessionPayloadsSync = (snapshot) => {
    next.calls.push(snapshot.sessionId)
    if (snapshot.sessionId === 'failed') throw new Error('payload failed')
  }
  const other = new HistoryService(next.options)
  assert.throws(() => other.saveSessionSync(request()), /disk failed/)
  assert.throws(
    () => other.savePayloadsSync([payload('failed'), payload('second')]),
    AggregateError
  )
  assert.deepEqual(next.calls, ['failed', 'second'])
  await other.close()
})

test('load observations do not delay startup and close drains their asynchronous work', async () => {
  const { options, calls } = fixture(),
    reading = gate()
  const entry = { sessionId: 'session', data: '{}' }
  options.state.loadStartupSessionState = async (id) => {
    assert.equal(id, 'session')
    return { activeEntry: entry, sessionCount: 1 }
  }
  options.observers = [
    {
      name: 'verify',
      loaded: async (_entry, source) => {
        await reading.promise
        calls.push(source)
      },
      close: () => {
        calls.push('observer-close')
      },
    },
  ]
  const service = new HistoryService(options)
  assert.deepEqual(await service.loadStartupSession(), { activeEntry: entry, sessionCount: 1 })
  const closing = service.close()
  await tick()
  assert.ok(!calls.includes('observer-close'))
  reading.resolve()
  await closing
  assert.ok(calls.indexOf('startup') < calls.indexOf('observer-close'))
})

test('memory observation excludes system notices and peer-origin messages from user evidence', async () => {
  const snapshots: MemoryHostSessionSnapshot[] = []
  const observer = createMemoryHistoryObserver({
    captureSessionSnapshot: (snapshot) => snapshots.push(snapshot),
    markSessionSourceDeleted: () => {},
    flush: async () => {},
  })
  const snapshot = request().snapshot!
  const base = { role: 'user', timestamp: 1, blocks: [{ type: 'text', text: 'body' }] }
  const messages = [
    { ...base, id: 'user' },
    { ...base, id: 'assistant', role: 'assistant' },
    { ...base, id: 'notice', conversationKind: 'system-notice' },
    {
      ...base,
      id: 'peer',
      peerOrigin: { sourceSessionId: 'peer', sourceFolderId: 'folder', sourceTaskId: 'task' },
    },
  ]
  snapshot.timelines = [{ key: 'branch:main', messages }]
  await observer.saved!('session', snapshot)
  assert.deepEqual(
    snapshots[0].messages.map((message) => message.id),
    ['user', 'assistant']
  )
})

test('deletion drains committed recovery acknowledgements before closing the recovery writer', async () => {
  const { options, calls } = fixture(),
    acknowledgement = gate(),
    entered = gate()
  let recoveryClosed = false
  options.recovery.acknowledge = async () => {
    entered.resolve()
    await acknowledgement.promise
    assert.equal(recoveryClosed, false)
    calls.push('acknowledged')
  }
  options.recovery.closeSession = async () => {
    recoveryClosed = true
    calls.push('recovery-close')
  }
  const service = new HistoryService(options)
  const saved = service.saveSession(request())
  await entered.promise
  const deleted = service.deleteSession('session')
  await tick()
  assert.equal(recoveryClosed, false)
  acknowledgement.resolve()
  await Promise.all([saved, deleted])
  assert.ok(calls.indexOf('acknowledged') < calls.indexOf('recovery-close'))
  await service.close()
})

test('a delayed load cannot restore or observe a session after deletion starts', async () => {
  const { options, calls } = fixture(),
    read = gate()
  options.state.loadAllSessions = async () => {
    await read.promise
    return [{ sessionId: 'session', data: '{}' }]
  }
  options.observers = [
    {
      name: 'read',
      loaded: () => {
        calls.push('loaded')
      },
    },
  ]
  const service = new HistoryService(options)
  const loading = service.loadSessions()
  await service.deleteSession('session')
  read.resolve()
  assert.deepEqual(await loading, [])
  assert.ok(!calls.includes('loaded'))
  await service.close()
})

test('a pending sync-save acknowledgement failure participates in shutdown without skipping observers', async () => {
  const { options, calls } = fixture(),
    acknowledgement = gate()
  options.recovery.acknowledge = async () => {
    await acknowledgement.promise
    throw new Error('ack failed')
  }
  options.observers = [
    {
      name: 'ledger',
      close: () => {
        calls.push('ledger-close')
      },
    },
  ]
  const service = new HistoryService(options)
  service.saveSessionSync(request())
  const closing = service.close(),
    result = assert.rejects(closing, AggregateError)
  acknowledgement.resolve()
  await result
  assert.ok(calls.includes('ledger-close'))
  assert.ok(calls.includes('recovery-flush'))
})
