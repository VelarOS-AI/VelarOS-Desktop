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

import { CLAUDE_CODE_ENGINE, CODEX_ENGINE } from '@mods/agent-engines/main/runtime/descriptors'
import type { EngineDriver } from '@mods/agent-engines/main/runtime/EngineDriver'
import {
  EngineSessionLedger,
  type EngineTurnWalStore,
} from '@mods/agent-engines/main/runtime/EngineSessionLedger'
import { EngineSessionService } from '@mods/agent-engines/main/runtime/EngineSessionService'
import type { EngineStreamItem, EngineTurnRequest } from '@mods/agent-engines/main/runtime/types'
import {
  convergeDisabledEngineRuntime,
  EngineExecutionCoordinator,
  type EngineStreamBridge,
} from '@mods/agent-engines/main/chat/EngineExecutionCoordinator'
import { ChatFolderRegistryStore } from '../../../../../src/main/storage/chat/FolderRegistryStore'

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

  void test('converges orphaned WAL and stale approvals when the engine gate closes', async () => {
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

    await service.cancel(sessionId)
    const settled = await ledger.getTurn(sessionId, 1)
    assert.equal(settled?.state, 'aborted')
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
      assert.equal((await ledger.getTurn(sessionId, 2))?.state, 'aborted')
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
      await assert.rejects(
        store.resolveExecutionBinding('solo-session'),
        /非法 memberExecutionBindings/
      )
      assert.throws(() => store.saveSync(validSnapshot), /非法 memberExecutionBindings/)

      await writeFile(path, '{"version":1,"folders":', 'utf8')
      await assert.rejects(store.resolveExecutionBinding('solo-session'), /folders\.json 无效/)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
