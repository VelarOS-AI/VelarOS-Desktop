/**
 * @test-meta
 * title: 工作区领域服务
 * summary: 领域 · 工作区：验证工作区领域服务的核心行为与回归场景。
 * area: domain
 */
/**
 * WorkspaceDomainService tests — post @velaros/workspace kernel integration.
 *
 * All file I/O now goes through the workspace kernel.
 * These tests verify that the domain service correctly delegates to the kernel.
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import type { WorkspaceKernel } from '@velaros/workspace'

import { WorkspaceCollaborationCoordinator } from '../../../main/workspace/collaboration'
import type { WorkspaceKernelRegistry } from '../../../main/workspace/domain/KernelRegistry'
import { WorkspaceTransactionPreviewCache } from '../../../main/workspace/domain/PreviewCache'
import type { WorkspaceRootService } from '../../../main/workspace/domain/Roots'
import { WorkspaceDomainService } from '../../../main/workspace/domain/Service'

// ---------------------------------------------------------------------------
// Minimal kernel mock
// ---------------------------------------------------------------------------

function createMockKernel(
  rootPath: string,
  onPrepared?: (tx: unknown) => void,
  packageJsonContent = 'test'
): WorkspaceKernel & { calls: string[] } {
  const calls: string[] = []
  const txId = 'tx-test-001'

  const mockPatch = {
    patchId: 'patch-1',
    strategyId: 'core.text-patch',
    path: 'test.ts',
    diff: '+new line\n',
    changedLines: 1,
    risk: 'low' as const,
    oldContent: '',
    newContent: 'new line\n',
  }
  const mockTx = {
    transactionId: txId,
    status: 'prepared' as const,
    patches: [mockPatch],
    changedFiles: [join(rootPath, 'test.ts')],
    diff: '+new line\n',
    changedLines: 1,
    risk: 'low' as const,
    createdAt: Date.now(),
    baseSnapshots: [],
  }

  return {
    calls,
    root: rootPath,
    policy: {} as any,
    providers: {
      command: {
        run: () => ({ exitCode: 0, stdout: '', stderr: '' }),
      },
    },
    observe: async () => {
      calls.push('observe')
      return { root: rootPath, files: [], revision: 'r1', createdAt: Date.now() }
    },
    listFiles: async (_input?: any) => {
      calls.push('listFiles')
      return []
    },
    stat: async (input: any) => {
      calls.push('stat')
      return {
        path: input.path,
        absolutePath: input.path,
        exists: true,
        kind: 'file',
        sizeBytes: 0,
        estimatedTokens: 1,
        lineCount: 1,
        isBinary: false,
        readableText: true,
        mtimeMs: 0,
        revision: 'r1',
        recommendedRead: { path: input.path, range: { startLine: 1, endLine: 1 } },
        warnings: [],
      }
    },
    read: async (input: any) => {
      calls.push('read')
      return {
        snapshot: {
          path: input.path,
          absPath: input.path,
          exists: true,
          isDirectory: false,
          isBinary: false,
          size: 0,
          sha256: '',
          revision: 'r1',
          mtimeMs: 0,
          adapterIds: [],
        },
        content: input.path === 'package.json' ? packageJsonContent : 'test',
        totalLines: 1,
      }
    },
    search: async () => {
      calls.push('search')
      return { query: '', hits: [] }
    },
    listSymbols: async () => {
      calls.push('listSymbols')
      return []
    },
    resolveTarget: async () => {
      calls.push('resolveTarget')
      return { status: 'not_found', reason: 'mock' } as any
    },
    createTaskContext: () => {
      calls.push('createTaskContext')
      return {} as any
    },
    buildEvidencePack: async () => {
      calls.push('buildEvidencePack')
      return {} as any
    },
    prepareEdit: async () => {
      calls.push('prepareEdit')
      onPrepared?.(mockTx)
      return mockTx as any
    },
    discardTransaction: () => {
      calls.push('discardTransaction')
      return { discarded: true }
    },
    amendEdit: async () => {
      calls.push('amendEdit')
      return mockTx as any
    },
    fixTransaction: async () => {
      calls.push('fixTransaction')
      return {
        ok: true,
        changed: false,
        transactionId: txId,
        changedFiles: [],
        fixes: [],
        diagnostics: [],
      }
    },
    applyEdit: async () => {
      calls.push('applyEdit')
      return {
        status: 'applied',
        transactionId: txId,
        changedFiles: [],
        oldRevisions: {},
        newRevisions: {},
      }
    },
    validate: async () => {
      calls.push('validate')
      return { ok: true, checks: [], diagnostics: [] }
    },
    rollback: async () => {
      calls.push('rollback')
      return { status: 'rolled_back', transactionId: txId, changedFiles: [] }
    },
    diff: async () => {
      calls.push('diff')
      return { diff: '', changedFiles: [], changedLines: 0 }
    },
    getTransaction: () => {
      calls.push('getTransaction')
      return mockTx as any
    },
    status: async () => {
      calls.push('status')
      return {
        root: rootPath,
        transactions: 0,
        targets: 0,
        journalEvents: 0,
        locks: [],
        plugins: [],
        adapters: [],
        validators: [],
        runningBatches: 0,
      }
    },
    getJournal: () => {
      calls.push('getJournal')
      return []
    },
    runBatch: async () => {
      calls.push('runBatch')
      return { results: [] } as any
    },
    registerHook: () => {
      calls.push('registerHook')
    },
  }
}

function createDomainService(
  rootPath: string,
  options: {
    currentSessionId?: string
    onWorkspaceFilesChanged?: (event: {
      rootPath: string
      paths: string[]
      sessionIds: string[]
      source?: string
      changedAt: number
    }) => void
    packageJsonContent?: string
    txPreviewCache?: WorkspaceTransactionPreviewCache
    collaborationCoordinator?: WorkspaceCollaborationCoordinator
    kernel?: WorkspaceKernel & { calls: string[] }
    snapshotService?: unknown
    sessionRoots?: string[]
  } = {}
) {
  const txPreviewCache = options.txPreviewCache ?? new WorkspaceTransactionPreviewCache()
  const mockKernel = options.kernel ?? createMockKernel(rootPath, (tx) => {
    const sessionId = options.currentSessionId?.trim()
    if (sessionId) txPreviewCache.recordPrepared(rootPath, tx as any, sessionId)
  }, options.packageJsonContent)

  const kernelRegistry: WorkspaceKernelRegistry = {
    getOrCreate: async () => mockKernel,
    get: () => mockKernel,
    has: () => true,
    getBridge: () => undefined,
  } as any

  const rootService: WorkspaceRootService = {
    getExecutionRootPath: () => rootPath,
    getActiveRootPath: () => rootPath,
    getCurrentSessionId: () => options.currentSessionId ?? null,
    listRoots: () =>
      (options.sessionRoots ?? [rootPath]).map((path) => ({
        path,
        source: 'project',
        addedAt: 1,
        lastActiveAt: 1,
        exists: true,
      })),
  } as any

  const domainService = new WorkspaceDomainService(
    {} as any, // commandRunner
    {} as any, // gitStore
    {} as any, // verificationService
    kernelRegistry,
    rootService,
    txPreviewCache,
    (options.snapshotService ?? {}) as any, // snapshotService
    options.onWorkspaceFilesChanged,
    options.collaborationCoordinator
  )

  return { domainService, mockKernel }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('WorkspaceDomainService: getRootPath returns root from workspaceRootService', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-domain-'))
  try {
    const { domainService } = createDomainService(tmpDir)
    assert.equal(domainService.getRootPath(), tmpDir)
  } finally {
    await rm(tmpDir, { recursive: true })
  }
})

test('WorkspaceDomainService: listFiles delegates to kernel listFiles', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-domain-'))
  try {
    const { domainService, mockKernel } = createDomainService(tmpDir)
    await domainService.listFiles()
    assert.ok(mockKernel.calls.includes('listFiles'))
  } finally {
    await rm(tmpDir, { recursive: true })
  }
})

test('WorkspaceDomainService: readFile delegates to kernel read', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-domain-'))
  try {
    const { domainService, mockKernel } = createDomainService(tmpDir)
    const result = await domainService.readFile('hello.ts')
    assert.ok(mockKernel.calls.includes('read'))
    assert.ok(result.content !== undefined)
  } finally {
    await rm(tmpDir, { recursive: true })
  }
})

test('WorkspaceDomainService: searchInFiles delegates to kernel search', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-domain-'))
  try {
    const { domainService, mockKernel } = createDomainService(tmpDir)
    await domainService.searchInFiles({ query: 'test' })
    assert.ok(mockKernel.calls.includes('search'))
  } finally {
    await rm(tmpDir, { recursive: true })
  }
})

test('WorkspaceDomainService: diffWorkspaceCheckpoint delegates to snapshot service', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-domain-'))
  try {
    const calls: any[] = []
    const snapshotService = {
      diff: async (input: any) => {
        calls.push(input)
        return {
          changes: [
            {
              root: tmpDir,
              path: 'a.txt',
              patch: '@@\n+next\n',
              additions: 1,
              deletions: 0,
              status: 'added',
              binary: false,
            },
          ],
          failedRoots: [],
        }
      },
    }
    const { domainService } = createDomainService(tmpDir, { snapshotService })
    const before = { roots: [{ root: tmpDir, commitId: 'before' }] }
    const after = { roots: [{ root: tmpDir, commitId: 'after' }] }

    const result = await domainService.diffWorkspaceCheckpoint({ before, after })

    assert.deepEqual(calls, [{ before, after }])
    assert.equal(result.changes[0]?.path, 'a.txt')
  } finally {
    await rm(tmpDir, { recursive: true })
  }
})

test('WorkspaceDomainService: captureWorkspaceCheckpoint limits roots to explicit workspace context root', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-domain-'))
  const otherRoot = await mkdtemp(join(tmpdir(), 'ws-domain-other-'))
  try {
    const calls: any[] = []
    const snapshotService = {
      capture: async (input: any) => {
        calls.push(input)
        return { roots: input.roots.map((root: string) => ({ root, commitId: 'commit-1' })) }
      },
    }
    const { domainService } = createDomainService(tmpDir, {
      snapshotService,
      sessionRoots: [tmpDir, otherRoot],
    })

    const result = await domainService.captureWorkspaceCheckpoint({
      sessionId: 'session-1',
      checkpointId: 'checkpoint-1',
      label: 'Checkpoint',
      rootPath: tmpDir,
    })

    assert.deepEqual(calls.map((call) => call.roots), [[tmpDir]])
    assert.deepEqual(result.snapshot.roots, [{ root: tmpDir, commitId: 'commit-1' }])
  } finally {
    await rm(tmpDir, { recursive: true })
    await rm(otherRoot, { recursive: true })
  }
})

test('WorkspaceDomainService: getProjectInfo degrades invalid package.json metadata', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-domain-'))
  try {
    const { domainService } = createDomainService(tmpDir, {
      packageJsonContent: '{"name":"broken","scripts":{"test":"bun test",}',
    })
    const info = await domainService.getProjectInfo()
    assert.deepEqual(info, {
      name: null,
      version: null,
      packageManager: null,
      framework: null,
      language: 'unknown',
      scripts: [],
      hasTests: false,
      hasBuild: false,
      hasLint: false,
      hasTypeCheck: false,
    })
  } finally {
    await rm(tmpDir, { recursive: true })
  }
})

test('WorkspaceDomainService: writeFile delegates to kernel prepareEdit + applyEdit', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-domain-'))
  try {
    const { domainService, mockKernel } = createDomainService(tmpDir)
    await domainService.writeFile('new.ts', 'const y = 1')
    assert.ok(mockKernel.calls.includes('prepareEdit'))
    assert.ok(mockKernel.calls.includes('applyEdit'))
  } finally {
    await rm(tmpDir, { recursive: true })
  }
})

test('WorkspaceTransactionPreviewCache ignores transactions without session ownership', () => {
  const cache = new WorkspaceTransactionPreviewCache()
  const tx = {
    transactionId: 'tx-session-required',
    patches: [
      {
        path: 'owned.ts',
        oldContent: '',
        newContent: 'content',
      },
    ],
  } as any

  cache.recordPrepared('/repo', tx, null as any)
  assert.equal(cache.get('tx-session-required'), undefined)

  cache.recordPrepared('/repo', tx, 'session-owned')
  assert.equal(cache.get('tx-session-required')?.sessionId, 'session-owned')
})

test('WorkspaceTransactionPreviewCache reloads persisted previews as reversible fallback evidence', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-preview-cache-'))
  try {
    const cachePath = join(tmpDir, 'preview-cache.json')
    const cache = new WorkspaceTransactionPreviewCache(cachePath)
    cache.recordPrepared(
      '/repo',
      {
        transactionId: 'tx-persisted',
        patches: [
          {
            path: 'created.ts',
            oldContent: undefined,
            newContent: 'generated\n',
            metadata: { op: 'create_file' },
          },
          {
            path: 'deleted.ts',
            oldContent: 'old\n',
            newContent: '',
            metadata: { op: 'delete_file' },
          },
        ],
      } as any,
      'session-owned'
    )

    const reloaded = new WorkspaceTransactionPreviewCache(cachePath)
    const entry = reloaded.get('tx-persisted')

    assert.equal(entry?.preview.revertAvailable, true)
    assert.equal(entry?.previews[0]?.revertAvailable, true)
    assert.equal((entry?.previews[0] as any)?.deleted, false)
    assert.equal((entry?.previews[1] as any)?.deleted, true)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('WorkspaceDomainService: rollbackFileChange calls kernel rollback', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-domain-'))
  try {
    const { domainService, mockKernel } = createDomainService(tmpDir, {
      currentSessionId: 'chat-session-1',
    })
    await domainService.writeFile('rollback.ts', 'content')
    const result = await domainService.rollbackFileChange('tx-test-001')
    assert.equal(result.rolledBack, true)
    assert.ok(mockKernel.calls.includes('rollback'))
  } finally {
    await rm(tmpDir, { recursive: true })
  }
})

test('WorkspaceDomainService: rollbackFileChange replays persisted preview when original transaction is gone', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-domain-'))
  try {
    const cachePath = join(tmpDir, 'preview-cache.json')
    const seeded = new WorkspaceTransactionPreviewCache(cachePath)
    seeded.recordPrepared(
      tmpDir,
      {
        transactionId: 'tx-persisted',
        patches: [
          {
            path: 'created.ts',
            oldContent: undefined,
            newContent: 'generated\n',
            metadata: { op: 'create_file' },
          },
        ],
      } as any,
      'chat-session-1'
    )
    const txPreviewCache = new WorkspaceTransactionPreviewCache(cachePath)
    const preparedInputs: any[] = []
    const mockKernel = createMockKernel(tmpDir)
    mockKernel.getTransaction = () => undefined
    mockKernel.rollback = async () => {
      throw new Error('原事务不应被直接回滚')
    }
    mockKernel.prepareEdit = async (input: any) => {
      preparedInputs.push(input)
      return {
        transactionId: 'tx-replay',
        status: 'prepared',
        patches: [],
        changedFiles: ['created.ts'],
        diff: '',
        changedLines: 0,
        risk: 'low',
        createdAt: Date.now(),
        baseSnapshots: [],
      } as any
    }
    mockKernel.applyEdit = async (input: any) => {
      mockKernel.calls.push(`apply:${input.transactionId}`)
      return {
        status: 'applied',
        transactionId: input.transactionId,
        changedFiles: ['created.ts'],
        oldRevisions: {},
        newRevisions: {},
      } as any
    }
    const { domainService } = createDomainService(tmpDir, {
      currentSessionId: 'chat-session-1',
      txPreviewCache,
      kernel: mockKernel,
    })

    const result = await domainService.rollbackFileChange('tx-persisted')

    assert.equal(result.rolledBack, true)
    assert.deepEqual(preparedInputs.map((input) => input.operations), [
      [{ operation: { type: 'delete_file', path: 'created.ts' } }],
    ])
    assert.ok(mockKernel.calls.includes('apply:tx-replay'))
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('WorkspaceDomainService: restoreFileChange replays persisted delete preview when original transaction is gone', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-domain-'))
  try {
    const cachePath = join(tmpDir, 'preview-cache.json')
    const seeded = new WorkspaceTransactionPreviewCache(cachePath)
    seeded.recordPrepared(
      tmpDir,
      {
        transactionId: 'tx-delete-persisted',
        patches: [
          {
            path: 'deleted.ts',
            oldContent: 'old\n',
            newContent: '',
            metadata: { op: 'delete_file' },
          },
        ],
      } as any,
      'chat-session-1'
    )
    const txPreviewCache = new WorkspaceTransactionPreviewCache(cachePath)
    const preparedInputs: any[] = []
    const mockKernel = createMockKernel(tmpDir)
    mockKernel.getTransaction = () => undefined
    mockKernel.applyEdit = async (input: any) => {
      if (input.transactionId === 'tx-delete-persisted') {
        throw new Error('原事务不应被直接恢复')
      }
      mockKernel.calls.push(`apply:${input.transactionId}`)
      return {
        status: 'applied',
        transactionId: input.transactionId,
        changedFiles: ['deleted.ts'],
        oldRevisions: {},
        newRevisions: {},
      } as any
    }
    mockKernel.prepareEdit = async (input: any) => {
      preparedInputs.push(input)
      return {
        transactionId: 'tx-delete-replay',
        status: 'prepared',
        patches: [],
        changedFiles: ['deleted.ts'],
        diff: '',
        changedLines: 0,
        risk: 'low',
        createdAt: Date.now(),
        baseSnapshots: [],
      } as any
    }
    const { domainService } = createDomainService(tmpDir, {
      currentSessionId: 'chat-session-1',
      txPreviewCache,
      kernel: mockKernel,
    })

    const result = await domainService.restoreFileChange('tx-delete-persisted')

    assert.equal(result.rolledBack, false)
    assert.deepEqual(preparedInputs.map((input) => input.operations), [
      [{ operation: { type: 'delete_file', path: 'deleted.ts' } }],
    ])
    assert.ok(mockKernel.calls.includes('apply:tx-delete-replay'))
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('WorkspaceDomainService: rollbackFileChange rejects while the same session has an active main agent', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-domain-'))
  try {
    const collaborationCoordinator = new WorkspaceCollaborationCoordinator()
    collaborationCoordinator.registerActor({
      actorId: 'main-agent:chat-session-1:execution-1',
      kind: 'main-agent',
      rootPath: tmpDir,
      sessionId: 'chat-session-1',
      status: 'active',
      summary: 'running agent turn',
    })
    const { domainService, mockKernel } = createDomainService(tmpDir, {
      currentSessionId: 'chat-session-1',
      collaborationCoordinator,
    })

    await domainService.writeFile('rollback.ts', 'content')

    await assert.rejects(
      () => domainService.rollbackFileChange('tx-test-001'),
      /协作冲突|main-agent:chat-session-1:execution-1/
    )
    assert.equal(mockKernel.calls.includes('rollback'), false)
  } finally {
    await rm(tmpDir, { recursive: true })
  }
})

test('WorkspaceDomainService: rollbackFileChange emits a workspace files changed event', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-domain-'))
  try {
    const events: Array<{
      rootPath: string
      paths: string[]
      sessionIds: string[]
      source?: string
      changedAt: number
    }> = []
    const { domainService } = createDomainService(tmpDir, {
      currentSessionId: 'chat-session-1',
      onWorkspaceFilesChanged: (event) => events.push(event),
    })

    await domainService.writeFile('rollback.ts', 'content')
    await domainService.rollbackFileChange('tx-test-001')

    assert.equal(events.length, 1)
    assert.equal(events[0]?.rootPath, tmpDir)
    assert.deepEqual(events[0]?.paths, ['test.ts'])
    assert.deepEqual(events[0]?.sessionIds, ['chat-session-1'])
    assert.equal(events[0]?.source, 'file-change-transaction')
    assert.equal(typeof events[0]?.changedAt, 'number')
  } finally {
    await rm(tmpDir, { recursive: true })
  }
})

test('WorkspaceDomainService: restoreFileChange emits a workspace files changed event', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-domain-'))
  try {
    const events: Array<{
      rootPath: string
      paths: string[]
      sessionIds: string[]
      source?: string
      changedAt: number
    }> = []
    const { domainService } = createDomainService(tmpDir, {
      currentSessionId: 'chat-session-1',
      onWorkspaceFilesChanged: (event) => events.push(event),
    })

    await domainService.writeFile('restore.ts', 'content')
    await domainService.rollbackFileChange('tx-test-001')
    await domainService.restoreFileChange('tx-test-001')

    assert.equal(events.length, 2)
    assert.equal(events[1]?.rootPath, tmpDir)
    assert.deepEqual(events[1]?.paths, ['test.ts'])
    assert.deepEqual(events[1]?.sessionIds, ['chat-session-1'])
    assert.equal(events[1]?.source, 'file-change-transaction')
    assert.equal(typeof events[1]?.changedAt, 'number')
  } finally {
    await rm(tmpDir, { recursive: true })
  }
})

test('WorkspaceDomainService: getFileChangePreview can select a file from a multi-file transaction', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'ws-domain-'))
  try {
    const txPreviewCache = new WorkspaceTransactionPreviewCache()
    txPreviewCache.recordPrepared(
      tmpDir,
      {
        transactionId: 'tx-multi',
        patches: [
          {
            path: 'src/a.ts',
            oldContent: 'a1\n',
            newContent: 'a2\n',
          },
          {
            path: 'src/b.ts',
            oldContent: 'b1\n',
            newContent: 'b2\n',
          },
        ],
      } as any,
      'chat-session-1'
    )
    const { domainService } = createDomainService(tmpDir, {
      currentSessionId: 'chat-session-1',
      txPreviewCache,
    })

    const defaultPreview = await domainService.getFileChangePreview('tx-multi')
    const selectedPreview = await domainService.getFileChangePreview('tx-multi', 'src/b.ts')

    assert.equal(defaultPreview.path, 'src/a.ts')
    assert.equal(selectedPreview.path, 'src/b.ts')
    assert.equal(selectedPreview.beforeContent, 'b1\n')
    assert.equal(selectedPreview.afterContent, 'b2\n')
  } finally {
    await rm(tmpDir, { recursive: true })
  }
})
