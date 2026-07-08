import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, test } from 'bun:test'

;(globalThis as any).Log = {
  tag: () => ({
    debug: () => {},
    info: () => {},
    warn: () => {},
  }),
}
;(globalThis as any).toNullable = (value: unknown) => value ?? null
;(globalThis as any).toOptional = (value: unknown) => value ?? undefined
;(globalThis as any).isString = (value: unknown): value is string => typeof value === 'string'
;(globalThis as any).isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
;(globalThis as any).isCodeIntelligenceError = () => false

const { ProjectMemoryLifecycle } = await import(
  '../../../src/main/workspace/workbench/ProjectMemoryLifecycle'
)

function restoredStatus(projectRoot: string) {
  return {
    providerId: 'codegraph',
    providerLabel: 'CodeGraph',
    version: '0.9.7',
    projectRoot,
    initialized: true,
    healthy: true,
    indexing: false,
    watching: true,
    backend: 'sqlite',
    journalMode: 'wal',
    pendingFiles: [],
    stats: {
      fileCount: 2,
      nodeCount: 3,
      edgeCount: 1,
      nodesByKind: { file: 2 },
      languages: ['typescript'],
      frameworks: ['vite'],
    },
  }
}

function makeService(projectRoot: string) {
  let enabled = false
  let restoreCalls = 0
  let syncCalls = 0
  return {
    service: {
      available: true,
      isProjectEnabled: () => enabled,
      restoreProjectFromExistingIndex: async () => {
        restoreCalls += 1
        enabled = true
        return restoredStatus(projectRoot)
      },
      syncProject: async () => {
        syncCalls += 1
        return {
          changed: true,
          stats: restoredStatus(projectRoot).stats,
          diagnostics: restoredStatus(projectRoot),
        }
      },
      getDependencyGraph: async () => ({
        nodes: [
          {
            id: 'file:src/index.ts',
            kind: 'file',
            name: 'index.ts',
            qualifiedName: 'src/index.ts',
            filePath: 'src/index.ts',
            language: 'typescript',
            range: { startLine: 0, startColumn: 0, endLine: 0, endColumn: 0 },
            isExported: false,
          },
        ],
        edges: [],
        truncated: false,
      }),
    },
    get restoreCalls() {
      return restoreCalls
    },
    get syncCalls() {
      return syncCalls
    },
  }
}

function makeEnabledServiceWithoutLifecycleSnapshot(projectRoot: string) {
  let restoreCalls = 0
  return {
    service: {
      available: true,
      isProjectEnabled: () => true,
      restoreProjectFromExistingIndex: async () => {
        restoreCalls += 1
        return restoredStatus(projectRoot)
      },
    },
    get restoreCalls() {
      return restoreCalls
    },
  }
}

test('ProjectMemoryLifecycle restores existing CodeGraph status for a reopened project', async () => {
  const projectRoot = mkdtempSync(join(tmpdir(), 'velaros-codegraph-restore-'))
  const harness = makeService(projectRoot)
  try {
    const lifecycle = new ProjectMemoryLifecycle(harness.service as any)

    const status = await lifecycle.getProjectAiIndexStatus(projectRoot)

    expect(harness.restoreCalls).toBe(1)
    expect(status.status).toBe('ready')
    expect(status.phase).toBe('ready')
    expect(status.codeIndex?.initialized).toBe(true)
    expect(status.codeIndex?.nodeCount).toBe(3)
  } finally {
    rmSync(projectRoot, { force: true, recursive: true })
  }
})

test('ProjectMemoryLifecycle syncs a restored CodeGraph index once after project open', async () => {
  const projectRoot = mkdtempSync(join(tmpdir(), 'velaros-codegraph-open-sync-'))
  const harness = makeService(projectRoot)
  try {
    const lifecycle = new ProjectMemoryLifecycle(harness.service as any, {
      codeGraphSyncDebounceMs: 0,
    })

    await lifecycle.getProjectAiIndexStatus(projectRoot)
    await new Promise((resolve) => setTimeout(resolve, 10))
    await lifecycle.getProjectAiIndexStatus(projectRoot)
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(harness.restoreCalls).toBe(1)
    expect(harness.syncCalls).toBe(1)
  } finally {
    rmSync(projectRoot, { force: true, recursive: true })
  }
})

test('ProjectMemoryLifecycle rebuilds status when CodeGraph is enabled but lifecycle snapshot is missing', async () => {
  const projectRoot = mkdtempSync(join(tmpdir(), 'velaros-codegraph-enabled-restore-'))
  const harness = makeEnabledServiceWithoutLifecycleSnapshot(projectRoot)
  try {
    const lifecycle = new ProjectMemoryLifecycle(harness.service as any)

    const status = await lifecycle.getProjectAiIndexStatus(projectRoot)

    expect(harness.restoreCalls).toBe(1)
    expect(status.status).toBe('ready')
    expect(status.phase).toBe('ready')
    expect(status.codeIndex?.initialized).toBe(true)
  } finally {
    rmSync(projectRoot, { force: true, recursive: true })
  }
})

test('ProjectMemoryLifecycle restores existing CodeGraph before returning a graph view', async () => {
  const projectRoot = mkdtempSync(join(tmpdir(), 'velaros-codegraph-graph-'))
  const harness = makeService(projectRoot)
  try {
    const lifecycle = new ProjectMemoryLifecycle(harness.service as any)

    const graph = await lifecycle.getCodeGraph({ projectRoot, mode: 'full' })

    expect(harness.restoreCalls).toBe(1)
    expect(graph.nodes).toEqual([
      {
        id: 'file:src/index.ts',
        label: 'index.ts',
        path: 'src/index.ts',
        language: 'typescript',
        kind: 'file',
      },
    ])
  } finally {
    rmSync(projectRoot, { force: true, recursive: true })
  }
})
