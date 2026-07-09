import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

import type {
  CodeIndexDiagnostics,
  CodeIndexStatus,
  CodeSyncResult,
  WorkbenchIndexProjectResult,
  WorkbenchProjectAiIndexStatus,
} from '@velaros/core/types'

import { ProjectMemoryLifecycle } from '../../main/workspace/workbench/ProjectMemoryLifecycle'

function createCodeIndexDiagnostics(initialized = true): CodeIndexDiagnostics {
  return {
    providerId: 'codegraph',
    providerLabel: 'CodeGraph',
    version: 'test',
    initialized,
    indexing: false,
    watching: initialized,
    pendingFiles: [],
    stats: {
      fileCount: initialized ? 2 : 0,
      nodeCount: initialized ? 1 : 0,
      edgeCount: 0,
      nodesByKind: initialized ? { file: 1 } : {},
      languages: initialized ? ['ts'] : [],
      frameworks: [],
    },
  }
}

function createCompleteProjectIndex(projectRoot: string): WorkbenchIndexProjectResult {
  return {
    projectRoot,
    path: '.',
    files: [
      {
        path: 'package.json',
        content: JSON.stringify({ name: 'manual-codegraph-gate', scripts: { build: 'tsc' } }),
        size: 72,
        modifiedAt: 1,
        totalLines: 1,
        truncated: false,
      },
      {
        path: 'src/index.ts',
        content: 'export const answer = 42\n',
        size: 25,
        modifiedAt: 1,
        totalLines: 1,
        truncated: false,
      },
    ],
    scannedFiles: 2,
    skippedFiles: 0,
    truncated: false,
  }
}

function createCodeIntelligenceHarness() {
  const enabledProjects = new Set<string>()
  let warmupCalls = 0
  let syncCalls = 0

  const service = {
    available: true,
    isProjectEnabled(projectRoot: string): boolean {
      return enabledProjects.has(resolve(projectRoot))
    },
    async warmupProject(input: { projectRoot: string }) {
      warmupCalls += 1
      enabledProjects.add(resolve(input.projectRoot))
      return {
        initialized: true,
        indexed: true,
        synced: true,
        diagnostics: createCodeIndexDiagnostics(true),
      }
    },
    async restoreProjectFromExistingIndex(input: { projectRoot: string }): Promise<CodeIndexStatus> {
      return {
        ...createCodeIndexDiagnostics(false),
        projectRoot: input.projectRoot,
        healthy: false,
      }
    },
    async syncProject(input: { projectRoot: string }): Promise<CodeSyncResult> {
      syncCalls += 1
      enabledProjects.add(resolve(input.projectRoot))
      return {
        changed: true,
        diagnostics: createCodeIndexDiagnostics(true),
      }
    },
  }

  return {
    service,
    get warmupCalls() {
      return warmupCalls
    },
    get syncCalls() {
      return syncCalls
    },
  }
}

async function waitForTerminalStatus(
  lifecycle: ProjectMemoryLifecycle,
  projectRoot: string
): Promise<WorkbenchProjectAiIndexStatus> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const status = await lifecycle.getProjectAiIndexStatus(projectRoot)
    if (status.status !== 'indexing') return status
    await Bun.sleep(5)
  }
  throw new Error('project index did not leave indexing state')
}

async function waitForCondition(assertion: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (assertion()) return
    await Bun.sleep(5)
  }
}

describe('ProjectMemoryLifecycle CodeGraph manual gate', () => {
  test('does not build or auto-sync CodeGraph before a manual CodeGraph build', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'velaros-codegraph-manual-gate-'))
    const harness = createCodeIntelligenceHarness()
    const lifecycle = new ProjectMemoryLifecycle(harness.service as any, {
      codeGraphSyncDebounceMs: 0,
    })

    try {
      await lifecycle.beginProjectIndex(projectRoot)
      lifecycle.scheduleProjectIndex(createCompleteProjectIndex(projectRoot), {
        force: true,
        forceCodeGraph: false,
      })

      const status = await waitForTerminalStatus(lifecycle, projectRoot)
      lifecycle.scheduleProjectCodeGraphSync(projectRoot)
      await Bun.sleep(20)

      expect(status.status).toBe('ready')
      expect(status.codeIndex?.initialized).toBe(false)
      expect(status.codeIndex?.skipped).toBe(true)
      expect(harness.warmupCalls).toBe(0)
      expect(harness.syncCalls).toBe(0)
    } finally {
      await rm(projectRoot, { recursive: true, force: true })
    }
  })

  test('allows automatic CodeGraph sync after a manual CodeGraph build', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'velaros-codegraph-manual-sync-'))
    const harness = createCodeIntelligenceHarness()
    const lifecycle = new ProjectMemoryLifecycle(harness.service as any, {
      codeGraphSyncDebounceMs: 0,
    })

    try {
      await lifecycle.beginProjectIndex(projectRoot)
      lifecycle.scheduleProjectIndex(createCompleteProjectIndex(projectRoot), {
        force: true,
        forceCodeGraph: true,
      })

      const status = await waitForTerminalStatus(lifecycle, projectRoot)
      lifecycle.scheduleProjectCodeGraphSync(projectRoot)
      await waitForCondition(() => harness.syncCalls === 1)

      expect(status.status).toBe('ready')
      expect(status.codeIndex?.initialized).toBe(true)
      expect(status.codeIndex?.skipped).toBeUndefined()
      expect(harness.warmupCalls).toBe(1)
      expect(harness.syncCalls).toBe(1)
    } finally {
      await rm(projectRoot, { recursive: true, force: true })
    }
  })
})
