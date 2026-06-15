/**
 * @test-meta
 * title: 工作台项目代码索引生命周期
 * summary: 主进程 · 工作台：验证项目 AI 索引入口只预热 CodeGraph，不自动写入项目记忆。
 * area: main
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { AppError } from '@velaros/core/error'
import type { WorkbenchIndexProjectResult, WorkbenchProjectAiIndexStatus } from '@velaros/core/types'

import { ProjectMemoryLifecycle } from '../../../../main/workspace/workbench/ProjectMemoryLifecycle'

async function withTempProject<T>(fn: (rootPath: string) => Promise<T>): Promise<T> {
  const rootPath = await mkdtemp(join(tmpdir(), 'vela-project-code-index-'))

  try {
    await mkdir(join(rootPath, '.git'), { recursive: true })
    return await fn(rootPath)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
}

function createProjectIndex(rootPath: string): WorkbenchIndexProjectResult {
  return {
    projectRoot: rootPath,
    path: '.',
    scannedFiles: 2,
    skippedFiles: 0,
    truncated: false,
    files: [
      {
        path: 'package.json',
        content: JSON.stringify({ name: 'demo', scripts: { test: 'bun test' } }),
        size: 48,
        modifiedAt: 1_000,
        totalLines: 1,
        truncated: false,
      },
      {
        path: 'src/index.ts',
        content: 'export const value = 1\n',
        size: 23,
        modifiedAt: 1_001,
        totalLines: 1,
        truncated: false,
      },
    ],
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const startedAt = Date.now()
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error('Timed out waiting for project index lifecycle')
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

test('scheduleProjectIndex warms CodeGraph without creating project memory state', async () => {
  await withTempProject(async (rootPath) => {
    let warmupCalls = 0
    const latestStatus = {
      current: null as Nullable<WorkbenchProjectAiIndexStatus>,
    }

    const lifecycle = new ProjectMemoryLifecycle(
      {
        available: true,
        warmupProject: async () => {
          warmupCalls += 1
          return {
            initialized: true,
            diagnostics: {
              providerId: 'codegraph',
              providerLabel: 'CodeGraph',
              version: '1.0.0',
              initialized: true,
              indexing: false,
              watching: true,
              pendingFiles: [],
              stats: {
                fileCount: 2,
                nodeCount: 3,
                edgeCount: 1,
                frameworks: ['typescript'],
              },
              backend: 'node-sqlite',
              journalMode: 'wal',
              lastError: null,
            },
          }
        },
      } as any
    )

    lifecycle.addStatusListener((status) => {
      latestStatus.current = status
    })

    lifecycle.scheduleProjectIndex(createProjectIndex(rootPath), {
      force: true,
      forceCodeGraph: true,
    })

    await waitFor(() => warmupCalls === 1 && latestStatus.current?.status === 'ready')

    assert.equal(warmupCalls, 1)
    assert.equal(latestStatus.current?.memoryId, null)
    assert.equal(latestStatus.current?.codeIndex?.initialized, true)
  })
})

test('scheduleProjectIndex reports failure when CodeGraph warmup stays uninitialized', async () => {
  await withTempProject(async (rootPath) => {
    const latestStatus = {
      current: null as Nullable<WorkbenchProjectAiIndexStatus>,
    }

    const lifecycle = new ProjectMemoryLifecycle(
      {
        available: true,
        warmupProject: async () => ({
          initialized: false,
          diagnostics: {
            providerId: 'codegraph',
            providerLabel: 'CodeGraph',
            version: '1.0.0',
            initialized: false,
            indexing: false,
            watching: false,
            pendingFiles: [],
            stats: {
              fileCount: 0,
              nodeCount: 0,
              edgeCount: 0,
              frameworks: [],
            },
            backend: null,
            journalMode: null,
            lastError: 'CodeGraph 未初始化。',
          },
        }),
      } as any
    )

    lifecycle.addStatusListener((status) => {
      latestStatus.current = status
    })

    lifecycle.scheduleProjectIndex(createProjectIndex(rootPath), {
      force: true,
      forceCodeGraph: true,
    })

    await waitFor(() => latestStatus.current?.status === 'failed')

    assert.equal(latestStatus.current?.memoryId, null)
    assert.equal(latestStatus.current?.codeIndex?.initialized, false)
    assert.match(latestStatus.current?.error ?? '', /CodeGraph 未初始化/)
  })
})

test('scheduleProjectIndex treats unavailable CodeGraph provider as code index diagnostic, not lifecycle failure', async () => {
  await withTempProject(async (rootPath) => {
    const latestStatus = {
      current: null as Nullable<WorkbenchProjectAiIndexStatus>,
    }

    const lifecycle = new ProjectMemoryLifecycle(
      {
        available: true,
        warmupProject: async () => {
          throw new AppError(
            'PLATFORM',
            '本地 CodeGraph 平台包未安装。',
            null,
            { codeIntelligence: 'provider-unavailable' }
          )
        },
      } as any
    )

    lifecycle.addStatusListener((status) => {
      latestStatus.current = status
    })

    lifecycle.scheduleProjectIndex(createProjectIndex(rootPath), {
      force: true,
      forceCodeGraph: true,
    })

    await waitFor(() => latestStatus.current?.status === 'ready')

    assert.equal(latestStatus.current?.memoryId, null)
    assert.equal(latestStatus.current?.codeIndex?.initialized, false)
    assert.equal(latestStatus.current?.codeIndex?.lastError, '本地 CodeGraph 平台包未安装。')
    assert.equal(latestStatus.current?.error, null)
  })
})

test('scheduleProjectIndex builds CodeGraph for complete minimal projects without checking code volume', async () => {
  await withTempProject(async (rootPath) => {
    let warmupCalls = 0
    const latestStatus = {
      current: null as Nullable<WorkbenchProjectAiIndexStatus>,
    }

    const lifecycle = new ProjectMemoryLifecycle(
      {
        available: true,
        warmupProject: async () => {
          warmupCalls += 1
          return {
            initialized: true,
            diagnostics: {
              providerId: 'codegraph',
              providerLabel: 'CodeGraph',
              version: '1.0.0',
              initialized: true,
              indexing: false,
              watching: true,
              pendingFiles: [],
              stats: {
                fileCount: 2,
                nodeCount: 2,
                edgeCount: 1,
                frameworks: ['typescript'],
              },
              backend: 'node-sqlite',
              journalMode: 'wal',
              lastError: null,
            },
          }
        },
      } as any
    )

    lifecycle.addStatusListener((status) => {
      latestStatus.current = status
    })

    lifecycle.scheduleProjectIndex(createProjectIndex(rootPath), { force: true })

    await waitFor(() => warmupCalls === 1 && latestStatus.current?.status === 'ready')

    assert.equal(warmupCalls, 1)
    assert.equal(latestStatus.current?.codeIndex?.initialized, true)
    assert.equal(latestStatus.current?.codeIndex?.skipped, undefined)
  })
})

test('scheduleProjectIndex skips CodeGraph for incomplete project folders', async () => {
  await withTempProject(async (rootPath) => {
    let warmupCalls = 0
    const latestStatus = {
      current: null as Nullable<WorkbenchProjectAiIndexStatus>,
    }

    const lifecycle = new ProjectMemoryLifecycle(
      {
        available: true,
        warmupProject: async () => {
          warmupCalls += 1
          throw new Error('incomplete project should not build CodeGraph')
        },
      } as any
    )

    lifecycle.addStatusListener((status) => {
      latestStatus.current = status
    })

    lifecycle.scheduleProjectIndex(
      {
        projectRoot: rootPath,
        path: '.',
        scannedFiles: 1,
        skippedFiles: 0,
        truncated: false,
        files: [
          {
            path: 'README.md',
            content: '# Scratch\n',
            size: 10,
            modifiedAt: 1_000,
            totalLines: 1,
            truncated: false,
          },
        ],
      },
      { force: true }
    )

    await waitFor(() => latestStatus.current?.status === 'ready')

    assert.equal(warmupCalls, 0)
    assert.equal(latestStatus.current?.codeIndex?.initialized, false)
    assert.equal(latestStatus.current?.codeIndex?.skipped, true)
  })
})

test('scheduleProjectCodeGraphSync debounces project changes and refreshes code index diagnostics', async () => {
  await withTempProject(async (rootPath) => {
    let warmupCalls = 0
    let syncCalls = 0
    const latestStatus = {
      current: null as Nullable<WorkbenchProjectAiIndexStatus>,
    }
    const enabledProjects = new Set<string>()

    const lifecycle = new ProjectMemoryLifecycle(
      {
        available: true,
        isProjectEnabled: (projectRoot: string) => enabledProjects.has(projectRoot),
        warmupProject: async ({ projectRoot }: { projectRoot: string }) => {
          warmupCalls += 1
          enabledProjects.add(projectRoot)
          return {
            initialized: true,
            diagnostics: {
              providerId: 'codegraph',
              providerLabel: 'CodeGraph',
              version: '1.0.0',
              initialized: true,
              indexing: false,
              watching: true,
              pendingFiles: [],
              stats: {
                fileCount: 2,
                nodeCount: 3,
                edgeCount: 1,
                frameworks: ['typescript'],
              },
              backend: 'node-sqlite',
              journalMode: 'wal',
              lastError: null,
            },
          }
        },
        syncProject: async () => {
          syncCalls += 1
          return {
            changed: true,
            diagnostics: {
              providerId: 'codegraph',
              providerLabel: 'CodeGraph',
              version: '1.0.1',
              initialized: true,
              indexing: false,
              watching: true,
              pendingFiles: [],
              stats: {
                fileCount: 3,
                nodeCount: 5,
                edgeCount: 2,
                frameworks: ['typescript', 'react'],
              },
              backend: 'node-sqlite',
              journalMode: 'wal',
              lastError: null,
            },
          }
        },
      } as any,
      { codeGraphSyncDebounceMs: 5 }
    )

    lifecycle.addStatusListener((status) => {
      latestStatus.current = status
    })

    lifecycle.scheduleProjectIndex(createProjectIndex(rootPath), {
      force: true,
      forceCodeGraph: true,
    })

    await waitFor(() => warmupCalls === 1 && latestStatus.current?.status === 'ready')
    const indexedAtBeforeSync = latestStatus.current?.indexedAt ?? 0

    lifecycle.scheduleProjectCodeGraphSync(rootPath)
    lifecycle.scheduleProjectCodeGraphSync(rootPath)

    await waitFor(() => syncCalls === 1 && latestStatus.current?.codeIndex?.nodeCount === 5)

    assert.equal(syncCalls, 1)
    assert.equal(latestStatus.current?.codeIndex?.fileCount, 3)
    assert.deepEqual(latestStatus.current?.codeIndex?.frameworks, ['typescript', 'react'])
    assert.equal(latestStatus.current?.codeIndex?.lastError, null)
    assert.ok((latestStatus.current?.indexedAt ?? 0) >= indexedAtBeforeSync)
  })
})
