import assert from 'node:assert/strict'
import { test } from 'node:test'

import { type ChatSaveSessionStateRequest, ChatSessionStorageVersion } from '@velaros/ipc'

import {
  HistoryService,
  type HistoryServiceOptions,
} from '@main/application/services/HistoryService'
import { SessionInspectionService } from '@main/application/services/SessionInspectionService'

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
      timeline: { key: 'branch:main', messages: [], messagePaging: null },
      workerThreads: [],
      payloads: {},
    },
  }
}

function fixture() {
  const calls: string[] = []
  const options: HistoryServiceOptions = {
    state: {
      saveSession: async () => ({ status: 'committed' }),
      saveSessionSync: () => ({ status: 'committed' }),
      forkSession: async () => ({ sessionId: 'fork', data: '{}', payloads: {} }),
      loadAllSessions: async () => [],
      loadStartupSessionState: async () => ({ activeEntry: null, sessionCount: 0 }),
      closeSessionWrites: async () => {
        calls.push('state-close')
      },
      deleteSession: async () => {
        calls.push('delete-files')
      },
    },
    folders: {
      save: async () => {},
      saveSync: () => {},
      loadActiveSessionId: async () => 'session',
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

void test('post-commit observers and recovery acknowledgement use the admitted immutable snapshot', async () => {
  const { options, calls } = fixture()
  const committed = gate()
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
  const service = new HistoryService(options)
  const input = request()
  const saved = service.saveSession(input)
  input.sessionId = 'other'
  input.snapshot.session.title = 'mutated'
  input.snapshot.session.streamRecoveryCheckpoint = { version: 1, sequence: 999 }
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

void test('observer failures do not block committed recovery; close waits for every pending observer ', async () => {
  const { options, calls } = fixture()
  const observation = gate()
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
  await closing
  assert.ok(calls.indexOf('observed') < calls.indexOf('observer-close'))
})

void test('deletion shares a receipt, seals late writes and waits for observation before closing handles', async () => {
  const { options, calls } = fixture()
  const observation = gate()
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

void test('failed deletion waits for sibling closers and still closes observers before reporting failure', async () => {
  const { options, calls } = fixture()
  const slow = gate()
  options.state.closeSessionWrites = () => {
    throw new Error('state close failed')
  }
  options.recovery.closeSession = async () => {
    await slow.promise
    calls.push('recovery-close')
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

void test('shutdown reports recovery and observer close failures after pending writes settle', async () => {
  const { options, calls } = fixture()
  const write = gate()
  const observer = gate()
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
  const closing = service.close()
  const rejection = assert.rejects(closing, AggregateError)
  write.resolve()
  await saving
  await tick()
  assert.ok(calls.includes('failed-close'))
  observer.resolve()
  await rejection
  assert.ok(calls.includes('slow-close'))
  assert.equal(service.close(), closing)
})

void test('sync saves report failures to IPC and successful acknowledgements are tracked until shutdown', async () => {
  const { options, calls } = fixture()
  const acknowledgement = gate()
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
  const other = new HistoryService(next.options)
  assert.throws(() => other.saveSessionSync(request()), /disk failed/)
  await other.close()
})

void test('load observations do not delay startup and close drains their asynchronous work', async () => {
  const { options, calls } = fixture()
  const reading = gate()
  const entry = { sessionId: 'session', data: '{}', payloads: {} }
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

void test('deletion drains committed recovery acknowledgements before closing the recovery writer', async () => {
  const { options, calls } = fixture()
  const acknowledgement = gate()
  const entered = gate()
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

for (const source of ['save', 'acknowledgement'] as const)
  void test(`deletion waits for a failed ${source} without treating it as an active writer`, async () => {
    const { options, calls } = fixture()
    const entered = gate()
    const release = gate()
    const failure = new Error(`${source} failed`)
    const fail = async (): Promise<never> => {
      entered.resolve()
      await release.promise
      throw failure
    }
    if (source === 'save') options.state.saveSession = fail
    else options.recovery.acknowledge = fail
    const service = new HistoryService(options)
    const saving = assert.rejects(service.saveSession(request()), (error) => error === failure)
    await entered.promise
    const deleting = service.deleteSession('session')
    await tick()
    assert.ok(!calls.includes('delete-files'))
    release.resolve()
    await Promise.all([saving, deleting])
    assert.ok(calls.includes('recovery-close'))
    assert.ok(calls.includes('delete-files'))
    await service.close()
  })

void test('a delayed load cannot restore or observe a session after deletion starts', async () => {
  const { options, calls } = fixture()
  const read = gate()
  options.state.loadAllSessions = async () => {
    await read.promise
    return [{ sessionId: 'session', data: '{}', payloads: {} }]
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

void test('a failed sync-save acknowledgement settles without blocking shutdown or observers', async () => {
  const { options, calls } = fixture()
  const acknowledgement = gate()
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
  const closing = service.close()
  acknowledgement.resolve()
  await closing
  assert.ok(calls.includes('ledger-close'))
  assert.ok(calls.includes('recovery-flush'))
})

void test('failed session termination preserves access to stored history and allows deletion to be retried', async () => {
  const { options } = fixture()
  const entry = { sessionId: 'session', data: '{"title":"still on disk"}', payloads: {} }
  options.state.loadAllSessions = async () => [entry]
  options.state.loadStartupSessionState = async () => ({ activeEntry: entry, sessionCount: 1 })
  const failure = new Error('execution is still active')
  options.stopSession = async () => {
    throw failure
  }
  const inspection = new SessionInspectionService({
    analytics: { recordSessionSaved: () => {}, markSessionLoaded: () => {} },
    recordHistoryEvent: () => {},
    loadSession: async () => entry,
    loadAllSessions: options.state.loadAllSessions,
    loadFolderRegistry: async () => null,
  })
  options.observers = [inspection]
  const service = new HistoryService(options)
  assert.equal((await inspection.resolveHookMemberSessionId('session')).found, true)
  await assert.rejects(service.deleteSession('session'), (error) => error === failure)
  assert.deepEqual(await options.state.loadAllSessions(), [entry])
  assert.deepEqual(await service.loadSessions(), [entry])
  assert.deepEqual(await service.loadStartupSession(), { activeEntry: entry, sessionCount: 1 })
  assert.equal((await inspection.resolveHookMemberSessionId('session')).found, true)
  assert.deepEqual(
    (await inspection.handleListHookSessions()).sessions.map(({ sessionId }) => sessionId),
    ['session']
  )
  options.stopSession = async () => {}
  await service.deleteSession('session')
  assert.deepEqual(await service.loadSessions(), [])
  assert.deepEqual(await service.loadStartupSession(), { activeEntry: null, sessionCount: 1 })
  assert.equal((await inspection.resolveHookMemberSessionId('session')).found, false)
  assert.deepEqual((await inspection.handleListHookSessions()).sessions, [])
  await service.close()
})
