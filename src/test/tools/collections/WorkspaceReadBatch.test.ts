/**
 * @test-meta
 * title: 工作区读取批量
 * summary: 工具 · 集合工具集合：工作区读取批量的模式定义、执行与返回格式。
 * area: tools
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { test } from 'bun:test'

import { WorkspaceKernelToolNames as wsTool } from '@velaros/core/constants/workspaceToolNames'
import { createWorkspace, executeWorkspaceRead, executeWorkspaceRunBatch, type WorkspaceKernel } from '@velaros/workspace'

import { workspaceKernelTools } from '../../../main/tools/collections/workspace/Kernel.tool'
import type { ToolContext } from '../../../main/tools/ToolTypes'

function createToolContext(rootPath: string, kernel: WorkspaceKernel): ToolContext {
  return {
    abortSignal: new AbortController().signal,
    codingSession: {
      getSnapshot: () => ({
        modifiedPaths: [],
        hasWorkspaceEdits: false,
        hasWorkspaceInspection: false,
        needsChangeInspection: false,
        needsVerificationCommand: false,
        reminderIssuedForCurrentEdits: false,
        latestVerificationStatus: null,
        activeVerificationFailure: null,
      }),
    },
    workspace: {
      getRootPath: () => rootPath,
      runInDirectory: async (_cwd: string, action: () => Promise<unknown>) => action(),
      kernel: async () => kernel,
      prepareMutationWorkspace: async () => ({
        approved: true,
        rootPath,
        authorizationScope: 'workspace',
        message: 'approved',
      }),
      getProjectInfo: async () => ({
        name: 'demo',
        version: '0.0.0',
        packageManager: 'bun',
        framework: 'react',
        language: 'typescript',
        scripts: ['test'],
        hasTests: true,
        hasBuild: false,
        hasLint: false,
        hasTypeCheck: false,
      }),
    },
    system: {
      listWorkspaceRoots: () => [],
      canStartBackgroundCommands: () => false,
    },
    execution: null,
    getCurrentVisibleToolNames: () => [],
    setCurrentVisibleToolNames: () => undefined,
    getCurrentVisibleToolSurfaceProfile: () => null,
    setCurrentVisibleToolSurfaceProfiles: () => undefined,
  } as any
}

test('read tool and run_batch read task share executeWorkspaceRead aggregation shape', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'velaros-read-batch-'))
  try {
    await mkdir(path.join(root, 'src'), { recursive: true })
    await writeFile(path.join(root, 'src/demo.ts'), 'export const value = 1\n')
    await writeFile(path.join(root, 'src/large.txt'), 'x'.repeat(500_100))

    const kernel = await createWorkspace({ root })
    const ctx = createToolContext(root, kernel)
    const readInput = {
      paths: ['src/demo.ts'],
      range: { startLine: 1, endLine: 1 },
      maxChars: 500,
    }

    const direct = await executeWorkspaceRead(kernel, readInput, { rootPath: root })
    assert.equal(direct.rootPath, root)
    assert.equal(direct.count, 1)
    assert.match(direct.files[0]?.content ?? '', /export const value = 1/)

    const toolRead = await workspaceKernelTools[wsTool.read].execute(readInput, ctx)
    assert.equal((toolRead as typeof direct).rootPath, root)
    assert.equal((toolRead as typeof direct).count, 1)

    const batch = await executeWorkspaceRunBatch(
      kernel,
      { tasks: [{ id: 'read-demo', op: { kind: 'read', input: readInput } }] },
      { rootPath: root }
    )
    const batchRead = batch.results[0]?.result as typeof direct
    assert.equal(batch.ok, true)
    assert.equal(batchRead.rootPath, root)
    assert.equal(batchRead.count, 1)
    assert.match(batchRead.files[0]?.content ?? '', /export const value = 1/)

    const defaultBoundedRead = await executeWorkspaceRead(
      kernel,
      { paths: ['src/large.txt'], allowUnbounded: true },
      { rootPath: root }
    )
    assert.equal(defaultBoundedRead.files[0]?.content?.length, 500_000)
    assert.equal(defaultBoundedRead.files[0]?.truncated, true)

    const toolUnboundedRead = await workspaceKernelTools[wsTool.read].execute(
      { paths: ['src/large.txt'], allowUnbounded: true },
      ctx
    )
    assert.equal((toolUnboundedRead as typeof direct).files[0]?.content?.length, 500_000)
    assert.equal((toolUnboundedRead as typeof direct).files[0]?.truncated, true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
