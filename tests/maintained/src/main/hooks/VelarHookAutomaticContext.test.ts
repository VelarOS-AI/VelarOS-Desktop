import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AppError } from '@velaros-ai/core/error'
import { VelarHookCommandGateway, type VelarHookCommandAdapters } from '@main/platform/adapters/hooks/VelarHookCommandGateway'
import { VelarHookRuntime } from '@main/platform/adapters/hooks/VelarHookRuntime'
import { VelarHookHttpServer } from '@main/platform/adapters/hooks/VelarHookHttpServer'
import { type HookCommandPolicy } from '@main/platform/domain/types/HooksTypes'
import type { VelarHookCommand, VelarHookEvent } from '@velaros/ipc'

const policy: HookCommandPolicy = {
  engineIds: ['codex', 'claude-code'],
  spaces: [
    { id: 'system', binding: 'none', externalEngine: false },
    { id: 'project', binding: 'root', externalEngine: false },
    { id: 'engine', binding: 'root', externalEngine: true },
    { id: 'browser', binding: 'site', externalEngine: false },
  ],
}

function fixture(overrides: Partial<VelarHookCommandAdapters> = {}) {
  const events: VelarHookEvent[] = []
  const runtime = new VelarHookRuntime()
  runtime.subscribe((event) => events.push(event))
  const commands: VelarHookCommand[] = []
  let authorized = true
  let leases = 0
  const record = async (command: VelarHookCommand) => {
    commands.push(command)
    return { delivered: true }
  }
  const adapters: VelarHookCommandAdapters = {
    sendTask: record,
    abortSession: record,
    provideGuidance: record,
    provideInput: record,
    focusSession: record,
    captureWindow: record,
    showBrowserPreview: record,
    getStatus: record,
    getTranscript: record,
    getDebug: record,
    resolveConfirmation: record,
    getRuntimeStatus: record,
    waitForIdle: record,
    listSessions: record,
    pluginOp: record,
    navigatePage: record,
    configOp: record,
    guideOp: record,
    bridgePing: record,
    listPeers: record,
    sendPeerMessage: record,
    spawnMember: record,
    resolveSessionId: async (sessionId) => ({
      sessionId: sessionId === 'folder' ? 'member' : sessionId,
      found: sessionId !== 'new',
    }),
    resolveSendTargetSpaceAvailability: async () => ({
      space: 'system',
      available: true,
      reasonCode: null,
      reason: null,
      remedy: null,
    }),
    ...overrides,
  }
  const sessionAccess = {
    createLease: () => {
      leases++
      return {
        assertCurrent: () => {
          if (!authorized) throw new AppError('AUTH', 'logged out')
        },
      }
    },
  }
  const gateway = new VelarHookCommandGateway({ runtime, adapters, sessionAccess, policy })
  return {
    gateway,
    events,
    commands,
    runtime,
    sessionAccess,
    leases: () => leases,
    revoke: () => {
      authorized = false
    },
  }
}

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

void test('unknown and malformed commands cannot enter adapters', async () => {
  const f = fixture()
  for (const input of [
    null,
    [],
    {},
    { kind: 4 },
    { kind: 'compact_session' },
    { kind: 'start_workbench_session' },
    { kind: 'governance_op' },
    { kind: 'create_scheduled_task' },
  ])
    await assert.rejects(f.gateway.execute(input), /Unsupported Hook command/)
  for (const input of [
    { kind: 'get_status', sessionId: 1 },
    { kind: 'guide_op', op: 'show', bubble: { title: 'title', body: 'body', options: {} } },
    {
      kind: 'resolve_confirmation',
      sessionId: 'member',
      approved: true,
      cardResults: [{ cardId: 'card', approved: 'yes' }],
    },
    {
      kind: 'send_task',
      sessionId: 'member',
      message: 'hi',
      config: { executionModes: ['removed'] },
    },
    { kind: 'send_task', sessionId: 'member', message: 'hi', imageAttachments: [{}] },
    { kind: 'send_task', sessionId: 'member', message: ' ' },
  ]) {
    const result = await f.gateway.execute(input)
    assert.equal(result.status, 'rejected')
    assert.equal(result.error?.code, 'INVALID_COMMAND')
  }
  assert.equal(f.commands.length, 0)
})

void test('engine members can join a folder; existing members retain their authoritative binding', async () => {
  const f = fixture()
  const created = await f.gateway.execute({
    kind: 'send_task',
    sessionId: 'new',
    folderId: 'folder',
    message: 'work',
    space: 'engine',
    engineId: 'codex',
    workspaceRoot: '/project',
  })
  assert.equal(created.ok, true)
  assert.equal(
    (f.commands[0] as Extract<VelarHookCommand, { kind: 'send_task' }>).folderId,
    'folder'
  )
  const missing = await f.gateway.execute({
    kind: 'send_task',
    sessionId: 'new',
    message: 'work',
    space: 'engine',
  })
  assert.equal(missing.error?.code, 'INVALID_WORKSPACE_ROOT')
  const noEngine = await f.gateway.execute({
    kind: 'send_task',
    sessionId: 'new',
    message: 'work',
    space: 'engine',
    workspaceRoot: '/project',
  })
  assert.equal(noEngine.error?.code, 'INVALID_ENGINE')
  assert.equal(
    (
      await f.gateway.execute({
        kind: 'send_task',
        sessionId: 'folder',
        message: 'continue',
        space: 'engine',
      })
    ).ok,
    true
  )
  assert.equal(f.commands[1]?.sessionId, 'member')
})

void test('plugin writes require enabled and closed runtime gates return actionable rejection', async () => {
  const f = fixture({
    resolveSendTargetSpaceAvailability: async () => ({
      space: 'engine',
      available: false,
      reasonCode: 'runtime-flag-disabled',
      reason: 'disabled',
      remedy: null,
    }),
  })
  assert.equal(
    (await f.gateway.execute({ kind: 'plugin_op', op: 'set_enabled', pluginId: 'plugin' })).error
      ?.code,
    'INVALID_ENABLED'
  )
  const result = await f.gateway.execute({
    kind: 'send_task',
    sessionId: 'member',
    message: 'work',
  })
  assert.equal(result.error?.code, 'SPACE_UNAVAILABLE')
  assert.equal(f.commands.length, 0)
  assert.equal(f.events.at(-1)?.kind, 'command.rejected')
})

void test('local peer commands share the product exemption; other commands require a current account', async () => {
  const f = fixture()
  f.revoke()
  assert.equal((await f.gateway.execute({ kind: 'list_peers', sessionId: 'member' })).ok, true)
  assert.equal(f.leases(), 0)
  await assert.rejects(f.gateway.execute({ kind: 'get_status', sessionId: 'member' }), /logged out/)
  assert.equal(f.commands.length, 1)
})

void test('the command gateway rejects a revoked account before a control mutation reaches its adapter', async () => {
  const f = fixture()
  f.revoke()
  await assert.rejects(
    f.gateway.execute({
      kind: 'plugin_op',
      op: 'set_enabled',
      pluginId: 'markitdown',
      enabled: true,
    }),
    /logged out/
  )
  assert.deepEqual(f.commands, [])
})

void test('input is fixed before asynchronous routing, including nested metadata', async () => {
  const entered = gate(),
    release = gate()
  const f = fixture({
    resolveSessionId: async () => {
      entered.resolve()
      await release.promise
      return { sessionId: 'member', found: true }
    },
  })
  const input = {
    kind: 'send_task',
    sessionId: 'folder',
    message: 'original',
    config: { model: 'model-a' },
    metadata: { nested: { key: 'before' } },
  }
  const pending = f.gateway.execute(input)
  await entered.promise
  input.message = 'changed'
  input.config.model = 'model-b'
  input.metadata.nested.key = 'after'
  release.resolve()
  assert.equal((await pending).ok, true)
  const command = f.commands[0] as Extract<VelarHookCommand, { kind: 'send_task' }>
  assert.equal(command.message, 'original')
  assert.equal(command.config?.model, 'model-a')
  assert.deepEqual(command.metadata, { nested: { key: 'before' } })
})

for (const stage of ['resolveSessionId', 'resolveSendTargetSpaceAvailability'] as const) {
  void test(`logout during ${stage} prevents dispatch and records failure`, async () => {
    const entered = gate(),
      release = gate()
    const f = fixture({
      [stage]: async () => {
        entered.resolve()
        await release.promise
        return stage === 'resolveSessionId'
          ? { sessionId: 'member', found: true }
          : { space: 'system', available: true, reasonCode: null, reason: null, remedy: null }
      },
    } as Partial<VelarHookCommandAdapters>)
    const pending = f.gateway.execute({ kind: 'send_task', sessionId: 'member', message: 'work' })
    await entered.promise
    f.revoke()
    release.resolve()
    await assert.rejects(pending, /logged out/)
    assert.equal(f.commands.length, 0)
    assert.equal(f.events.at(-1)?.kind, 'command.failed')
  })
  void test(`failure during ${stage} has a terminal command receipt`, async () => {
    const f = fixture({
      [stage]: async () => {
        throw new Error('lookup failed')
      },
    })
    const result = await f.gateway.execute({
      kind: 'send_task',
      sessionId: 'member',
      message: 'work',
    })
    assert.equal(result.status, 'failed')
    assert.deepEqual(
      f.events.map((event) => event.kind),
      ['command.received', 'command.failed']
    )
  })
}

void test('HTTP delegates malformed payloads and local account policy to the real gateway', async (t) => {
  const f = fixture()
  const server = new VelarHookHttpServer({
    runtime: f.runtime,
    executeCommand: (input) => f.gateway.execute(input),
    sessionAccess: f.sessionAccess,
    token: 'secret',
    resolveSessionId: async (sessionId) => ({ sessionId, found: true }),
    endpointStore: { write: async () => {}, remove: async () => {} },
  })
  t.after(() => server.stop())
  const endpoint = await server.start()
  f.revoke()
  for (const [input, status] of [
    [null, 400],
    [{ kind: 'get_status', sessionId: 'member' }, 423],
    [{ kind: 'list_peers', sessionId: 'member' }, 200],
  ] as const) {
    const response = await fetch(`${endpoint.url}/v1/hooks/commands`, {
      method: 'POST',
      headers: { Authorization: 'Bearer secret' },
      body: JSON.stringify(input),
    })
    assert.equal(response.status, status)
    await response.text()
  }
  assert.equal(f.commands.length, 1)
})
