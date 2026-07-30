import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import type { ChatFolderRegistrySnapshot } from '@velaros-ai/core/types'

import {
  CLAUDE_CODE_ENGINE,
  CODEX_ENGINE,
} from '../../../../../apps/desktop/src/main/agent/engines/descriptors'
import {
  EngineSessionLedger,
  type EngineTurnWalStore,
} from '../../../../../apps/desktop/src/main/agent/engines/EngineSessionLedger'
import { EngineSessionService } from '../../../../../apps/desktop/src/main/agent/engines/EngineSessionService'
import { ChatFolderRegistryStore } from '../../../../../apps/desktop/src/main/storage/chat/FolderRegistryStore'

class MemoryWalStore implements EngineTurnWalStore {
  public readonly lines = new Map<string, string[]>()

  public async readLines(sessionId: string): Promise<string[]> {
    return [...(this.lines.get(sessionId) ?? [])]
  }

  public async appendLine(sessionId: string, line: string): Promise<void> {
    this.lines.set(sessionId, [...(this.lines.get(sessionId) ?? []), line.trim()])
  }

  public async replaceLines(sessionId: string, lines: readonly string[]): Promise<void> {
    this.lines.set(sessionId, lines.map((line) => line.trim()))
  }

  public async remove(sessionId: string): Promise<void> {
    this.lines.delete(sessionId)
  }
}

void describe('external agent engine contracts', () => {
  void test('keeps verified CLI facts declarative and dangerous flags out of every profile', () => {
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
    assert.deepEqual(CODEX_ENGINE.sandboxProfiles.unattended, [
      '--sandbox',
      'workspace-write',
      '--ask-for-approval',
      'never',
    ])

    const allArguments = [
      ...Object.values(CLAUDE_CODE_ENGINE.sandboxProfiles).flat(),
      ...Object.values(CODEX_ENGINE.sandboxProfiles).flat(),
    ]
    assert.equal(allArguments.includes('--dangerously-skip-permissions'), false)
    assert.equal(
      allArguments.includes('--dangerously-bypass-approvals-and-sandbox'),
      false
    )
  })

  void test('persists approval before exposure and rebuilds only unfinished WAL state', async () => {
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
      title: 'Run command',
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
    assert.deepEqual(
      await ledger.getTurn(sessionId, 1),
      {
        velarSessionId: sessionId,
        engineId: 'codex',
        engineSessionId: 'thread-1',
        turnSeq: 1,
        lastEventSeq: 9,
        deliveredTextChars: 42,
        pendingApprovals: [],
        startedAt: 1,
        state: 'aborted',
      }
    )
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
          title: 'Run command',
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
          title: 'Stale approval',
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
      kind: 'chat' as const,
      title: id,
      titleManuallyEdited: false,
      isPinned: false,
      sidebarOrder: null,
      archivedAt: null,
      archivedMembers: [],
      surfaceScope: null,
      executionBinding,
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
        /只能属于一个 folder/
      )
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
