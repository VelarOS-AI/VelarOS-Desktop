import { EngineChatService } from '@agent-engines/main/chat/EngineChatService'
import { extractEngineUserPrompt } from '@agent-engines/main/chat/EnginePrompt'
import { createAccountRuntime } from '../../../../../src/main/platform/application/runtime/AccountRuntime'
import { createSessionAccess } from '../../../../../src/main/platform/application/runtime/SessionAccess'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { chatStreamProtocol } from '@velaros-ai/agent'
import type {
  ChatFolderRegistrySnapshot,
  ChatStreamEvent,
  StreamStatePayload,
} from '@velaros-ai/agent/protocol'
import type { BrowserWindow } from 'electron'

import { CLAUDE_CODE_ENGINE, CODEX_ENGINE } from '@agent-engines/main/runtime/descriptors'
import type { EngineDriver } from '@agent-engines/main/runtime/EngineDriver'
import {
  EngineSessionLedger,
  type EngineTurnWalStore,
} from '@agent-engines/main/runtime/EngineSessionLedger'
import { EngineStopUnconfirmedError } from '@agent-engines/main/runtime/EngineStopConfirmation'
import { EngineSessionService } from '@agent-engines/main/runtime/EngineSessionService'
import type { EngineStreamItem, EngineTurnRequest } from '@agent-engines/main/runtime/types'
import {
  convergeDisabledEngineRuntime,
  EngineExecutionCoordinator,
  type EngineStreamBridge,
} from '@agent-engines/main/chat/EngineExecutionCoordinator'
import { ChatFolderRegistryStore } from '../../../../../src/main/platform/application/state/ChatFolderRegistryStore'
import { SessionExecutionRouter, type SessionExecutionRouterOptions } from '../../../../../src/main/platform/application/runtime/SessionExecutionRouter'
import {
  EngineSessionExecution,
  type EngineSessionExecutionOptions,
} from '@agent-engines/main/chat/EngineSessionExecution'

class MemoryWalStore implements EngineTurnWalStore {
  public readonly lines = new Map<string, string[]>()

  public async readLines(sessionId: string): Promise<string[]> {
    return [...(this.lines.get(sessionId) ?? [])]
  }

  public async appendLine(sessionId: string, line: string): Promise<void> {
    this.lines.set(sessionId, [...(this.lines.get(sessionId) ?? []), line.trim()])
  }

  public async replaceLines(sessionId: string, lines: readonly string[]): Promise<void> {
    this.lines.set(
      sessionId,
      lines.map((line) => line.trim())
    )
  }

  public async remove(sessionId: string): Promise<void> {
    this.lines.delete(sessionId)
  }
}

function createFakeDriver(
  startTurn: (request: EngineTurnRequest) => AsyncIterable<EngineStreamItem>
): EngineDriver {
  return {
    engineId: 'codex',
    startTurn,
    async approve() {},
    async cancel() {},
    async close() {},
    async *reattach() {},
  } as unknown as EngineDriver
}

async function waitUntil(assertion: () => Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await assertion()) return
    await new Promise<void>((resolve) => setTimeout(resolve, 1))
  }
  assert.fail('condition did not become true before timeout')
}

function createRecordingStreamBridge(events: ChatStreamEvent[]): EngineStreamBridge {
  return {
    handleEvent() {},
    handleExecutionState(payload: StreamStatePayload) {
      events.push(
        ...(chatStreamProtocol.isTerminalRuntimeKind(payload.kind)
          ? chatStreamProtocol.materializeRuntimeEvents(payload, (error) => ({
              code: error.code ?? 'UNKNOWN',
              message: error.message,
              context: error.context,
            }))
          : chatStreamProtocol.mapExecutionState(payload))
      )
    },
  }
}

void describe('external agent engine contracts', () => {
  void test('keeps verified CLI facts declarative and both approval profiles honest', () => {
    assert.deepEqual(CLAUDE_CODE_ENGINE.connector.probe?.authArgs, ['auth', 'status'])
    assert.deepEqual(CLAUDE_CODE_ENGINE.invocation.turnArgs, [
      '-p',
      '--output-format',
      'stream-json',
      '--include-partial-messages',
    ])
    assert.deepEqual(CODEX_ENGINE.sandboxProfiles.default, [
      '--sandbox',
      'workspace-write',
      '--ask-for-approval',
      'on-request',
    ])
    // 完全访问档（2026-08-07 用户签字放开）：危险旗标**只**出现在这一档，且两家都如实落到
    // 各自的原生危险档——档位名与行为一致是这条断言真正在钉的东西。
    assert.deepEqual(CODEX_ENGINE.sandboxProfiles['full-access'], [
      '--sandbox',
      'danger-full-access',
      '--ask-for-approval',
      'never',
    ])
    assert.equal(
      CLAUDE_CODE_ENGINE.sandboxProfiles['full-access'].includes('--dangerously-skip-permissions'),
      true
    )

    // 反向闸门：按需档一个危险旗标都不许有（默认档漂成放开是这条链路最贵的错法）。
    const askWhenNeededArguments = [
      ...CLAUDE_CODE_ENGINE.sandboxProfiles.default,
      ...CODEX_ENGINE.sandboxProfiles.default,
    ]
    assert.equal(askWhenNeededArguments.includes('--dangerously-skip-permissions'), false)
    assert.equal(
      askWhenNeededArguments.includes('--dangerously-bypass-approvals-and-sandbox'),
      false
    )
    assert.equal(askWhenNeededArguments.includes('danger-full-access'), false)
  })

  void test('persists approval before exposing it to the stream consumer', async () => {
    const store = new MemoryWalStore()
    const ledger = new EngineSessionLedger(store)
    const sessionId = 'approval-order-session'
    const service = new EngineSessionService(ledger, () =>
      createFakeDriver(async function* (request) {
        yield {
          seq: 1,
          kind: 'approval-request',
          approval: {
            approvalId: 'approval-before-exposure',
            turnSeq: request.turnSeq,
            kind: 'command-exec',
            title: { 'zh-CN': 'Run command', 'en-US': 'Run command' },
            detail: null,
            payload: { command: 'pwd' },
            requestedAt: 2,
          },
        }
      })
    )

    let exposed = false
    for await (const item of service.run({
      velarSessionId: sessionId,
      engineId: 'codex',
      prompt: 'test',
      workspaceRoot: process.cwd(),
      signal: new AbortController().signal,
    })) {
      assert.equal('kind' in item && item.kind, 'approval-request')
      assert.deepEqual(
        (await ledger.listPendingApprovals(sessionId)).map((entry) => entry.approvalId),
        ['approval-before-exposure']
      )
      exposed = true
    }
    assert.equal(exposed, true)
  })

  void test('rebuilds approvals only from unfinished WAL state', async () => {
    const store = new MemoryWalStore()
    const ledger = new EngineSessionLedger(store)
    const sessionId = 'engine-session'

    await ledger.appendTurnStart({
      velarSessionId: sessionId,
      engineId: 'codex',
      engineSessionId: 'thread-1',
      turnSeq: 1,
      lastEventSeq: 0,
      deliveredTextChars: 0,
      pendingApprovals: [],
      startedAt: 1,
      state: 'running',
    })
    assert.equal(JSON.parse(store.lines.get(sessionId)?.[0] ?? '{}').state, 'running')

    await ledger.addPendingApproval(sessionId, {
      approvalId: 'approval-1',
      turnSeq: 1,
      kind: 'command-exec',
      title: { 'zh-CN': 'Run command', 'en-US': 'Run command' },
      detail: null,
      payload: { command: 'pwd' },
      requestedAt: 2,
    })
    assert.deepEqual(
      (await ledger.listPendingApprovals(sessionId)).map((entry) => entry.approvalId),
      ['approval-1']
    )

    await ledger.markRunningTurnsOrphaned(sessionId)
    assert.equal((await ledger.getTurn(sessionId, 1))?.state, 'orphaned')
    assert.equal((await ledger.listPendingApprovals(sessionId)).length, 1)

    await ledger.updateTurn(sessionId, 1, {
      state: 'aborted',
      lastEventSeq: 9,
      deliveredTextChars: 42,
      pendingApprovals: [],
    })
    assert.deepEqual(await ledger.listPendingApprovals(sessionId), [])
    assert.deepEqual(await ledger.getTurn(sessionId, 1), {
      velarSessionId: sessionId,
      engineId: 'codex',
      engineSessionId: 'thread-1',
      turnSeq: 1,
      lastEventSeq: 9,
      deliveredTextChars: 42,
      pendingApprovals: [],
      startedAt: 1,
      state: 'aborted',
    })
  })

  void test('cancel waits for the active generator after a driver acknowledges interruption', async () => {
    const ledger = new EngineSessionLedger(new MemoryWalStore())
    const release = submissionGate()
    let acknowledged = false
    let entered = false
    const driver = createFakeDriver(async function* (request) {
      entered = true
      await request.onEngineSessionId('native-thread')
      yield { seq: 1, type: 'text-delta', text: 'retained output' }
      await release.promise
    })
    driver.cancel = async () => {
      acknowledged = true
    }
    const service = new EngineSessionService(ledger, () => driver)
    const events: ChatStreamEvent[] = []
    const coordinator = new EngineExecutionCoordinator(
      service,
      () => true,
      () => createRecordingStreamBridge(events)
    )
    const run = coordinator.run({} as BrowserWindow, {
      sessionId: 'settling',
      binding: { kind: 'engine', engineId: 'codex', workspaceRoot: '/project' },
      prompt: 'work',
      overrides: {},
      locale: 'en-US',
    })
    await waitUntil(async () => entered)
    let settled = false
    const stop = coordinator.cancel('settling').then((value) => {
      settled = true
      return value
    })
    await waitUntil(async () => acknowledged)
    assert.equal(settled, false)
    assert.equal((await ledger.getTurn('settling', 1))?.state, 'running')
    release.resolve()
    assert.equal(await stop, true)
    await run
    assert.equal((await ledger.getTurn('settling', 1))?.state, 'aborted')
  })

  void test('unconfirmed cancellation emits failure and retains an orphaned native WAL for recovery', async () => {
    const ledger = new EngineSessionLedger(new MemoryWalStore())
    let entered = false
    const driver = createFakeDriver(async function* (request) {
      await request.onEngineSessionId('native-thread')
      entered = true
      await new Promise<void>((resolve) =>
        request.signal.addEventListener('abort', () => resolve(), { once: true })
      )
      throw new EngineStopUnconfirmedError()
    })
    driver.cancel = async () => {
      throw new EngineStopUnconfirmedError()
    }
    const service = new EngineSessionService(ledger, () => driver)
    const events: ChatStreamEvent[] = []
    const coordinator = new EngineExecutionCoordinator(
      service,
      () => true,
      () => createRecordingStreamBridge(events)
    )
    const run = coordinator.run({} as BrowserWindow, {
      sessionId: 'unconfirmed',
      binding: { kind: 'engine', engineId: 'codex', workspaceRoot: '/project' },
      prompt: 'work',
      overrides: {},
      locale: 'en-US',
    })
    await waitUntil(async () => entered)
    await assert.rejects(coordinator.cancel('unconfirmed'), EngineStopUnconfirmedError)
    await run
    assert.equal((await ledger.getTurn('unconfirmed', 1))?.state, 'orphaned')
    assert.equal(
      events.some((event) => event.type === 'state' && event.payload.kind === 'aborted'),
      false
    )
    assert.equal(
      events.some((event) => event.type === 'error'),
      true
    )
  })

  void test('keeps unconfirmed native WAL recoverable and clears stale approvals when the engine gate closes', async () => {
    const store = new MemoryWalStore()
    const ledger = new EngineSessionLedger(store)
    const service = new EngineSessionService(ledger)
    const sessionId = 'orphaned-engine-session'

    await ledger.appendTurnStart({
      velarSessionId: sessionId,
      engineId: 'codex',
      engineSessionId: 'thread-orphaned',
      turnSeq: 1,
      lastEventSeq: 4,
      deliveredTextChars: 12,
      pendingApprovals: [
        {
          approvalId: 'approval-orphaned',
          turnSeq: 1,
          kind: 'command-exec',
          title: { 'zh-CN': 'Run command', 'en-US': 'Run command' },
          detail: null,
          payload: {},
          requestedAt: 2,
        },
      ],
      startedAt: 1,
      state: 'orphaned',
    })

    await assert.rejects(service.cancel(sessionId), /无法确认原生引擎已停止/)
    const settled = await ledger.getTurn(sessionId, 1)
    assert.equal(settled?.state, 'orphaned')
    assert.deepEqual(settled?.pendingApprovals, [])
  })

  void test('rejects coordinator runs while the engine gate is disabled', async () => {
    let driverCreated = false
    const service = new EngineSessionService(new EngineSessionLedger(new MemoryWalStore()), () => {
      driverCreated = true
      return createFakeDriver(async function* () {})
    })
    const coordinator = new EngineExecutionCoordinator(service, () => false)

    await assert.rejects(
      coordinator.run({ isDestroyed: () => true } as unknown as BrowserWindow, {
        sessionId: 'disabled-engine-session',
        binding: {
          kind: 'engine',
          engineId: 'codex',
          workspaceRoot: process.cwd(),
        },
        prompt: 'must not run',
        overrides: {},
        locale: 'zh-CN',
      }),
      /当前未启用/
    )
    assert.equal(driverCreated, false)
  })

  void test('gate disable enumerates folders, emits aborted terminal, settles WAL, and reruns startup cleanup', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-engine-disable-'))
    const registryPath = join(directory, 'folders.json')
    const registry = new ChatFolderRegistryStore(() => registryPath)
    const sessionId = 'engine-disable-session'
    const ledger = new EngineSessionLedger(new MemoryWalStore())
    const service = new EngineSessionService(ledger, () =>
      createFakeDriver(async function* (request) {
        if (!request.signal.aborted)
          await new Promise<void>((resolve) =>
            request.signal.addEventListener('abort', () => resolve(), { once: true })
          )
      })
    )
    const streamEvents: ChatStreamEvent[] = []
    const coordinator = new EngineExecutionCoordinator(
      service,
      () => true,
      () => createRecordingStreamBridge(streamEvents)
    )
    const window = { id: 1, isDestroyed: () => true } as unknown as BrowserWindow

    try {
      await registry.save({
        version: 1,
        activeFolderId: 'engine-folder',
        updatedAt: 1,
        folders: [
          {
            id: 'engine-folder',
            title: 'Codex',
            titleManuallyEdited: false,
            isPinned: false,
            sidebarOrder: null,
            archivedAt: null,
            archivedMembers: [],
            memberExecutionBindings: [
              {
                memberSessionId: sessionId,
                kind: 'engine',
                engineId: 'codex',
                workspaceRoot: directory,
              },
            ],
            createdAt: 1,
            updatedAt: 1,
            memberSessionIds: [sessionId],
            activeMemberSessionId: sessionId,
          },
        ],
      })

      const run = coordinator.run(window, {
        sessionId,
        binding: {
          kind: 'engine',
          engineId: 'codex',
          workspaceRoot: directory,
        },
        prompt: 'wait until disabled',
        overrides: {},
        locale: 'zh-CN',
      })
      await waitUntil(async () => (await ledger.findRunningTurn(sessionId))?.state === 'running')

      await convergeDisabledEngineRuntime(registry, coordinator)
      await run

      const firstTurn = await ledger.getTurn(sessionId, 1)
      assert.equal(firstTurn?.state, 'aborted')
      assert.deepEqual(firstTurn?.pendingApprovals, [])

      assert.equal(
        streamEvents.some((event) => event.type === 'state' && event.payload.kind === 'aborted'),
        true
      )
      assert.equal(
        streamEvents.some((event) => event.type === 'end'),
        true
      )

      await ledger.appendTurnStart({
        velarSessionId: sessionId,
        engineId: 'codex',
        engineSessionId: 'orphaned-after-restart',
        turnSeq: 2,
        lastEventSeq: 3,
        deliveredTextChars: 8,
        pendingApprovals: [
          {
            approvalId: 'stale-after-restart',
            turnSeq: 2,
            kind: 'command-exec',
            title: { 'zh-CN': 'Stale', 'en-US': 'Stale' },
            detail: null,
            payload: {},
            requestedAt: 3,
          },
        ],
        startedAt: 2,
        state: 'orphaned',
      })
      await convergeDisabledEngineRuntime(registry, coordinator)
      assert.equal((await ledger.getTurn(sessionId, 2))?.state, 'orphaned')
      assert.deepEqual((await ledger.getTurn(sessionId, 2))?.pendingApprovals, [])
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  void test('clears stale resolvers before reattach and aborts a turn with no native handle', async () => {
    const store = new MemoryWalStore()
    const ledger = new EngineSessionLedger(store)
    const service = new EngineSessionService(ledger)
    const sessionId = 'claude-crashed-before-handle'

    await ledger.appendTurnStart({
      velarSessionId: sessionId,
      engineId: 'claude-code',
      engineSessionId: null,
      turnSeq: 1,
      lastEventSeq: 2,
      deliveredTextChars: 6,
      pendingApprovals: [
        {
          approvalId: 'stale-approval',
          turnSeq: 1,
          kind: 'tool-use',
          title: { 'zh-CN': 'Stale approval', 'en-US': 'Stale approval' },
          detail: null,
          payload: {},
          requestedAt: 2,
        },
      ],
      startedAt: 1,
      state: 'running',
    })

    const prepared = await service.prepareReattach(sessionId)
    assert.equal(prepared?.state, 'orphaned')
    assert.deepEqual(await service.listPendingApprovals(sessionId), [])

    for await (const _item of service.reattach({
      velarSessionId: sessionId,
      workspaceRoot: process.cwd(),
      signal: new AbortController().signal,
    })) {
      assert.fail('没有原生会话句柄时不应伪造恢复事件')
    }
    const settled = await ledger.getTurn(sessionId, 1)
    assert.equal(settled?.state, 'aborted')
    assert.deepEqual(settled?.pendingApprovals, [])
  })

  void test('routes only from authoritative folders.json and rejects boundary-forging moves', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-engine-folders-'))
    const path = join(directory, 'folders.json')
    const store = new ChatFolderRegistryStore(() => path)
    const folder = (
      id: string,
      memberSessionIds: string[],
      executionBinding?: {
        kind: 'engine'
        engineId: 'codex'
        workspaceRoot: string
      }
    ) => ({
      id,
      title: id,
      titleManuallyEdited: false,
      isPinned: false,
      sidebarOrder: null,
      archivedAt: null,
      archivedMembers: [],
      memberExecutionBindings: executionBinding
        ? memberSessionIds.map((memberSessionId) => ({ memberSessionId, ...executionBinding }))
        : [],
      createdAt: 1,
      updatedAt: 1,
      memberSessionIds,
      activeMemberSessionId: memberSessionIds[0] ?? '',
    })
    const snapshot = (folders: ChatFolderRegistrySnapshot['folders']) => ({
      version: 1 as const,
      activeFolderId: folders[0]?.id ?? '',
      folders,
      updatedAt: 1,
    })

    try {
      await store.save(
        snapshot([
          folder('solo-folder', ['solo-session']),
          folder('engine-folder', ['engine-session'], {
            kind: 'engine',
            engineId: 'codex',
            workspaceRoot: directory,
          }),
        ])
      )
      assert.equal(await store.resolveExecutionBinding('solo-session'), null)
      assert.deepEqual(await store.resolveExecutionBinding('engine-session'), {
        kind: 'engine',
        engineId: 'codex',
        workspaceRoot: directory,
      })

      await assert.rejects(
        store.save(
          snapshot([
            folder('solo-folder', []),
            folder('engine-folder', ['engine-session', 'solo-session'], {
              kind: 'engine',
              engineId: 'codex',
              workspaceRoot: directory,
            }),
          ])
        ),
        /不能跨 Solo\/引擎边界/
      )
      await assert.rejects(
        store.save(
          snapshot([
            folder('solo-folder', ['solo-session']),
            folder('engine-folder', ['engine-session', 'solo-session'], {
              kind: 'engine',
              engineId: 'codex',
              workspaceRoot: directory,
            }),
          ])
        ),
        /备份并修复/
      )

      const existingFolders = [
        folder('solo-folder', ['solo-session']),
        folder('engine-folder', ['engine-session'], {
          kind: 'engine',
          engineId: 'codex',
          workspaceRoot: directory,
        }),
      ]
      await assert.rejects(
        store.save(
          snapshot([
            ...existingFolders,
            folder('root-engine-folder', ['root-engine-session'], {
              kind: 'engine',
              engineId: 'codex',
              workspaceRoot: '/',
            }),
          ])
        ),
        /不能是文件系统根目录或用户主目录/
      )
      await assert.rejects(
        store.save(
          snapshot([
            ...existingFolders,
            folder('home-engine-folder', ['home-engine-session'], {
              kind: 'engine',
              engineId: 'codex',
              workspaceRoot: homedir(),
            }),
          ])
        ),
        /不能是文件系统根目录或用户主目录/
      )
      const fileRoot = join(directory, 'not-a-directory')
      await writeFile(fileRoot, 'file', 'utf8')
      await assert.rejects(
        store.save(
          snapshot([
            ...existingFolders,
            folder('file-engine-folder', ['file-engine-session'], {
              kind: 'engine',
              engineId: 'codex',
              workspaceRoot: fileRoot,
            }),
          ])
        ),
        /必须是已存在的目录/
      )
      await assert.rejects(
        store.save(
          snapshot([
            ...existingFolders,
            folder('missing-engine-folder', ['missing-engine-session'], {
              kind: 'engine',
              engineId: 'codex',
              workspaceRoot: join(directory, 'missing'),
            }),
          ])
        ),
        /不存在或不可访问/
      )
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  void test('fails closed when an authoritative folder entry has an invalid member execution binding', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-engine-invalid-binding-'))
    const path = join(directory, 'folders.json')
    const store = new ChatFolderRegistryStore(() => path)
    const validSnapshot: ChatFolderRegistrySnapshot = {
      version: 1,
      activeFolderId: 'solo-folder',
      updatedAt: 1,
      folders: [
        {
          id: 'solo-folder',
          title: 'Solo',
          titleManuallyEdited: false,
          isPinned: false,
          sidebarOrder: null,
          archivedAt: null,
          archivedMembers: [],
          memberExecutionBindings: [],
          createdAt: 1,
          updatedAt: 1,
          memberSessionIds: ['solo-session'],
          activeMemberSessionId: 'solo-session',
        },
      ],
    }

    try {
      await writeFile(
        path,
        JSON.stringify({
          ...validSnapshot,
          folders: [
            ...validSnapshot.folders,
            {
              ...validSnapshot.folders[0],
              id: 'invalid-engine-folder',
              memberSessionIds: ['invalid-engine-session'],
              activeMemberSessionId: 'invalid-engine-session',
              memberExecutionBindings: [
                {
                  memberSessionId: 'invalid-engine-session',
                  kind: 'engine',
                  engineId: 'unknown-engine',
                  workspaceRoot: directory,
                },
              ],
            },
          ],
        }),
        'utf8'
      )

      assert.deepEqual(
        (await store.load())?.folders.map((folder) => folder.id),
        ['solo-folder']
      )
      const invalidBindingError = {
        code: 'INVARIANT',
        context: {
          folderId: 'invalid-engine-folder',
          memberSessionId: 'invalid-engine-session',
          userMessage: { key: 'errors.chatFolder.registryUnavailable' },
        },
      }
      await assert.rejects(store.resolveExecutionBinding('solo-session'), invalidBindingError)
      assert.throws(() => store.saveSync(validSnapshot), invalidBindingError)

      await writeFile(path, '{"version":1,"folders":', 'utf8')
      await assert.rejects(store.resolveExecutionBinding('solo-session'), /folders\.json 无效/)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})

function submissionGate(): { promise: Promise<void>; resolve(): void } {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function executionRouter(
  options: ReturnType<typeof portFixture>['options']
): SessionExecutionRouter {
  return new SessionExecutionRouter({
    conversation: options.conversation,
    bindings: options.bindings,
    engine: (sessionId, binding) =>
      new EngineSessionExecution(sessionId, binding, {
        engine: options.engine,
        assertAvailable: () => {},
        preparePrompt: options.prepareEnginePrompt,
      }),
  })
}

function portFixture(): {
  options: Omit<SessionExecutionRouterOptions, 'engine'> & {
    engine: EngineSessionExecutionOptions['engine']
    prepareEnginePrompt: EngineSessionExecutionOptions['preparePrompt']
  }
  calls: Array<{ method: string; input: unknown }>
  admission: ReturnType<typeof submissionGate>
  completion: ReturnType<typeof submissionGate>
} {
  const calls: Array<{ method: string; input: unknown }> = []
  const admission = submissionGate()
  const completion = submissionGate()
  const status = {
    hasPendingConfirmation: false,
    hasPendingInput: false,
    running: true,
    pendingPrompt: false,
    cancelRequested: false,
    cancellable: true,
    queuedInputs: 0,
    backgroundJobs: 0,
  }
  const capture = async (method: string, input: unknown): Promise<void> => {
    calls.push({ method, input })
  }
  const options: Omit<SessionExecutionRouterOptions, 'engine'> & {
    engine: EngineSessionExecutionOptions['engine']
    prepareEnginePrompt: EngineSessionExecutionOptions['preparePrompt']
  } = {
    bindings: { resolveExecutionBinding: async () => null },
    conversation: {
      resolve: (id) => ({
        kind: 'agent',
        capabilities: { guidance: true, contextGovernance: false },
        submit: (_window, payload, onAccepted) => {
          calls.push({ method: 'conversation.submit', input: payload })
          return {
            accepted: admission.promise.then(() => {
              onAccepted?.()
            }),
            completed: completion.promise,
          }
        },
        status: async () => {
          calls.push({ method: 'conversation.status', input: id })
          return status
        },
        pending: async () => ({
          available: true,
          interaction: { kind: 'input', executionId: id, question: 'Platform input' },
        }),
        input: (answer) => capture('conversation.input', { sessionId: id, answer }),
        guidance: (message, authorization) =>
          capture('conversation.guidance', { message, authorization }),
        approve: (input) => capture('conversation.approve', { ...input, sessionId: id }),
        cancel: async () => {
          await capture('conversation.cancel', id)
          return { aborted: true }
        },
      }),
    },
    engine: {
      run: async (_window, input) => {
        calls.push({ method: 'engine.run', input })
        input.onSubmitted?.()
        if (typeof input.prompt === 'function') await input.prompt(new AbortController().signal)
        await completion.promise
      },
      runtimeStatus: async (id) => {
        calls.push({ method: 'engine.status', input: id })
        return status
      },
      pendingInteraction: async (id) => ({
        available: true,
        interaction: { kind: 'input', executionId: id, question: 'Engine input' },
      }),
      ensureReattached: (_window, id) => capture('engine.reattach', id),
      provideInput: (input) => capture('engine.input', input),
      resolveConfirmation: (input) => capture('engine.approve', input),
      cancel: async (id) => {
        await capture('engine.cancel', id)
        return true
      },
    },
    prepareEnginePrompt: async () => 'prepared prompt',
  }
  return { options, calls, admission, completion }
}

void describe('session execution control plane', () => {
  void test('installed Platform owns native sessions while external bindings retain their engine', async () => {
    const f = portFixture()
    const native = await executionRouter(f.options).resolve('member')
    const conversationCalls: string[] = []
    f.options.conversation = {
      resolve: (id) => {
        conversationCalls.push(id)
        return native
      },
    }
    const resolver = executionRouter(f.options)
    assert.equal(await resolver.resolve('member'), native)
    assert.deepEqual(conversationCalls, ['member'])
    f.options.bindings.resolveExecutionBinding = async () => ({
      kind: 'engine',
      engineId: 'codex',
      workspaceRoot: '/workspace',
    })
    assert.equal((await resolver.resolve('external')).kind, 'engine')
    assert.deepEqual(conversationCalls, ['member'])
  })

  void test('Platform context receipt waits for admission and is confirmed before accepted resolves', async () => {
    const f = portFixture()
    const port = await executionRouter(f.options).resolve('member')
    let consumed = false
    const submission = port.submit(
      {} as BrowserWindow,
      { sessionId: 'member', messages: [] },
      () => {
        consumed = true
      }
    )
    await Promise.resolve()
    assert.equal(consumed, false)
    f.admission.resolve()
    await submission.accepted
    assert.equal(consumed, true)
    f.completion.resolve()
    await submission.completed
  })

  void test('native admission failure leaves the context receipt unconsumed', async () => {
    const f = portFixture()
    f.options.bindings.resolveExecutionBinding = async () => ({
      kind: 'engine',
      engineId: 'codex',
      workspaceRoot: '/project',
    })
    f.options.engine = new EngineExecutionCoordinator(undefined, () => false)
    const port = await executionRouter(f.options).resolve('disabled')
    let consumed = false
    const submission = port.submit(
      {} as BrowserWindow,
      { sessionId: 'disabled', messages: [] },
      () => {
        consumed = true
      }
    )
    await assert.rejects(submission.accepted, /未启用/u)
    await assert.rejects(submission.completed, /未启用/u)
    assert.equal(consumed, false)
  })

  void test('native admission confirms context before reporting accepted', async () => {
    const f = portFixture()
    f.options.bindings.resolveExecutionBinding = async () => ({
      kind: 'engine',
      engineId: 'codex',
      workspaceRoot: '/project',
    })
    const port = await executionRouter(f.options).resolve('native')
    let consumed = false
    const submission = port.submit(
      {} as BrowserWindow,
      { sessionId: 'native', messages: [] },
      () => {
        consumed = true
      }
    )
    await submission.accepted
    assert.equal(consumed, true)
    f.completion.resolve()
    await submission.completed
  })

  void test('binding selects the Platform owner and all commands use the bound member ID', async () => {
    const f = portFixture()
    const port = await executionRouter(f.options).resolve('member')
    const submission = port.submit({} as BrowserWindow, {
      sessionId: 'member',
      space: 'engine',
      messages: [{ role: 'user', textBlocks: ['hello'], toolCalls: [] }],
    })
    let accepted = false
    let completed = false
    void submission.accepted.then(() => {
      accepted = true
    })
    void submission.completed.then(() => {
      completed = true
    })
    await Promise.resolve()
    assert.equal(accepted, false)
    f.admission.resolve()
    await submission.accepted
    assert.equal(accepted, true)
    assert.equal(completed, false)
    assert.equal(port.kind, 'agent')
    assert.equal(port.capabilities.guidance, true)
    assert.equal((await port.status()).running, true)
    assert.equal((await port.pending('input')).interaction?.executionId, 'member')
    await port.input('answer')
    const authorization = { assertCurrent(): void {} }
    await port.guidance({ role: 'user', textBlocks: ['steer'], toolCalls: [] }, authorization)
    await port.approve({ approved: true })
    assert.equal((await port.cancel()).aborted, true)
    assert.deepEqual(f.calls.filter((call) => call.method.endsWith('.input'))[0]?.input, {
      sessionId: 'member',
      answer: 'answer',
    })
    assert.equal(f.calls.filter((call) => call.method.startsWith('engine.')).length, 0)
    f.completion.resolve()
    await submission.completed
  })

  void test('binding selects native control without importing Agent overrides and recovery runs only on pending with a window', async () => {
    const f = portFixture()
    f.options.bindings.resolveExecutionBinding = async () => ({
      kind: 'engine',
      engineId: 'codex',
      workspaceRoot: '/project',
    })
    const port = await executionRouter(f.options).resolve('native')
    const overrides = { model: 'native-model', goalMode: true }
    const submission = port.submit({} as BrowserWindow, {
      sessionId: 'native',
      space: 'project',
      provider: 'openai',
      model: 'agent-model',
      engineOverrides: overrides,
      messages: [{ role: 'user', messageId: 'input', textBlocks: ['hello'], toolCalls: [] }],
    })
    await submission.accepted
    const run = f.calls.find((call) => call.method === 'engine.run')?.input as Parameters<
      typeof f.options.engine.run
    >[1]
    assert.deepEqual(run.overrides, overrides)
    assert.equal('provider' in run, false)
    assert.equal(run.rootInputId, 'input')
    assert.equal(port.capabilities.contextGovernance, false)
    await assert.rejects(
      port.guidance({ role: 'user', textBlocks: ['steer'], toolCalls: [] }),
      /do not support live guidance/u
    )
    await port.status()
    await port.pending('input')
    assert.equal(
      f.calls.some((call) => call.method === 'engine.reattach'),
      false
    )
    await port.pending('input', {} as BrowserWindow)
    await port.input('answer')
    await port.approve({ approved: false, rejectionMessage: 'no' })
    await port.cancel()
    assert.equal(
      f.calls.some((call) => call.method === 'engine.reattach'),
      true
    )
    assert.equal(
      f.calls.some((call) => call.method.startsWith('conversation.')),
      false
    )
    f.completion.resolve()
    await submission.completed
  })

  void test('real native coordinator admits before prompt readiness, cancellation prevents launch and emits one terminal', async () => {
    const f = portFixture()
    const prompt = submissionGate()
    const events: ChatStreamEvent[] = []
    let driverStarts = 0
    const service = new EngineSessionService(new EngineSessionLedger(new MemoryWalStore()), () => {
      driverStarts += 1
      return createFakeDriver(async function* () {})
    })
    f.options.engine = new EngineExecutionCoordinator(
      service,
      () => true,
      () => createRecordingStreamBridge(events)
    )
    f.options.bindings.resolveExecutionBinding = async () => ({
      kind: 'engine',
      engineId: 'codex',
      workspaceRoot: '/project',
    })
    f.options.prepareEnginePrompt = async () => {
      await prompt.promise
      return 'late'
    }
    const port = await executionRouter(f.options).resolve('native-preparing')
    const submission = port.submit({} as BrowserWindow, {
      sessionId: 'native-preparing',
      space: 'engine',
      messages: [{ role: 'user', textBlocks: ['hello'], toolCalls: [] }],
    })
    await submission.accepted
    assert.equal((await port.status()).running, true)
    assert.equal((await port.cancel()).aborted, true)
    prompt.resolve()
    await submission.completed
    assert.equal(driverStarts, 0)
    assert.equal((await port.status()).running, false)
    assert.equal(events.filter((event) => event.type === 'end').length, 1)
    assert.equal(
      events.filter((event) => event.type === 'state' && event.payload.kind === 'aborted').length,
      1
    )
  })

  void test('native admission rejection rejects both promises and leaves no running owner', async () => {
    const f = portFixture()
    f.options.engine = new EngineExecutionCoordinator(undefined, () => false)
    f.options.bindings.resolveExecutionBinding = async () => ({
      kind: 'engine',
      engineId: 'codex',
      workspaceRoot: '/project',
    })
    const port = await executionRouter(f.options).resolve('disabled')
    const submission = port.submit({} as BrowserWindow, { sessionId: 'disabled', messages: [] })
    await assert.rejects(submission.accepted, /未启用/u)
    await assert.rejects(submission.completed, /未启用/u)
  })
})

void describe('application-owned engine lifecycle', () => {
  void test('logout cancels prompt preparation, login reuses the port and close seals it', async () => {
    const access = createSessionAccess()
    access.setAuthenticated(true)
    const entered = submissionGate()
    const released = submissionGate()
    let first = true
    let signal: AbortSignal | undefined
    let starts = 0
    const events: ChatStreamEvent[] = []
    const sessions = new EngineSessionService(new EngineSessionLedger(new MemoryWalStore()), () => {
      starts++
      return createFakeDriver(async function* () {})
    })
    const coordinator = new EngineExecutionCoordinator(
      sessions,
      () => true,
      () => createRecordingStreamBridge(events)
    )
    const owner = new EngineChatService({
      coordinator,
      bindings: { listEngineMemberSessionIds: async () => [] },
      isEnabled: () => true,
      assertAccess: () => access.assertAuthenticated(),
      preparePrompt: async (_payload, _binding, currentSignal) => {
        signal = currentSignal
        if (first) {
          first = false
          entered.resolve()
          await released.promise
        }
        currentSignal.throwIfAborted()
        return 'prompt'
      },
    })
    const account = createAccountRuntime({
      access,
      ingress: { async start() {}, async stop() {}, revokeAuthenticatedConnections() {} },
      interrupt: [() => owner.interrupt()],
      async refreshSession() {},
      onAccountReady() {},
    })
    await account.start()
    const port = owner.resolve('engine', {
      kind: 'engine',
      engineId: 'codex',
      workspaceRoot: '/project',
    })
    const request = {
      sessionId: 'engine',
      messages: [{ role: 'user' as const, textBlocks: ['go'], toolCalls: [] }],
    }
    const running = port.submit({} as BrowserWindow, request)
    await running.accepted
    await entered.promise
    access.setAuthenticated(false)
    await access.waitForTransition()
    assert.equal(signal?.aborted, true)
    assert.equal(starts, 0)
    assert.throws(() => port.submit({} as BrowserWindow, request), { code: 'AUTH' })
    released.resolve()
    await running.completed
    access.setAuthenticated(true)
    await access.waitForTransition()
    const rerun = port.submit({} as BrowserWindow, request)
    await rerun.accepted
    await rerun.completed
    assert.equal(starts, 1)
    const close = owner.close()
    assert.equal(owner.close(), close)
    assert.equal(owner.interrupt(), close)
    assert.throws(() => port.submit({} as BrowserWindow, request), { code: 'UNAVAILABLE' })
    await close
    await account.disposeAsync()
    assert.equal(events.filter((event) => event.type === 'end').length, 2)
  })

  void test('interruption waits for reattach preparation and invalidates its late result', async () => {
    const entered = submissionGate()
    const released = submissionGate()
    const sessions = new EngineSessionService(new EngineSessionLedger(new MemoryWalStore()), () =>
      assert.fail('late reattach must not start a driver')
    )
    sessions.prepareReattach = async () => {
      entered.resolve()
      await released.promise
      return { engineId: 'codex', engineSessionId: 'external' } as any
    }
    const coordinator = new EngineExecutionCoordinator(
      sessions,
      () => true,
      () => assert.fail('late reattach must not open a stream')
    )
    const pending = coordinator.ensureReattached({} as BrowserWindow, 'engine', {
      kind: 'engine',
      engineId: 'codex',
      workspaceRoot: '/project',
    })
    await entered.promise
    let stopped = false
    const stopping = coordinator.disable().then(() => {
      stopped = true
    })
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(stopped, false)
    released.resolve()
    await stopping
    await pending
    assert.equal((await coordinator.runtimeStatus('engine')).running, false)
  })

  void test('synchronous cancellation during admission observes the actual run completion', async () => {
    const sessions = new EngineSessionService(new EngineSessionLedger(new MemoryWalStore()), () =>
      assert.fail('cancelled admission must not start driver')
    )
    const events: ChatStreamEvent[] = []
    const coordinator = new EngineExecutionCoordinator(
      sessions,
      () => true,
      () => createRecordingStreamBridge(events)
    )
    let cancelled: Promise<boolean> | undefined
    await coordinator.run({} as BrowserWindow, {
      sessionId: 'engine',
      binding: { kind: 'engine', engineId: 'codex', workspaceRoot: '/project' },
      prompt: async () => assert.fail('cancelled admission must not prepare prompt'),
      overrides: {},
      locale: 'en-US',
      onSubmitted: () => {
        cancelled = coordinator.cancel('engine')
      },
    })
    assert.equal(await cancelled, true)
    assert.equal((await coordinator.runtimeStatus('engine')).running, false)
    assert.equal(events.filter((event) => event.type === 'end').length, 1)
  })

  void test('engine prompt uses only the current user text', () => {
    const controller = new AbortController()
    assert.equal(
      extractEngineUserPrompt(
        { sessionId: 'engine', messages: [{ role: 'user', textBlocks: ['go'], toolCalls: [] }] },
        controller.signal
      ),
      'go'
    )
    controller.abort()
    assert.throws(() =>
      extractEngineUserPrompt(
        { sessionId: 'engine', messages: [{ role: 'user', textBlocks: ['go'], toolCalls: [] }] },
        controller.signal
      ),
      { name: 'AbortError' }
    )
  })
})

void test('engine plugin cleanup coalesces, closes admission and still stops known runs after registry failure', async () => {
  const entered = submissionGate()
  const bindings = Promise.withResolvers<string[]>()
  const sessions = new EngineSessionService(new EngineSessionLedger(new MemoryWalStore()), () =>
    createFakeDriver(async function* () {})
  )
  const coordinator = new EngineExecutionCoordinator(
    sessions,
    () => true,
    () => createRecordingStreamBridge([])
  )
  let stopped = 0
  const disable = coordinator.disableEngine.bind(coordinator)
  coordinator.disableEngine = async (id, bound) => {
    stopped++
    await disable(id, bound)
  }
  const owner = new EngineChatService({
    coordinator,
    bindings: {
      listEngineMemberSessionIds: () => {
        entered.resolve()
        return bindings.promise
      },
    },
    isEnabled: () => true,
    assertAccess() {},
    preparePrompt: async () => 'prompt',
  })
  const port = owner.resolve('engine', {
    kind: 'engine',
    engineId: 'codex',
    workspaceRoot: '/project',
  })
  const stopping = owner.stopPlugin('codex')
  const failed = assert.rejects(stopping, AggregateError)
  await entered.promise
  assert.equal(owner.stopPlugin('codex'), stopping)
  assert.throws(() => port.submit({} as BrowserWindow, { sessionId: 'engine', messages: [] }), {
    code: 'UNAVAILABLE',
  })
  bindings.reject(new Error('registry read failed'))
  await failed
  assert.equal(stopped, 1)
})
