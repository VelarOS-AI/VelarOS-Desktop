import { describe, expect, test } from 'bun:test'

import type { WorkbenchIndexProjectResult, WorkbenchProjectAiIndexStatus } from '@velaros/core/types'

import { WorkbenchService } from '../../../src/main/workspace/workbench/Service'

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve
    reject = promiseReject
  })
  return { promise, resolve, reject }
}

function waitFor(condition: () => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 200
    const poll = () => {
      if (condition()) {
        resolve()
        return
      }
      if (Date.now() > deadline) {
        reject(new Error('Timed out waiting for condition'))
        return
      }
      setTimeout(poll, 5)
    }
    poll()
  })
}

describe('WorkbenchService project AI index start', () => {
  test('returns immediately and schedules the scan result in the background', async () => {
    const projectRoot = '/tmp/project'
    const deferredIndex = createDeferred<WorkbenchIndexProjectResult>()
    const status: WorkbenchProjectAiIndexStatus = {
      projectRoot,
      projectId: 'workspace-project:test',
      projectName: 'project',
      status: 'indexing',
      phase: 'scanning-project',
      memoryId: null,
      indexedAt: null,
      scannedFiles: 0,
      indexedFiles: 0,
      skippedFiles: 0,
      startedAt: 100,
      updatedAt: 100,
      error: null,
      packageName: null,
      packageManager: null,
      keyFileCount: 0,
      likelyCommandCount: 0,
      sourceRootCount: 0,
      languages: []
    }
    const projectIndex: WorkbenchIndexProjectResult = {
      projectRoot,
      path: '.',
      files: [
        {
          path: 'src/index.ts',
          language: 'typescript',
          size: 42,
          symbols: ['main'],
          imports: [],
          exports: [],
          preview: 'export function main() {}'
        }
      ],
      scannedFiles: 1,
      skippedFiles: 0,
      truncated: false
    }
    let beganIndex = false
    let scanStarted = false
    let scheduledIndex: WorkbenchIndexProjectResult | null = null
    const service = new WorkbenchService(
      {} as never,
      {
        beginProjectIndex: async (root: string) => {
          expect(root).toBe(projectRoot)
          beganIndex = true
          return status
        },
        scheduleProjectIndex: (result: WorkbenchIndexProjectResult) => {
          scheduledIndex = result
        },
        failProjectIndex: () => {
          throw new Error('Unexpected failure callback')
        },
        getProjectAiIndexStatus: async () => status
      } as never
    )
    ;(service as unknown as { parts: { search: { indexProject: () => Promise<WorkbenchIndexProjectResult> } } }).parts = {
      search: {
        indexProject: () => {
          scanStarted = true
          return deferredIndex.promise
        }
      }
    }

    const startPromise = service.startProjectAiIndex({ projectRoot, path: '.', force: true, forceCodeGraph: true })
    const timeout = Symbol('timeout')
    const result = await Promise.race([
      startPromise,
      new Promise<typeof timeout>((resolve) => setTimeout(() => resolve(timeout), 20))
    ])

    expect(result).not.toBe(timeout)
    expect(beganIndex).toBe(true)
    expect(scanStarted).toBe(false)
    expect(scheduledIndex).toBeNull()
    expect(result).toEqual({
      projectIndex: {
        projectRoot,
        path: '.',
        files: [],
        scannedFiles: 0,
        skippedFiles: 0,
        truncated: false
      },
      status,
      scheduled: true
    })

    await waitFor(() => scanStarted)
    deferredIndex.resolve(projectIndex)
    await waitFor(() => scheduledIndex === projectIndex)
  })

  test('uses incremental sync instead of project scanning when an existing CodeGraph index is ready', async () => {
    const projectRoot = '/tmp/project'
    const status: WorkbenchProjectAiIndexStatus = {
      projectRoot,
      projectId: 'workspace-project:test',
      projectName: 'project',
      status: 'ready',
      phase: 'ready',
      memoryId: null,
      indexedAt: 100,
      scannedFiles: 1,
      indexedFiles: 1,
      skippedFiles: 0,
      startedAt: null,
      updatedAt: 100,
      error: null,
      packageName: null,
      packageManager: null,
      keyFileCount: 0,
      likelyCommandCount: 0,
      sourceRootCount: 0,
      languages: ['typescript'],
      codeIndex: {
        providerId: 'codegraph',
        providerLabel: 'CodeGraph',
        version: '0.9.7',
        initialized: true,
        indexing: false,
        watching: true,
        fileCount: 1,
        nodeCount: 2,
        edgeCount: 1,
        frameworks: [],
        backend: 'sqlite',
        journalMode: 'wal',
        pendingFileCount: 0,
        lastError: null,
      },
    }
    let scanStarted = false
    let syncCalls = 0
    const service = new WorkbenchService(
      {} as never,
      {
        getProjectAiIndexStatus: async () => status,
        scheduleProjectCodeGraphSync: (root: string) => {
          expect(root).toBe(projectRoot)
          syncCalls += 1
        },
      } as never
    )
    ;(service as unknown as { parts: { search: { indexProject: () => Promise<WorkbenchIndexProjectResult> } } }).parts = {
      search: {
        indexProject: () => {
          scanStarted = true
          throw new Error('Unexpected project scan')
        }
      }
    }

    const result = await service.startProjectAiIndex({ projectRoot, path: '.', force: true, forceCodeGraph: true })

    expect(scanStarted).toBe(false)
    expect(syncCalls).toBe(1)
    expect(result).toEqual({
      projectIndex: {
        projectRoot,
        path: '.',
        files: [],
        scannedFiles: 1,
        skippedFiles: 0,
        truncated: false
      },
      status,
      scheduled: true
    })
  })

  test('does not sync CodeGraph for ordinary Workbench file saves', async () => {
    const projectRoot = '/tmp/project'
    let syncCalls = 0
    const service = new WorkbenchService(
      {} as never,
      {
        scheduleProjectCodeGraphSync: () => {
          syncCalls += 1
        },
      } as never
    )
    ;(service as unknown as { parts: { files: { saveFile: () => Promise<any> } } }).parts = {
      files: {
        saveFile: async () => ({
          projectRoot,
          path: 'src/index.ts',
          content: 'export const value = 1',
          size: 22,
          modifiedAt: 100,
          totalLines: 1,
          truncated: false,
        })
      }
    }

    await service.saveFile({
      projectRoot,
      path: 'src/index.ts',
      content: 'export const value = 1',
    })

    expect(syncCalls).toBe(0)
  })

  test('sync-only indexing requests do not create a first CodeGraph index', async () => {
    const projectRoot = '/tmp/project'
    const status: WorkbenchProjectAiIndexStatus = {
      projectRoot,
      projectId: 'workspace-project:test',
      projectName: 'project',
      status: 'not-indexed',
      phase: 'not-indexed',
      memoryId: null,
      indexedAt: null,
      scannedFiles: 0,
      indexedFiles: 0,
      skippedFiles: 0,
      startedAt: null,
      updatedAt: null,
      error: null,
      packageName: null,
      packageManager: null,
      keyFileCount: 0,
      likelyCommandCount: 0,
      sourceRootCount: 0,
      languages: []
    }
    let beganIndex = false
    let scanStarted = false
    let syncCalls = 0
    const service = new WorkbenchService(
      {} as never,
      {
        getProjectAiIndexStatus: async () => status,
        beginProjectIndex: async () => {
          beganIndex = true
          return status
        },
        scheduleProjectCodeGraphSync: () => {
          syncCalls += 1
        },
      } as never
    )
    ;(service as unknown as { parts: { search: { indexProject: () => Promise<WorkbenchIndexProjectResult> } } }).parts = {
      search: {
        indexProject: () => {
          scanStarted = true
          throw new Error('Unexpected project scan')
        }
      }
    }

    const result = await service.startProjectAiIndex({
      projectRoot,
      path: '.',
      syncOnlyIfIndexed: true,
    })

    expect(beganIndex).toBe(false)
    expect(scanStarted).toBe(false)
    expect(syncCalls).toBe(0)
    expect(result).toEqual({
      projectIndex: {
        projectRoot,
        path: '.',
        files: [],
        scannedFiles: 0,
        skippedFiles: 0,
        truncated: false
      },
      status,
      scheduled: false
    })
  })
})
